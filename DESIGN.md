# DESIGN.md — Architecture Technique de la Plateforme

> **Projet** : `yt-shorts-games` (Plateforme de mini-jeux interactifs en live vertical 24/7).  
> **Socle existant dans le dépôt** : `backend/` (FastAPI, Uvicorn, SQLAlchemy 2.0, Pydantic Settings, SQLite — démo Potager vs Horde et administration des sorties RTMP), `frontend/` (React 19, Vite 8, TypeScript strict, oxlint), `streamer/` (Node/TypeScript, Playwright Chromium headless + FFmpeg) et `POCs/chat-poc/` (connecteurs YouTube Data API v3 gRPC et TikTokLive).  
> **Référence produit** : Voir [PRODUCT.md](PRODUCT.md). Le game design interne des mini-jeux (PvZ-like, Quiz) est hors scope ; ce document spécifie la plateforme et le contrat que chaque mini-jeu implémente.

---

## 1. Architecture retenue

La plateforme repose sur un **monolithe modulaire FastAPI (`asyncio`)** déployé en **3 conteneurs Docker** (`backend`, `frontend`, `streamer`) :

- **Topologie** : 3 services (`backend` FastAPI `asyncio`, `frontend` servi par **Caddy**, `streamer` Chromium headless + FFmpeg).
- **Latence & simplicité** : État live maintenu en mémoire dans un seul event loop `asyncio` avec fan-out WebSocket direct et persistance SQLAlchemy en fin de manche.
- **Isolation des adapters chat** : Chaque connecteur externe tourne dans sa propre tâche `asyncio`.
- **Capacité** : Dimensionnée avec marge pour 2 à ~200 joueurs simultanés (un process FastAPI gère facilement 500–1000 WebSockets et plusieurs centaines de messages par seconde), tout en gardant des interfaces modulaires (`ChatAdapter`, `GameModule`).

---

## 2. Vue d'ensemble du système

```mermaid
flowchart LR
    subgraph External["Plateformes Externes (MVP)"]
        YT["YouTube Live Chat<br/>(Data API v3 gRPC)"]
        TT["TikTok Live Chat<br/>(TikTokLive)"]
        RTMP["Serveurs RTMP(S)<br/>(YouTube / TikTok)"]
    end

    subgraph Users["Navigateurs / Mobiles"]
        PLAY["/play (WS bidirectionnel)"]
        WEB["/leaderboard / /profile / /admin"]
    end

    subgraph Docker["Docker Compose (Serveur 24/7)"]
        FE["frontend (Caddy)<br/>SPA React + TLS + Proxy /api & /ws"]
        BE["backend (FastAPI asyncio)<br/>ChatHub / Orchestrator / Games / DB"]
        ST["streamer<br/>Chromium headless + FFmpeg<br/>Canvas 1080×1920"]
        DB[("SQLite WAL<br/>(Alembic)")]
    end

    YT & TT -->|"ChatAdapters"| BE
    PLAY <-->|"/ws/play"| FE
    WEB <-->|"/api/*"| FE
    FE <--> BE
    BE <--> DB
    ST -->|"GET /stream + /ws/stream"| FE
    ST -->|"RTMP (H.264 + AAC)"| RTMP
```

### Principes directeurs
1. **Server-Authoritative** : Toute la logique de session, de timing, d'équipes, de scoring et de mini-jeux tourne côté `backend`. Le frontend est un moteur de rendu réactif de l'état poussé en WebSocket.
2. **Rendu partagé `/stream` ↔ `/play`** : Les deux vues partagent le même moteur de rendu **Canvas 2D** pour le carré de jeu 1:1, alimenté par le même flux d'état WebSocket. `/stream` compose l'intégralité du 1080×1920 (HUD + plateau) dans un seul `<canvas data-stream-canvas>`, tandis que `/play` y adjoint des contrôles interactifs React sans flux vidéo lourd (latence < 100 ms).
3. **Résilience à l'antenne** : Aucune erreur réseau ou déconnexion d'un adapter chat ne doit bloquer la boucle de jeu ni afficher d'écran d'erreur sur `/stream`.

---

## 3. Architecture Backend (`backend/app/`)

### 3.1 Structure des modules
```text
backend/app/
├── main.py                  # FastAPI lifespan : démarre Orchestrator + ChatHub
├── config.py                # Pydantic Settings (DB, RTMP/admin tokens, seuils, adapters)
├── database.py              # SQLAlchemy engine (SQLite WAL ; migrations via backend/alembic/)
├── models.py                # Tables ORM (Player, Match, MatchParticipant, StreamDestination)
├── schemas/                 # Schémas Pydantic REST & payloads WebSocket
├── api/
│   ├── rest.py              # /api/leaderboard, /api/players/{id}, /api/matches
│   ├── admin.py             # /api/admin/* (auth par Bearer token)
│   └── ws.py                # /ws/stream (read-only) & /ws/play (bidirectionnel)
├── chat/
│   ├── base.py              # NormalizedChatEvent, interface ChatAdapter
│   ├── hub.py               # ChatIngestionHub (supervision, rate-limit, modération)
│   ├── youtube.py           # Adapter YouTube Live (YouTube Data API v3 gRPC StreamList + httpx)
│   ├── tiktok.py            # Adapter TikTok Live (TikTokLive, best-effort)
│   ├── twitch.py            # (V2 — hors MVP) Adapter Twitch IRC (WebSocket IRC)
│   ├── web.py               # Adapter interne relié à /ws/play
│   └── simulator.py         # Générateur de bots/messages piloté depuis /admin
├── engine/
│   ├── orchestrator.py      # Machine à états de session + boucle asyncio
│   ├── teams.py             # TeamManager (hybride ≤20 / split alphabétique médian)
│   ├── scoring.py           # ScoringService + persistance fin de manche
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
    platform: Literal["youtube", "tiktok", "twitch", "web", "bot"]  # "twitch" réservé V2
    platform_user_id: str         # Identifiant stable sur la plateforme
    username: str                 # Pseudo affiché (sanitisé, max 24 car.)
    avatar_url: str | None        # URL PP ou None (fallback côté client)
    text: str                     # Message brut nettoyé (max 200 car.)
    timestamp: datetime
```

**Priorité des adapters MVP :**
- **YouTube Live** (`youtube.py`) est prioritaire pour le MVP (YouTube Data API v3 gRPC `StreamList`).
- **TikTok Live** (`tiktok.py`) : *best-effort* via `TikTokLive` (activable via la même interface `ChatAdapter`).
- **WebChat** (`web.py`) et **BotSimulator** (`simulator.py`) : natifs dès le MVP.
- **Twitch IRC** (`twitch.py`) : **hors MVP** (extension V2 prévue via client IRC sur `websockets`).

**Responsabilités du `ChatIngestionHub` :**
- **Gestion dynamique à chaud (hot-swap)** : les adapters externes peuvent être démarrés, arrêtés ou reconfigurés **à chaud depuis `/admin`** (ex. changer un `video_id` / `live_chat_id` YouTube ou un `unique_id` TikTok à chaque nouveau live) sans redémarrer `backend` ni couper les manches ou WebSockets en cours.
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
    PLAYING --> TIEBREAKER : Égalité éligible ou revanche manuelle
    PLAYING --> RESULTS : Résultat définitif
    TIEBREAKER --> PLAYING : Revanche (après 5 s)
    PLAYING --> INTERMISSION : Arrêt admin avec scores
    TIEBREAKER --> INTERMISSION : Arrêt admin avec scores
    RESULTS --> INTERMISSION : Fin célébration (~10s) + rotation jeu
```

- **Boucle de tick** : une tâche `asyncio` cadencée (ex. **10 Hz**, `dt = 0.1 s` ; configurable par jeu jusqu'à 20 Hz) draine la queue des messages entrants, met à jour l'état du phase/jeu actif, puis diffuse le snapshot d'état via `Broadcaster` (soit à chaque tick si l'état a changé, soit à fréquence réduite si rien n'a bougé).
- **Phase `INTERMISSION`** : écoute la commande `ready` (insensible à la casse) ou l'action web `ready`. Ajoute le joueur au lobby, incrémente la **jauge de hype** (0–100 %), et prépare la sélection du jeu suivant via `GameRegistry`.
- **Phase `PLAYING`** : instancie le `GameModule`, appelle `on_start(context)` avec les joueurs `ready`, puis route chaque message vers `on_message(player, text)`. Tout joueur non inscrit qui envoie un message valide est inscrit à la volée (`on_player_join`).
- **Phase `TIEBREAKER`** — Compte à rebours de 5 s avant une nouvelle instance du même jeu, avec les mêmes équipes. Une seule revanche automatique par partie jouée, hors inactivité. Aucun message de départage ne donne de point.
- **Phase `RESULTS`** : appelle `ScoringService.commit_match(...)` pour persister la manche et mettre à jour les scores globaux en DB, puis diffuse le podium pendant 10 s avant de passer à l'intermission suivante.

### 3.4 Contrat d'un Mini-Jeu (`GameModule`) & Commandes
Tout mini-jeu est un module Python autonome enregistré via `@register_game` (et associé côté frontend à son moteur de rendu Canvas 2D et à ses contrôles interactifs `/play` enregistrés sous le même `game_id`).  
Les commandes sont déclarées de manière déclarative via `@command(...)` (avec gardes d'équipe, cooldown par commande, `hide_from_feed` et parsing/typage automatique des arguments) plus un `@fallback_handler` optionnel pour le texte libre. Les handlers et `on_tick()` sont strictement synchrones, avec un hook `async def setup(ctx)` optionnel avant le démarrage de la manche.

> **Spécification complète du SDK** (tous les types Python/Pydantic, les décorateurs `@command`/`@fallback_handler`, l'ordre de priorité de routage, les types TypeScript `GameCanvasRenderer` / `GameControlsProps` / `registerGame` et un exemple complet) : voir [GAME_SDK.md](GAME_SDK.md).

`GameContext` fournit au module un accès contrôlé aux joueurs actifs, au `TeamManager` (si `mode == "team"`) et au générateur d'effets sonores (`emit_sfx(sfx_id)`).  
**Gestion de la latence** : L'équité face aux 3–10 s de latence YouTube/TikTok est assurée par le design des mini-jeux (fenêtres de vote et tours non-réflexes) et par `grace_period_sec` lorsque le jeu l'active, sans brider artificiellement la réactivité (< 100 ms) de `/play`.

### 3.5 Gestion des équipes (`TeamManager`)
Pour les jeux `mode == "team"` (2 équipes : `team_a`, `team_b`) :
- **Seuil configurable** : `TEAM_LIST_THRESHOLD = 20` (par défaut).
- **Mode `LIST` (`nb_joueurs ≤ 20`)** : chaque joueur est assigné en round-robin équilibré à son arrivée ; le payload d'état inclut la liste des joueurs par camp pour affichage direct sur le HUD.
- **Mode `ALPHA_SPLIT` (`nb_joueurs > 20`)** : dès que le seuil est dépassé (ou si déjà > 20 au démarrage), le `TeamManager` calcule la **lettre pivot médiane** des pseudos présents (ex. `M`, donnant `0–M` = Équipe A, `N–Z` = Équipe B) et l'expose dans le HUD (`split_rule: { pivot: "M", team_a_label: "A–M", team_b_label: "N–Z" }`). Tout nouveau joueur en cours de manche est classé instantanément selon cette règle publique, sans changer l'équipe des joueurs déjà affectés.
- **Commande manuelle** : si `allow_manual_team` est vrai, `team1` / `team2` (ou alias configurés par le jeu, ex. `plantes` / `zombies`) permet de basculer tant que l'écart entre les deux équipes reste inférieur à un seuil d'équilibrage (ex. 20 % ou 2 joueurs).

---

## 4. Protocole Temps Réel (WebSockets) & API REST

### 4.1 WebSockets
- **`GET /ws/stream`** *(lecture seule)* : utilisé par la vue `/stream` (et par `/admin` pour la supervision). Reçoit un message JSON `state_update` structuré :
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
      "commands": [{ "name": "plant", "usage": "p A2", "team": "team_a", "cooldown_sec": 2.0 }],
      "state": { "...": "spécifique au GameModule" }
    },
    "teams": {
      "strategy": "ALPHA_SPLIT",
      "team_a": { "id": "team_a", "name": "Plantes", "color_hex": "#00EFFF", "rule": "A–M", "count": 24, "members_preview": [] },
      "team_b": { "id": "team_b", "name": "Zombies", "color_hex": "#FF29B8", "rule": "N–Z", "count": 23, "members_preview": [] }
    },
    "recent_feed": [{ "seq": 1, "is_command": true, "username": "Lucas", "avatar_url": "...", "platform": "youtube", "text": "p B2" }],
    "sfx_events": ["spawn_plant"]
  }
  ```
- **`GET /ws/play`** *(bidirectionnel)* :
  - *Client → Serveur* :
    - `{ "type": "hello", "session_id": "uuid", "username": "Julien", "avatar_seed": "julien-1" }` (identification invité zéro friction).
    - `{ "type": "chat", "text": "p B2" }` ou `{ "type": "ready" }`.
  - *Serveur → Client* : mêmes `state_update` que `/ws/stream` + un bloc personnel `me` (`player_key`, `username`, `team`, `score_in_match`, `global_score`, `cooldowns_ms`, `game_state` — voir [GAME_SDK.md](GAME_SDK.md)).

### 4.2 API REST (`/api/*`)

FastAPI expose le schéma OpenAPI des routes implémentées (`/openapi.json`). Les routes suivantes décrivent le contrat cible ; les routes d'administration des sorties RTMP sont déjà implémentées.

- `GET /api/health` — État de santé du serveur, de la DB et des adapters chat.
- `GET /api/leaderboard?period=all|daily&limit=50&offset=0&q=` — Classement paginé et recherchable.
- `GET /api/players/{player_id}` — Profil joueur (stats agrégées, rang, badges, 20 dernières manches).
- `GET /api/matches?limit=20` — Historique récent des manches jouées.
- `POST /api/admin/finish-game` *(Bearer `ADMIN_TOKEN`)* — Enregistrer les scores acquis et retourner en attente (`409 Conflict` hors partie ou compte à rebours de revanche).
- `POST /api/admin/next-game` *(Bearer `ADMIN_TOKEN`)* — Forcer la transition vers le jeu suivant (ou un `game_id` précis).
- `GET /api/admin/rotation` *(Bearer `ADMIN_TOKEN`)* — Lire la rotation de jeux active (`registered_games`, `pool`, `queue`, `target_player_count`).
- `PUT /api/admin/rotation` *(Bearer `ADMIN_TOKEN`)* — Mettre à jour la rotation de jeux.
- `POST /api/admin/tiebreaker` *(Bearer `ADMIN_TOKEN`)* — Relancer le jeu à zéro avec les mêmes équipes (`409 Conflict` hors manche active).
- `POST /api/admin/announce` *(Bearer `ADMIN_TOKEN`)* — Afficher un message des organisateurs sur le stream et `/play` (200 caractères, six lignes maximum).
- `GET /api/admin/streams` *(Bearer `ADMIN_TOKEN`)* — Lister les destinations RTMP de YouTube et TikTok, leur activation souhaitée et la présence d’une clé.
- `PUT /api/admin/streams/{platform}` *(Bearer `ADMIN_TOKEN`)* — Gérer l’adresse, l’activation et la clé d’une destination. La clé est chiffrée en SQLite et le contrat la définit en écriture seule.
- `GET /api/admin/streams/status` *(Bearer `ADMIN_TOKEN`)* — Lire l’état des encodeurs et la présence du worker.
- `PUT /api/admin/adapters/{platform}` *(Bearer `ADMIN_TOKEN`)* — Connecter, déconnecter ou reconfigurer à chaud un adapter externe (`youtube` : `video_id`, `live_chat_id` ou `@handle` ; `tiktok` : `unique_id` ; `twitch` réservé V2) sans redémarrer le backend.
- `PUT /api/admin/simulator` *(Bearer `ADMIN_TOKEN`)* — Démarrer/arrêter/configurer les bots simulés (`count`: 0–200, `rate_per_sec`, `unranked`: true par défaut).
- `GET /api/admin/bans` *(Bearer `ADMIN_TOKEN`)* — Lister les utilisateurs bannis.
- `PUT /api/admin/bans/{platform}/{platform_user_id}` *(Bearer `ADMIN_TOKEN`)* — Bannir un utilisateur (idempotent).
- `DELETE /api/admin/bans/{platform}/{platform_user_id}` *(Bearer `ADMIN_TOKEN`)* — Débannir un utilisateur (`204 No Content`, idempotent).
- `GET /api/admin/status` *(Bearer `ADMIN_TOKEN`)* — Santé détaillée des adapters chat, nombre de connexions WS, état de la boucle.

---

## 5. Modèle de données

La persistance retenue en développement et en production MVP est **SQLite en mode WAL** (`PRAGMA journal_mode=WAL`, `busy_timeout=5000`, `foreign_keys=ON`), pilotée par **SQLAlchemy 2.0** et **Alembic** (`render_as_batch=True`). L'architecture reste compatible **PostgreSQL** via `DATABASE_URL` si une montée en charge ultérieure l'impose.

```mermaid
erDiagram
    PLAYERS ||--o{ MATCH_PARTICIPANTS : plays
    PLAYERS ||--o| PLAYER_PORTRAITS : chooses
    MATCHES ||--o{ MATCH_PARTICIPANTS : includes

    PLAYERS {
        int id PK
        string platform "youtube|tiktok|web"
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

    PLAYER_PORTRAITS {
        int player_id PK, FK
        string seed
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
- **Exclusion des bots de la DB** : Les joueurs `platform == "bot"` vivent uniquement en mémoire pendant la manche et ne sont **jamais** insérés dans `players` ni `match_participants` (zéro pollution du leaderboard). Par défaut, une manche lancée avec le simulateur de bots actif est marquée non-classée (ne distribue pas de points globaux), option désactivable dans `/admin`.
- **Badges (`/profile/:id`)** : calculés dynamiquement à partir des stats (ex. *Première victoire*, *10 parties jouées*, *Série de 3 victoires*, *Top 10*) sans table dédiée en MVP.
- **Destinations RTMP (`stream_destinations`)** : table déjà implémentée qui persiste l'URL d'ingest, l'activation souhaitée et la clé de diffusion chiffrée par Fernet (voir section 8.1).

---

## 6. Architecture Frontend (`frontend/src/`)

- **BIMZ** utilise l’avatar jaune sur fond violet de la chaîne. Le logo renvoie à `/` et `/?clean` conserve la capture verticale. Sur le stream, `bimz.top` reste dans la zone lisible sous les commandes, avec un dégradé arc-en-ciel continu, un zoom léger et une rotation interpolée. Toutes les cinq secondes, une courte phrase rappelle un avantage du site, le classement, une commande contextuelle ou les statistiques.

- **Langage, Styling & Routing** : **TypeScript strict (`.ts`/`.tsx`)**, **CSS Modules** adossés aux tokens de `frontend/src/styles/theme.css`, icônes **`@phosphor-icons/react`** (voir section 8.2) et `react-router-dom` avec six routes dont l’accueil BIMZ `/`, puis `/stream`, `/play`, `/leaderboard`, `/profile/:id`, `/admin`.
- **Hook temps réel partagé (`useGameSocket`)** : gère la connexion WebSocket typée (`StateUpdatePayload`), la reconnexion automatique avec backoff silencieux (pas de modale d'erreur sur `/stream`), et expose l'état courant.
- **Registre de rendu partagé (`registerGame` / Canvas 2D)** : chaque mini-jeu enregistre sous son `game_id` une `GameClientDefinition` (voir [GAME_SDK.md](GAME_SDK.md)) combinant un **moteur de rendu Canvas 2D** (`createRenderer`, carré 1080×1080) réutilisé à l'identique sur `/stream` et `/play`, et un composant React optionnel `Controls` pour `/play` (`onCommand`) :
  - Sur `/stream`, le moteur Canvas 2D du jeu dessine directement dans le carré central 1080×1080 du `<canvas data-stream-canvas>` global 1080×1920 (rendu 100 % passif / lecture seule).
  - Sur `/play`, le même moteur Canvas 2D rend le plateau 1:1 dans la vue joueur et les contrôles interactifs React associés (boutons A/B/C/D, actions rapides, clics sur la grille) émettent sur `/ws/play` exactement les mêmes commandes texte normalisées que le chat.
- **Spécificités `/stream` (rendu intégral sur `<canvas>`)** :
  - Canvas natif verrouillé en **1080×1920** (`<canvas data-stream-canvas>`, mis à l'échelle par CSS en dev local sans altérer sa résolution interne) afin d'être capturé directement par `streamer/` via `canvas.captureStream()`.
  - Composition complète dans le Canvas 2D : HUD haut (commandes du chat au-dessus du plateau, entre x=120 et x=960), carré de jeu 1:1, HUD bas (équipes, domaine et crédits du jeu, sans chat) et avatars/PP avec portrait animalier déterministe en cas d'échec de chargement ou de blocage CORS.
  - Sur /stream, prolonger la première et la dernière ligne de pixels du plateau par un fondu derrière les deux bandeaux. Les textes et les commandes restent nets.
  - Sur le stream et sur /play, limiter les consignes à environ six mots et privilégier les pictogrammes. Éviter les points médians dans toute l’interface.
  - Respect strict des **safe zones** mobiles (bande haute libre pour l'UI plateforme, aucune commande dans les 200 px du bas couverts par TikTok ou YouTube Shorts, invitation centrée sous les équipes et crédits blancs au bord inférieur, marges symétriques de 120 px pour centrer les deux bandeaux et éviter les icônes sociales).
  - **Audio** : les SFX et la musique d'antenne (fichiers locaux CC0 préchargés dans `frontend/public/audio/`) sont routés vers la destination Web Audio fournie par le service de diffusion via l'événement `broadcastaudio`.
- **Spécificités `/play` & pages compagnon** :
  - Responsive (mobile-first et 16:9 desktop) : affiche le plateau Canvas 1:1 partagé, les contrôles interactifs du jeu actif (`onCommand`), un bandeau compact (mon équipe, mon score, timer), le composant React `<PlayerAvatar />` (avec fallback SVG déterministe pour `/play`, `/leaderboard`, `/profile/:id`), des zones tactiles sur le plateau et le bouton `Ready`. Le chat Web est en lecture seule. Les avatars des deux équipes flottent légèrement au-dessus des commandes, ou en dessous sur mobile. Le lien bleu vers le classement porte une flèche de sortie et ouvre un nouvel onglet. Le serveur conserve séparément les 20 derniers messages, les 20 dernières arrivées humaines et les 20 dernières commandes publiques. Il les ordonne par `seq` dans `recent_feed`. « Discussions » inclut les arrivées (is_join) et masque les commandes (is_command). Une première action acceptée ou un premier ready génère une seule annonce par joueur et par manche. Le quiz affiche les pions et le total par réponse en direct. La solution et les gains du quiz ainsi que les votes du potager restent côté serveur jusqu’au bilan. Les crédits se placent sous le carré.
  - Identité invitée persistée dans `localStorage` (`session_id`, `username`, `avatar_seed`), modifiable à tout moment. Le sélecteur propose huit mascottes et permet de mélanger les variantes. Le classement et le profil reprennent le dernier choix enregistré en fin de manche dans `player_portraits`. Les photos de plateforme ont priorité. Les bots ont une génération distincte et un badge robot en bas à droite du pion.

---

## 7. Déploiement VPS 24/7 & Pipeline de Diffusion (`docker-compose.yml` & `streamer/`)

Le déploiement sur **VPS dédié 24/7** (avec nom de domaine et HTTPS/WSS pour le QR code `/play`) repose sur **3 services Docker** (`frontend`, `backend`, `streamer`), avec **Caddy** en point d'entrée HTTPS/WSS automatique :

1. **`backend`** : image Python 3.12-slim + Uvicorn (`--workers 1`, indispensable car l'état live est en mémoire). Monte le volume persistant **SQLite WAL** (migrations **Alembic** appliquées au déploiement ; compatible PostgreSQL via `DATABASE_URL`). Expose `PUBLIC_BASE_URL` (ex. `https://stream.mon-domaine.fr`) pour la génération du QR code `/play`.
2. **`frontend`** : build statique Vite servi par **Caddy**, qui termine automatiquement le TLS (HTTPS/WSS via Let's Encrypt), reverse-proxy `/api/*` et `/ws/*` vers `backend:8000`, et bloque tout accès public à `/internal/*`.
3. Le service **`streamer`** assure la capture et la diffusion RTMP. Il peut redémarrer indépendamment de `backend`.
   - Chromium headless ouvre `/stream` et capture le canvas 1080 × 1920 et le mixage Web Audio dédié. Cette approche reprend la capture validée dans le POC et fonctionne sans écran virtuel. Elle impose de composer le HUD dans le canvas.
   - FFmpeg encode en **H.264/AAC** selon `STREAM_FPS` (`30` par défaut), `STREAM_BITRATE` (`4500k` par défaut) et `STREAM_PRESET` (`veryfast` par défaut). Un encodeur par destination permet de modifier une sortie ou de la relancer indépendamment ; la charge CPU avec 1 puis 2 sorties simultanées est à mesurer sur le VPS cible.
   - Le service lit les sorties actives et remonte l’état des encodeurs via l'API interne FastAPI (`/internal/streamer/*`, réseau privé Docker). Un watchdog relance la capture ou les encodeurs qui ne progressent plus ; la supervision globale et l'endurance 24 h/24 seront validées en recette sur le VPS cible. [Service de diffusion](streamer/README.md)

---

## 8. Sécurité, Risques techniques & Choix techniques retenus

### 8.1 Risques identifiés & mitigations
- **Quotas YouTube Data API v3** : l'ingestion YouTube reposant sur l'API officielle en streaming gRPC (`StreamList`), la consommation de quotas en 24/7 doit être maîtrisée. *Mitigation* : fournir directement le `video_id` ou le `live_chat_id` depuis `/admin` (évite les appels coûteux `search.list`), suivre le quota journalier, et conserver `/play` + le simulateur `/admin` pour garantir un fonctionnement autonome indépendamment des APIs externes.
- **Instabilité des endpoints non-officiels (TikTok)** : `TikTokLive` dépend d'endpoints privés susceptibles de changer sans préavis. *Mitigation* : adapter isolé derrière `ChatAdapter` en mode *best-effort*, supervisé dans sa propre tâche `asyncio` avec backoff exponentiel et désactivable à chaud sans perturber YouTube, `/play` ni la boucle de jeu.
- **CPU/RAM du conteneur `streamer` (multi-encodeur)** : Chromium headless associé à un encodeur FFmpeg H.264 indépendant par destination (YouTube + TikTok simultanément) sollicite fortement le CPU (~4 vCPU et ~2–4 Go RAM recommandés pour deux sorties 1080×1920 à 30 fps). *Mitigation* : exposer les variables d'environnement `STREAM_FPS` (défaut `30`, ex. `25`, avec GOP = `2 × STREAM_FPS`), `STREAM_BITRATE` (défaut `4500k`, `bufsize = 2 × STREAM_BITRATE`) et `STREAM_PRESET` (défaut `veryfast`, abaissable à `superfast`), et valider la charge sur le VPS cible avec 1 puis 2 sorties simultanées.
- **Sécurité `/admin`, `/internal/streamer/*` & XSS** :
  - *Authentification & secrets* : deux Bearer tokens forts et distincts par environnement (`ADMIN_TOKEN` pour `/api/admin/*`, `STREAMER_TOKEN` pour `/internal/streamer/*`), vérifiés en temps constant (`secrets.compare_digest`), avec HTTP 503 si non configurés. Les clés RTMP sont chiffrées au repos via Fernet (`STREAM_CREDENTIAL_KEY`), en écriture seule (`writeOnly`, jamais renvoyées en `GET`), avec `Cache-Control: no-store`, et les logs bruts de FFmpeg sont écartés pour éviter toute fuite d'URL ou de clé.
  - *Exposition réseau & routes de démo* : `/internal/streamer/*` reste strictement limité au réseau privé Docker (bloqué côté reverse proxy public), HTTPS/WSS et CORS restreint au domaine public en production, et la route de démo non authentifiée `POST /api/commands` (et `/batch`) doit être retirée ou protégée avant la mise en production (remplacée par `/ws/play` et le `ChatIngestionHub`).
  - *XSS & anti-abus chat* : les pseudos et messages publics sont rendus exclusivement en texte React ou `CanvasRenderingContext2D.fillText` (jamais `dangerouslySetInnerHTML`), avec sanitisation, longueur bornée et rate-limiting par `(platform, platform_user_id)` côté backend.
- **Droits audio (Content ID YouTube / TikTok)** : un effet sonore ou une musique protégée peut couper ou bloquer la diffusion 24/7. *Mitigation* : n'utiliser que des fichiers audio locaux sous licence CC0 / libre de droits vérifiée sans Content ID.

### 8.2 Choix techniques retenus
- **Connecteurs chat Python** *(alignés sur `POCs/chat-poc`)* :
  - **YouTube (MVP)** : API officielle **YouTube Data API v3** en streaming gRPC (`V3DataLiveChatMessageService/StreamList` via `grpcio` / `protobuf`) + `httpx` pour la résolution (`@handle`, `video_id`, `live_chat_id`).
  - **TikTok (MVP, best-effort)** : **`TikTokLive`** (`>=7.0.1`).
  - **Twitch** : **hors MVP** (extension V2 prévue via client IRC sur `websockets`).
- **Styling frontend & icônes** *(cohérents avec la direction artistique Hyper Arcade, section 9)* :
  - **CSS** : **CSS Modules** (`.module.css`, natif Vite 8, sans framework UI tiers) adossés au fichier de design tokens `frontend/src/styles/theme.css` (section 9.3), adapté aux aplats francs, aux reliefs des boutons principaux et aux animations `@keyframes` (avec `prefers-reduced-motion`).
  - **Icônes** : **`@phosphor-icons/react`** (`weight="fill"` et `"duotone"` sur `/play`, `/leaderboard`, `/profile` pour coller à l'esthétique cartoon/arcade ; `weight="bold"` ou `"regular"` sur `/admin`), complété ponctuellement par des SVG custom si des besoins spécifiques apparaissent.
- **Base de données & migrations** : **Alembic dès maintenant** avec `render_as_batch=True` pour supporter proprement les `ALTER TABLE` sous **SQLite en mode WAL** tout en restant compatible **PostgreSQL** ; un reset (*squash*) en une migration initiale propre pourra être effectué juste avant la mise en production persistante.
- **Polices, assets visuels, animations & audio de `/stream`** :
  - **Polices** : **Titan One** et **Outfit** (section 9.5) **bundlées localement en WOFF2 via `@fontsource/titan-one` et `@fontsource/outfit`** (avec attente `document.fonts.ready` avant le premier rendu Canvas), sans dépendance CDN en diffusion 24/7.
  - **Visuels & transitions** : rendu **vectoriel/procédural en Canvas 2D** sur `<canvas data-stream-canvas>` (particules, bannières, squash & stretch à 30 fps, dans la continuité de `frontend/src/game/renderer.js` et `sprites.js`), complété au besoin par des assets locaux SVG/WebP dans `frontend/public/assets/`.
  - **Audio** : **fichiers locaux libres de droits / CC0 sans Content ID** (`OGG`/`MP3` préchargés en `AudioBuffer` depuis `frontend/public/audio/`, ex. packs SFX arcade type Kenney CC0 + boucle musicale d'ambiance vérifiée) routés vers la destination Web Audio de l'événement `broadcastaudio`, avec synthé Web Audio en appoint/secours.
- **Modules mini-jeux (`games/pvz/`, `games/quiz/`)** : leur contrat d'intégration technique (Python + React TypeScript) est spécifié dans [GAME_SDK.md](GAME_SDK.md), et leur game design interne fait l'objet de documents dédiés par mini-jeu (hors périmètre de `DESIGN.md`).

---

## 9. Direction artistique — Hyper Arcade

Direction artistique retenue pour yt-shorts-games : arcade maximaliste, néon, pop et contrastée. Inspiration : [HOLY](https://fr.holy.com/) (univers pop, couleurs franches, identité ludique), poussée vers une esthétique game show / arcade compétitive. Il ne s'agit pas de reproduire la charte HOLY. Le HUD commun doit rester identifiable pendant la rotation des mini-jeux et lisible dans un live vertical compressé.

### 9.1 Palette officielle retenue

| Couleur | HEX | Usage | Texte sur fond | Contraste |
| --- | --- | --- | --- | --- |
| Coal | `#0A1016` | Fond général | `#FFFFFF` | 19.12:1 |
| Petrol | `#112430` | Surfaces HUD | `#FFFFFF` | 15.92:1 |
| Ice White | `#FFFDF5` | Texte principal | `#0A1016` | 18.77:1 |
| Acid Lime | `#C6FF00` | CTA / ready / succès | `#0A1016` | 16.12:1 |
| Hyper Pink | `#FF29B8` | Équipe B / magenta | `#0A1016` | 5.70:1 |
| Laser Cyan | `#00EFFF` | Équipe A / cyan | `#0A1016` | 13.46:1 |
| Cobalt Flash | `#2D5BFF` | Intermission / identité | `#FFFFFF` | 5.18:1 |
| Solar Yellow | `#FFE600` | Score / podium / hype | `#0A1016` | 15.08:1 |
| Blast Orange | `#FF7900` | Timer / alerte | `#0A1016` | 7.27:1 |
| Hot Red | `#FF405D` | Erreur / défaite | `#0A1016` | 5.59:1 |

### 9.2 Preview Mermaid

```mermaid
flowchart TB
    subgraph Base["BASE"]
    direction LR
    C0["Coal<br/>#0A1016"]
    C1["Petrol<br/>#112430"]
    C2["Ice White<br/>#FFFDF5"]
    end
    subgraph Core["HYPER ARCADE"]
    direction LR
    C3["Acid Lime<br/>#C6FF00"]
    C4["Hyper Pink<br/>#FF29B8"]
    C5["Laser Cyan<br/>#00EFFF"]
    C6["Cobalt Flash<br/>#2D5BFF"]
    end
    subgraph Effects["SCORES & FX"]
    direction LR
    C7["Solar Yellow<br/>#FFE600"]
    C8["Blast Orange<br/>#FF7900"]
    C9["Hot Red<br/>#FF405D"]
    end
    style C0 fill:#0A1016,color:#FFFFFF,stroke:#8299AA,stroke-width:3px
    style C1 fill:#112430,color:#FFFFFF,stroke:#8299AA,stroke-width:3px
    style C2 fill:#FFFDF5,color:#0A1016,stroke:#0A1016,stroke-width:3px
    style C3 fill:#C6FF00,color:#0A1016,stroke:#0A1016,stroke-width:3px
    style C4 fill:#FF29B8,color:#0A1016,stroke:#0A1016,stroke-width:3px
    style C5 fill:#00EFFF,color:#0A1016,stroke:#0A1016,stroke-width:3px
    style C6 fill:#2D5BFF,color:#FFFFFF,stroke:#0A1016,stroke-width:3px
    style C7 fill:#FFE600,color:#0A1016,stroke:#0A1016,stroke-width:3px
    style C8 fill:#FF7900,color:#0A1016,stroke:#0A1016,stroke-width:3px
    style C9 fill:#FF405D,color:#0A1016,stroke:#0A1016,stroke-width:3px
```

### 9.3 Design tokens CSS

Centralisés dans `frontend/src/styles/theme.css` (importé par les pages compagnon et reflété dans les constantes de rendu Canvas 2D de `/stream`).

```css
:root {
  --bg: #0A1016;
  --surface: #112430;
  --text: #FFFDF5;
  --primary: #C6FF00;
  --team-a: #00EFFF;
  --team-b: #FF29B8;
  --brand: #2D5BFF;
  --score: #FFE600;
  --warning: #FF7900;
  --danger: #FF405D;
  --on-bright: #0A1016;
  --on-brand: #FFFFFF;
  --gradient-hype: linear-gradient(90deg, #FF29B8, #FF7900, #FFE600);
  --gradient-arena: linear-gradient(135deg, #112430, #2D5BFF);
  --gradient-duel: linear-gradient(90deg, #00EFFF, #FF29B8);
}
```

### 9.4 Application au HUD et aux phases

- INTERMISSION : fond petrol, accents cobalt, bouton READY lime, jauge Hype en dégradé rose-orange-jaune avec valeur numérique.
- PLAYING : fond sombre pour le HUD, équipe A cyan / équipe B rose, timer blanc puis orange à l'approche de la fin. Les mini-jeux restent libres de leur palette interne.
- TIEBREAKER : accents orange et cobalt, contours épais, animation de transition ponctuelle.
- RESULTS : podium jaune solaire, confettis multicolores, score en gros chiffres, fond sombre ou cobalt.
- Sur le site, le plateau et le stream, poser les informations directement sur le fond. Structurer les groupes par l’alignement, l’espace, la taille du texte et, si nécessaire, un filet fin. Éviter les cartes imbriquées.
- Conserver les grandes formes géométriques animées du fond de stream. Assombrir le décor derrière les textes avec un dégradé et laisser les couleurs franches aux extrémités du flux.
- La navigation principale propose « Jouer » et « Classement ». Garder `/stream` et `/admin` accessibles par URL directe, hors de ce menu. Souligner le lien actif et les onglets sélectionnés. Sur le classement, le profil et l’administration, privilégier les listes et les titres de section.
- Réserver les fonds vifs, les coins arrondis et les ombres décalées aux actions principales et aux commandes de jeu. Conserver les contours utiles à la lecture des pions, des champs et du focus clavier.
- À l’appui, les boutons principaux s’enfoncent en 55 ms puis remontent avec un léger rebond en 185 ms. Avec `prefers-reduced-motion`, conserver le changement de luminosité sans rebond.
- Utiliser une typographie massive et des pictogrammes. Éviter les petits textes néon sur néon, notamment en H.264 4:2:0.
- Les ratios du tableau sont calculés en sRGB selon la formule WCAG pour les couples indiqués. Conserver au moins 4,5:1 pour les textes usuels, 3:1 pour les grands textes et éléments fonctionnels ; ajouter libellés, formes ou icônes aux couleurs d'équipe et aux états. Tester le rendu réel sur mobile et après compression RTMP.
- Animation énergique mais lisible : rebonds, squash & stretch, transitions, particules, compteurs animés en réponse aux événements. Éviter les stroboscopes et les clignotements rapides ; respecter prefers-reduced-motion sur le web et exclure les flashs dangereux du stream. Les animations ne doivent pas masquer les commandes, scores ou timers.

### 9.5 Typographie — choix retenu (02/12/2026)

| Rôle | Police Google Fonts | Graisses |
| --- | --- | --- |
| Titres, scores, slogans, CTA majeurs | [Titan One](https://fonts.google.com/specimen/Titan+One) (pack 6) | 400 |
| Textes, HUD, navigation, commandes et formulaires | [Outfit](https://fonts.google.com/specimen/Outfit) (pack 1) | 400–800 |

Titan One apporte le côté cartoon massif et rebondi ; Outfit conserve une géométrie ludique et une bonne lisibilité pour les informations fonctionnelles. Utiliser Titan One pour les titres courts, et Outfit pour les textes longs et les données compactes.

```css
/* Polices WOFF2 bundlées localement dans frontend/src/main.tsx via :
 * @fontsource/titan-one/400.css
 * @fontsource/outfit/{400,500,600,700,800}.css
 */

:root {
  --font-display: 'Titan One', sans-serif;
  --font-body: 'Outfit', sans-serif;
}

body { font-family: var(--font-body); font-weight: 400; }
h1, h2, h3, .display-title, .score-display {
  font-family: var(--font-display);
  font-weight: 400;
}
```

Les fichiers WOFF2 sont bundlés localement via `@fontsource/titan-one` et `@fontsource/outfit` afin que le stream 24/7 ne dépende d'aucun CDN externe (le rendu Canvas attend `document.fonts.ready` avant le premier dessin).
