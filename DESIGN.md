# DESIGN.md — Architecture Technique de la Plateforme

> **Projet** : `yt-shorts-games` (Plateforme de mini-jeux interactifs en live vertical 24/7).  
> [PROJECT.md](PROJECT.md) décrit le code en place et [PRODUCT.md](PRODUCT.md) fixe le périmètre produit. Ce document décrit l’architecture cible et le contrat des mini-jeux.

---

## 1. Architecture retenue

La plateforme repose sur un **monolithe modulaire FastAPI (`asyncio`)** déployé en **3 conteneurs Docker** (`backend`, `frontend`, `streamer`) :

- **Topologie** : 3 services (`backend` FastAPI `asyncio`, `frontend` Nginx/Caddy, `streamer` Chromium headless + FFmpeg).
- **Latence & simplicité** : État live maintenu en mémoire dans un seul event loop `asyncio` avec fan-out WebSocket direct (< 50 ms) et persistance SQLAlchemy en fin de manche.
- **Isolation des adapters chat** : Chaque connecteur externe tourne dans sa propre tâche `asyncio` supervisée (reconnexion exponentielle et isolation des erreurs).
- **Capacité** : Dimensionnée avec marge pour 2 à ~200 joueurs simultanés (un process FastAPI gère facilement 500–1000 WebSockets et plusieurs centaines de messages par seconde), tout en gardant des interfaces modulaires (`ChatAdapter`, `GameModule`).

---

## 2. Vue d'ensemble du système

```mermaid
flowchart LR
    subgraph External["Plateformes Externes"]
        YT["YouTube Live Chat"]
        TT["TikTok Live Chat"]
        TW["Twitch IRC"]
        RTMP["Serveurs RTMP<br/>(YT / TikTok / Twitch)"]
    end

    subgraph Users["Navigateurs / Mobiles"]
        PLAY["/play (WS bidirectionnel)"]
        WEB["/leaderboard · /profile · /admin"]
    end

    subgraph Docker["Docker Compose (Serveur 24/7)"]
        FE["frontend (Nginx)<br/>SPA React + Proxy /api & /ws"]
        BE["backend (FastAPI asyncio)<br/>ChatHub · Orchestrator · Games · DB"]
        ST["streamer<br/>Chromium headless + FFmpeg<br/>Canvas 1080×1920"]
        DB[("SQLite WAL /<br/>PostgreSQL")]
    end

    YT & TT & TW -->|"ChatAdapters"| BE
    PLAY <-->|"/ws/play"| FE
    WEB <-->|"/api/*"| FE
    FE <--> BE
    BE <--> DB
    ST -->|"GET /stream + /ws/stream"| FE
    ST -->|"RTMP (H.264 + AAC)"| RTMP
```

### Principes directeurs
1. **Server-Authoritative** : Toute la logique de session, de timing, d'équipes, de scoring et de mini-jeux tourne côté `backend`. Le frontend est un moteur de rendu réactif de l'état poussé en WebSocket.
2. **Rendu partagé `/stream` ↔ `/play`** : Les deux vues montent le même composant `GameStage` (carré 1:1) alimenté par le même flux d'état WebSocket. `/play` n'embarque aucun flux vidéo lourd : les joueurs web bénéficient d'une latence < 100 ms.
3. **Résilience à l'antenne** : Aucune erreur réseau ou déconnexion d'un adapter chat ne doit bloquer la boucle de jeu ni afficher d'écran d'erreur sur `/stream`.

---

## 3. Architecture Backend (`backend/app/`)

### 3.1 Structure des modules proposée
```text
backend/app/
├── main.py                  # FastAPI lifespan : démarre Orchestrator + ChatHub
├── config.py                # Pydantic Settings (DB, RTMP/admin tokens, seuils, adapters)
├── database.py              # SQLAlchemy engine (SQLite WAL ou PostgreSQL)
├── models.py                # Tables ORM (Player, Match, MatchParticipant)
├── schemas/                 # Schémas Pydantic REST & payloads WebSocket
├── api/
│   ├── rest.py              # /api/leaderboard, /api/players/{id}, /api/matches
│   ├── admin.py             # /api/admin/* (auth par Bearer token)
│   └── ws.py                # /ws/stream (read-only) & /ws/play (bidirectionnel)
├── chat/
│   ├── base.py              # NormalizedChatEvent, interface ChatAdapter
│   ├── hub.py               # ChatIngestionHub (supervision, rate-limit, modération)
│   ├── youtube.py           # Adapter YouTube Live (pytchat / API fallback)
│   ├── tiktok.py            # Adapter TikTok Live (TikTokLive)
│   ├── twitch.py            # Adapter Twitch IRC (WebSocket IRC)
│   ├── web.py               # Adapter interne relié à /ws/play
│   └── simulator.py         # Générateur de bots/messages piloté depuis /admin
├── engine/
│   ├── orchestrator.py      # Machine à états de session + boucle asyncio
│   ├── teams.py             # TeamManager (hybride ≤20 / split alphabétique médian)
│   ├── scoring.py           # ScoringService + persistance fin de manche
│   ├── tiebreaker.py        # Micro-défi plateforme en cas d'égalité
│   └── broadcaster.py       # Fan-out WebSocket vers /ws/stream et /ws/play
└── games/
    ├── base.py              # Contrat abstrait GameModule + GameResult
    ├── registry.py          # Découverte et rotation des mini-jeux
    ├── pvz/                 # Module Plants vs Zombies-like (hors scope ici)
    └── quiz/                # Module Quiz de culture G (hors scope ici)
```

### 3.2 Ingestion Multi-Chat (`ChatIngestionHub`)
Chaque source externe ou interne produit un événement normalisé unique :

```python
class NormalizedChatEvent(BaseModel):
    event_id: str                 # UUID ou ID natif plateforme (déduplication)
    platform: Literal["youtube", "tiktok", "twitch", "web", "bot"]
    platform_user_id: str         # Identifiant stable sur la plateforme
    username: str                 # Pseudo affiché (sanitisé, max 24 car.)
    avatar_url: str | None        # URL PP ou None (fallback côté client)
    text: str                     # Message brut nettoyé (max 200 car.)
    timestamp: datetime
```

**Priorité des adapters MVP :**
- **YouTube Live** (`youtube.py`) est prioritaire pour le MVP.
- **TikTok Live** (`tiktok.py`) : best-effort (activable via la même interface `ChatAdapter`).
- **WebChat** (`web.py`) et **BotSimulator** (`simulator.py`) : natifs dès le MVP.
- **Twitch IRC** (`twitch.py`) reste une extension possible.

**Responsabilités du `ChatIngestionHub` :**
- **Gestion dynamique à chaud (hot-swap)** : les adapters externes peuvent être démarrés, arrêtés ou reconfigurés **à chaud depuis `/admin`** (ex. changer un `youtube_video_id` ou une chaîne Twitch à chaque nouveau live) sans redémarrer `backend` ni couper les manches ou WebSockets en cours.
- **Supervision indépendante** : chaque `ChatAdapter` tourne dans sa propre tâche `asyncio` supervisée avec reconnexion exponentielle (1 s → 2 s → 5 s → max 30 s) et reporting d'état vers `/admin`.
- **Déduplication & Anti-spam** : fenêtre glissante de déduplication par `event_id` + rate-limit par `(platform, platform_user_id)` (ex. 1 message / 1.0 s par défaut, configurable) pour absorber les rafales à 200 joueurs.
- **Modération basique** : liste noire de `(platform, platform_user_id)` (bannissement depuis `/admin`) et filtre léger de mots interdits / sanitisation HTML avant affichage sur `/stream`.
- **Routage** : pousse chaque événement valide dans une `asyncio.Queue` consommée par le `SessionOrchestrator`.

### 3.3 Machine à états (`SessionOrchestrator`)

```mermaid
stateDiagram-v2
    [*] --> INTERMISSION
    INTERMISSION --> INTERMISSION : < 2 joueurs et attente active
    INTERMISSION --> PLAYING : Timer écoulé (15–30s)
    PLAYING --> TIEBREAKER : Fin manche & is_tie == true
    PLAYING --> RESULTS : Fin manche & vainqueur déterminé
    TIEBREAKER --> RESULTS : Fin tie-breaker (~15s)
    RESULTS --> INTERMISSION : Fin célébration (~10s) + rotation jeu
```

- **Boucle de tick** : une tâche `asyncio` cadencée (ex. **10 Hz**, `dt = 0.1 s` ; configurable par jeu jusqu'à 20 Hz) draine la queue des messages entrants, met à jour l'état du phase/jeu actif, puis diffuse le snapshot d'état via `Broadcaster` (soit à chaque tick si l'état a changé, soit à fréquence réduite si rien n'a bougé).
- **Phase `INTERMISSION`** : écoute la commande `ready` (insensible à la casse) ou l'action web `ready`. Ajoute le joueur au lobby, incrémente la **jauge de hype** (0–100 %), et prépare la sélection du jeu suivant via `GameRegistry`.
- **Phase `PLAYING`** : instancie le `GameModule`, appelle `on_start(context)` avec les joueurs `ready`, puis route chaque message vers `on_message(player, text)`. Tout joueur non inscrit qui envoie un message valide est inscrit à la volée (`on_player_join`).
- **Phase `TIEBREAKER`** : si `GameResult.is_tie` est vrai, l'orchestrateur lance un micro-défi générique (par défaut : **« Hype Rush »** sur 12 s — l'équipe ou le joueur en lice qui cumule le plus d'actions/messages uniques remporte le tie-breaker).
- **Phase `RESULTS`** : appelle `ScoringService.commit_match(...)` pour persister la manche et mettre à jour les scores globaux en DB, puis diffuse le podium pendant 10 s avant de passer à l'intermission suivante.

### 3.4 Contrat d'un Mini-Jeu (`GameModule`)
Tout mini-jeu est un module Python autonome qui implémente cette interface (et possède un composant React homologue identifié par `game_id`). Un mini-jeu de test minimal (`games/demo/`) pourra être inclus pour valider le contrat de bout en bout avant/pendant le développement des modules PvZ-like et Quiz.

```python
class ActionFeedback(BaseModel):
    accepted: bool
    hide_from_feed: bool = False  # True pour ne pas afficher le message dans recent_feed (ex. réponse de Quiz)
    sfx_id: str | None = None

class GameModule(ABC):
    game_id: str                  # ex. "pvz", "quiz"
    display_name: str             # ex. "Plantes vs Zombies"
    mode: Literal["team", "solo"]
    duration_sec: int = 120
    grace_period_sec: float = 0.0 # Optionnel : fenêtre de tolérance fin de manche pour latence chat (choix par défaut proposé)
    allow_manual_team: bool = True
    commands_help: list[str]      # Rappel court affiché dans le HUD bas

    @abstractmethod
    def on_start(self, ctx: GameContext) -> None: ...

    @abstractmethod
    def on_player_join(self, player: ActivePlayer) -> None: ...

    @abstractmethod
    def on_message(self, player: ActivePlayer, text: str) -> ActionFeedback | None: ...

    @abstractmethod
    def on_tick(self, dt: float, elapsed: float) -> bool:
        """Retourne True si la partie doit se terminer prématurément."""

    @abstractmethod
    def get_public_state(self) -> dict:
        """État JSON sérialisable partagé (/stream et /play)."""

    def get_player_state(self, player_id: str) -> dict | None:
        """Optionnel (choix par défaut proposé) : état privé envoyé dans `me.game_state` sur /play (ex. déjà répondu, cooldown perso)."""
        return None

    @abstractmethod
    def get_results(self) -> GameResult:
        """Vainqueur(s), is_tie, scores normalisés (0–100) par joueur."""
```

`GameContext` fournit au module un accès contrôlé aux joueurs actifs, au `TeamManager` (si `mode == "team"`) et au générateur d'effets sonores (`emit_sfx(sfx_id)`).  
*(Note latence — choix par défaut proposé)* : L'équité face aux 3–10 s de latence YouTube/TikTok est assurée prioritairement par le design des mini-jeux (fenêtres de vote/tours non-réflexes) et optionnellement par `grace_period_sec`, sans brider artificiellement la réactivité (< 100 ms) de `/play`.

### 3.5 Gestion des équipes (`TeamManager`)
Pour les jeux `mode == "team"` (2 équipes : `team_a`, `team_b`) :
- **Seuil configurable** : `TEAM_LIST_THRESHOLD = 20` (par défaut).
- **Mode `LIST` (`nb_joueurs ≤ 20`)** : chaque joueur est assigné en round-robin équilibré à son arrivée ; le payload d'état inclut la liste des joueurs par camp pour affichage direct sur le HUD.
- **Mode `ALPHA_SPLIT` (`nb_joueurs > 20`)** : dès que le seuil est dépassé (ou si déjà > 20 au démarrage), le `TeamManager` calcule la **lettre pivot médiane** des pseudos présents (ex. `M`, donnant `0–M` = Équipe A, `N–Z` = Équipe B) et l'expose dans le HUD (`split_rule: { pivot: "M", team_a_label: "A–M", team_b_label: "N–Z" }`). Tout nouveau joueur en cours de manche est classé instantanément selon cette règle publique, sans changer l'équipe des joueurs déjà affectés.
- **Commande manuelle** : si `allow_manual_team` est vrai, `!team1` / `!team2` (ou alias configurés par le jeu, ex. `!plantes` / `!zombies`) permet de basculer tant que l'écart entre les deux équipes reste inférieur à un seuil d'équilibrage (ex. 20 % ou 2 joueurs).

---

## 4. Protocole Temps Réel (WebSockets) & API REST

### 4.1 WebSockets
- **`GET /ws/stream`** *(lecture seule)* : utilisé par la vue `/stream` (et optionnellement `/admin`). Reçoit un message JSON `state_update` structuré :
  ```json
  {
    "type": "state_update",
    "server_ts": 1764600000.12,
    "phase": "PLAYING",
    "time_left": 94.5,
    "active_players_count": 47,
    "game": {
      "id": "pvz",
      "name": "Plantes vs Zombies",
      "mode": "team",
      "commands_help": ["!p A2", "!z 3"],
      "state": { "...": "spécifique au GameModule" }
    },
    "teams": {
      "strategy": "ALPHA_SPLIT",
      "team_a": { "name": "Plantes", "rule": "A–M", "count": 24, "members_preview": [] },
      "team_b": { "name": "Zombies", "rule": "N–Z", "count": 23, "members_preview": [] }
    },
    "recent_feed": [{ "username": "Lucas", "avatar_url": "...", "text": "!p B2" }],
    "sfx_events": ["spawn_plant"]
  }
  ```
- **`GET /ws/play`** *(bidirectionnel)* :
  - *Client → Serveur* :
    - `{ "type": "hello", "session_id": "uuid", "username": "Julien", "avatar_seed": "julien-1" }` (identification invité zéro friction).
    - `{ "type": "chat", "text": "!p B2" }` ou `{ "type": "ready" }`.
  - *Serveur → Client* : mêmes `state_update` que `/ws/stream` + un bloc personnel `me` (`player_id`, `team`, `score_in_match`, `global_score`, `cooldown_ms`).

### 4.2 API REST (`/api/*`)

FastAPI génère le [schéma OpenAPI des routes implémentées](openapi.json). Les routes suivantes décrivent le contrat cible. Les deux routes de configuration des sorties RTMP sont déjà disponibles.

- `GET /api/health` — État de santé du serveur, de la DB et des adapters chat.
- `GET /api/leaderboard?period=all|daily&limit=50&offset=0&q=` — Classement paginé et recherchable.
- `GET /api/players/{player_id}` — Profil joueur (stats agrégées, rang, badges, 20 dernières manches).
- `GET /api/matches?limit=20` — Historique récent des manches jouées.
- `POST /api/admin/next-game` *(Bearer `ADMIN_TOKEN`)* — Forcer la transition vers le jeu suivant (ou un `game_id` précis).
- `GET /api/admin/streams` *(Bearer `ADMIN_TOKEN`)* — Lister les destinations RTMP de YouTube et TikTok, leur activation souhaitée et la présence d’une clé.
- `PUT /api/admin/streams/{platform}` *(Bearer `ADMIN_TOKEN`)* — Gérer l’adresse, l’activation et la clé d’une destination. La clé est chiffrée en SQLite et le contrat la définit en écriture seule.
- `GET /api/admin/streams/status` *(Bearer `ADMIN_TOKEN`)* — Lire l’état des encodeurs et la présence du worker.
- `PUT /api/admin/adapters/{platform}` *(Bearer `ADMIN_TOKEN`)* — Connecter, déconnecter ou reconfigurer à chaud un adapter externe (`youtube` : `video_id`, `twitch` : `channel`, `tiktok` : `unique_id`) sans redémarrer le backend.
- `POST /api/admin/simulator` *(Bearer `ADMIN_TOKEN`)* — Démarrer/arrêter/configurer les bots simulés (`count`: 0–200, `rate_per_sec`, `unranked`: true par défaut).
- `POST /api/admin/ban` *(Bearer `ADMIN_TOKEN`)* — Bannir/débannir un `(platform, platform_user_id)`.
- `GET /api/admin/status` *(Bearer `ADMIN_TOKEN`)* — Santé détaillée des adapters chat, nombre de connexions WS, état de la boucle.

---

## 5. Modèle de données

Compatible **SQLite (mode WAL activé)** en développement/MVP simple et **PostgreSQL** en production via `DATABASE_URL` (SQLAlchemy 2.0 déjà présent).

```mermaid
erDiagram
    PLAYERS ||--o{ MATCH_PARTICIPANTS : plays
    MATCHES ||--o{ MATCH_PARTICIPANTS : includes

    PLAYERS {
        int id PK
        string platform "youtube|tiktok|twitch|web"
        string platform_user_id "unique avec platform"
        string username
        string avatar_url
        int total_points
        int games_played
        int games_won
        bool is_banned
        datetime created_at
        datetime last_seen_at
    }

    MATCHES {
        int id PK
        string game_id "pvz|quiz|..."
        string mode "team|solo"
        string winner_label "team_a|team_b|player_id|draw"
        bool had_tiebreaker
        int player_count
        datetime started_at
        datetime ended_at
        json summary_json
    }

    MATCH_PARTICIPANTS {
        int id PK
        int match_id FK
        int player_id FK
        string team "team_a|team_b|null"
        int game_score "score brut ou normalisé"
        int points_awarded "points ajoutés au global"
        bool is_winner
    }
```

- **Index clés** : `UNIQUE(platform, platform_user_id)` sur `players`, index sur `players(total_points DESC)` pour le leaderboard, index sur `match_participants(player_id, match_id)` pour `/profile/:id`.
- **Écritures groupées** : aucune écriture DB pendant les ticks de jeu ; les `players` et `match_participants` sont upsert en une seule transaction lors du passage en phase `RESULTS` (évite tout verrouillage SQLite).
- **Exclusion des bots de la DB (choix par défaut proposé)** : Les joueurs `platform == "bot"` vivent uniquement en mémoire pendant la manche et ne sont **jamais** insérés dans `players` ni `match_participants` (zéro pollution du leaderboard). Par défaut, une manche lancée avec le simulateur de bots actif est marquée non-classée (ne distribue pas de points globaux), option désactivable dans `/admin`.
- **Badges (`/profile/:id`)** *(choix par défaut proposé)* : calculés dynamiquement à partir des stats (ex. *Première victoire*, *10 parties jouées*, *Série de 3 victoires*, *Top 10*) afin d'éviter une table supplémentaire en MVP.

---

## 6. Architecture Frontend (`frontend/src/`)

- **Routing** : `react-router-dom` avec 5 routes : `/stream`, `/play`, `/leaderboard`, `/profile/:id`, `/admin`.
- **Hook temps réel partagé (`useGameSocket`)** : gère la connexion WebSocket, la reconnexion automatique avec backoff silencieux (pas de modale d'erreur sur `/stream`), et expose l'état courant.
- **Registre de rendu (`GameStage`)** : mappe `game.id` → composant React du mini-jeu (rendu libre : DOM/CSS, SVG ou `<canvas>` selon les besoins du jeu) dans un conteneur **carré 1:1** strict. `GameStage` accepte un callback optionnel `onCommand?: (cmd: string) => void` et `playerState?: dict` :
  - Sur `/stream`, `onCommand` est absent → rendu 100 % passif / lecture seule.
  - Sur `/play`, `onCommand` est branché sur `/ws/play` → le composant du jeu peut rendre ses éléments cliquables (ex. cases de grille, boutons A/B/C/D) et émettre exactement les mêmes commandes texte normalisées que le chat.
- **Spécificités `/stream`** :
  - Viewport verrouillé en **1080×1920** (scalable en dev via CSS transform).
  - Respect strict des **safe zones** mobiles (bande haute libre pour l'UI plateforme, ~200 px bas réservés à l'overlay chat TikTok/YT Shorts, marge droite pour les icônes sociales).
  - **Audio**. Les futurs effets sonores et la musique d’antenne peuvent utiliser la destination Web Audio fournie par le service de diffusion via l’événement `broadcastaudio`.
  - **Avatars / PP** : composant `<PlayerAvatar />` avec fallback SVG déterministe (initiales + couleur dérivée du pseudo) en cas d'erreur de chargement ou de blocage CORS des URLs externes.
- **Spécificités `/play`** :
  - Mobile-first : affiche `GameStage` en mode interactif (`onCommand`) en haut/centre, un bandeau compact (mon équipe, mon score, timer) et en bas un champ chat libre + bouton `Ready`.
  - Identité invitée persistée dans `localStorage` (`session_id`, `username`, `avatar_seed`), modifiable à tout moment.

---

## 7. Déploiement VPS 24/7 & Pipeline de Diffusion (`docker-compose.yml` & `streamer/`)

Le déploiement sur **VPS dédié 24/7** (avec nom de domaine et HTTPS/WSS pour le QR code `/play`) repose sur **3 services Docker** principaux (plus un reverse proxy TLS automatique type **Caddy** ou **Nginx + Certbot** devant `frontend`/`backend`) :

1. **`backend`** : image Python 3.12-slim + Uvicorn (`--workers 1`, indispensable car l'état live est en mémoire). Monte le volume DB (SQLite WAL) ou se connecte à PostgreSQL (`DATABASE_URL`). Expose `PUBLIC_BASE_URL` (ex. `https://stream.mon-domaine.fr`) pour la génération du QR code `/play`.
2. **`frontend`** : build statique Vite servi par Nginx (ou Caddy), qui termine le TLS (HTTPS/WSS) et reverse-proxy `/api/*` et `/ws/*` vers `backend:8000`.
3. Le service **`streamer`** assure la capture et la diffusion RTMP. Il peut redémarrer indépendamment de `backend`.
   - Chromium headless ouvre `/stream` et capture le canvas 1080 × 1920 et le mixage Web Audio dédié. Cette approche reprend la capture validée dans le POC et fonctionne sans écran virtuel. Elle impose de composer le HUD dans le canvas.
   - FFmpeg encode en **H.264/AAC** à 30 fps. Un encodeur par destination permet de modifier une sortie ou de la relancer indépendamment. Le coût CPU de ce choix doit être mesuré sur le VPS.
   - Le service lit les sorties actives et remonte l’état des encodeurs via une API interne FastAPI. Un watchdog relance la capture ou les encodeurs qui ne progressent plus. La supervision de l’ensemble du service et l’endurance 24 h/24 restent à valider sur le VPS. [Service de diffusion](streamer/README.md)

---

## 8. Sécurité, Risques techniques & Points laissés au développeur

### Risques identifiés & mitigations
- **Instabilité des libs non-officielles (YouTube / TikTok)** : les plateformes changent régulièrement leurs endpoints privés. *Mitigation* : chaque adapter est isolé derrière `ChatAdapter`, activable/désactivable par env var, et le canal `/play` + simulateur `/admin` garantissent toujours une démo 100 % fonctionnelle indépendamment des APIs externes.
- **Quotas YouTube Data API** : privilégier une lib de lecture directe (`pytchat` / `chat-downloader`) avec polling adaptatif, et garder l'API officielle en fallback optionnel.
- **CPU/RAM du conteneur `streamer`** : Chromium + encodage H.264 1080×1920 à 30 fps demande ~2–4 vCPU et ~1.5–2 Go RAM. Prévoir un paramètre `STREAM_FPS` (ex. 25 ou 30) et `STREAM_BITRATE` en variable d'environnement pour s'adapter à la machine hôte.
- **Sécurité `/admin` & XSS** : les pseudos/messages venant des chats publics sont rendus exclusivement en texte React (jamais `dangerouslySetInnerHTML`) et `/admin` exige un `ADMIN_TOKEN` fort configuré par environnement.

### Ce qui est laissé à l'appréciation des développeurs lors de l'implémentation
- Le choix exact des librairies frontend de styling (Tailwind CSS vs CSS Modules) et d'icônes.
- Le choix précis de la librairie Python pour chaque plateforme chat (`pytchat` vs `chat-downloader`, `TikTokLive`, client IRC Twitch maison sur `websockets`).
- Les migrations de schéma (Alembic si passage à PostgreSQL en cours de projet, ou `Base.metadata.create_all` en MVP initial).
- Les assets visuels, polices, animations de transition et sons libres de droits de `/stream`.
- Le game design et l'implémentation interne des modules `games/pvz/` et `games/quiz/` (qui suivront le contrat `GameModule`).
