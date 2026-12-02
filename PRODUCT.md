# PRODUCT.md — Plateforme de Mini-Jeux Interactifs en Live Vertical

> **Projet APP5 Info** — Équipe : Lucas Monnier (`@LuKun14`), Alexandre Malfreyt (`@AlexMalfr`), Julien Rosse (`@JulienROSSE`).  
> **Portée de ce document** : Définition produit de la **plateforme de stream interactif automatisé** (boucle live, ingestion multi-chat, gestion des joueurs/équipes/scores, site compagnon et diffusion 24/7). Le game design détaillé de chaque mini-jeu (règles internes du Plants vs Zombies-like et du Quiz) est volontairement hors scope et sera spécifié dans des documents dédiés par module.

---

## 1. Vision & Pourquoi

L'objectif est de créer un **live stream interactif entièrement automatisé**, pensé nativement pour les plateformes de contenu vertical (**YouTube Shorts, TikTok, X, Instagram**), où les spectateurs jouent ensemble en temps réel directement via le chat du live ou depuis le site web compagnon.

### Ce qui rend le projet spécial
- **Zéro animateur humain requis** : le stream tourne en continu (24/7), enchaîne les mini-jeux, anime les transitions, calcule les scores et gère les égalités de manière autonome.
- En trois secondes, un spectateur arrivé depuis le flux Shorts comprend le jeu et peut rejoindre la partie en cours avec son compte de plateforme ou sans compte sur le web.
- Les spectateurs de YouTube et de TikTok jouent avec les visiteurs de `/play` sur un plateau commun. Leur photo de profil apparaît à l’écran avec la couleur de leur équipe le cas échéant.

### Inspirations assumées
| Inspiration | Ce que l'on retient |
|---|---|
| **Twitch Plays Pokémon** | Live autonome contrôlé par des commandes simples dans le chat. |
| **WarioWare** | Mini-jeux ultra-rythmés (~2 minutes max), règles lisibles instantanément. |
| **Everybody 1-2-Switch** | Mini-jeux en équipe contre équipe à taille arbitraire (jusqu'à 100+ joueurs) et interaction téléphone. |
| **Quipslop** | Stream automatisé en continu couplé à un site compagnon qui persiste le classement. |
| **Marbles on Stream** | Représentation visuelle des spectateurs (pseudo / PP) comme pions directement à l'écran. |
| **Choice Chamber / Mods PointCrow** | Effets collectifs déclenchés par le chat (votes, hype, réactions). |

---

## 2. Utilisateurs cibles

1. **Le Viewer de flux vertical (YouTube Shorts / TikTok)**
   - Découvre le live en scrollant sur mobile.
   - Peut subir quelques secondes de latence vidéo et veut rejoindre directement la partie.
   - Joue avec des commandes courtes dans le chat ou ouvre `/play` depuis le lien partagé.
2. **Le Joueur Web (`/play`)**
   - Arrive via un lien ou le QR code affiché sur le stream.
   - Veut voir le plateau rendu côté client en temps réel (< 100 ms de latence), envoyer des commandes avec des boutons et consulter son classement journalier ou hebdomadaire.
3. **L'Opérateur / Équipe (mode démo & exploitation)**
   - Depuis `/admin`, pilote la rotation et l’ordre des prochains jeux, envoie des annonces à l’écran ou dans les chats, modère les joueurs, ajuste le nombre cible de joueurs pour les bots et gère les flux des plateformes.

---

## 3. Objectifs, Non-objectifs & Anti-objectifs

### Objectifs (MVP)
- Diffuser automatiquement en continu un flux **vertical 9:16 (1080×1920)** depuis un **VPS dédié 24/7** (avec nom de domaine HTTPS/WSS) sans intervention humaine.
- Faire jouer simultanément **de 2 à ~200 joueurs** depuis `/play` et les chats live. **YouTube Live** est prioritaire pour le MVP, avec **TikTok** selon les accès disponibles. Les deux sont configurables à chaud depuis `/admin`.
- Enchaîner automatiquement une rotation de mini-jeux modulaires (V1 : **Plants vs Zombies-like** en équipe et **Quiz de culture G** en individuel).
- Offrir un site compagnon complet : `/stream`, `/play` (interactif), `/leaderboard`, `/profile/:id` et `/admin`.
- Persister un **scoring global cross-jeux** et un historique consultable sur le site, avec des classements globaux, journaliers et hebdomadaires.

### Non-objectifs (hors MVP)
- Game design détaillé des mini-jeux individuels (spécifié par module séparément).
- Authentification OAuth / création de comptes obligatoires et fusion inter-plateformes d'un même humain.
- Soumission communautaire de questions de quiz avec modération automatique (`/submit`) — prévu en V2.
- Monétisation (dons, cadeaux TikTok/SuperChat déclenchant des bonus) — piste V2.
- Support de plusieurs streams indépendants en parallèle (multi-tenant).

### Anti-objectifs (ce qui ferait échouer le produit même s'il fonctionne techniquement)
- **Écran illisible à 200 joueurs** : trop de pseudos/avatars superposés ou texte masqué par les boutons natifs de TikTok/YouTube Shorts.
- **Expérience punitive face à la latence** : mécaniques ou UX qui rendent la participation depuis YouTube/TikTok impossible à cause du délai de 5–10 s.
- **Friction d'entrée** : obliger à créer un compte ou lire un règlement avant de jouer.
- **Stream « mort »** : écran figé ou message d'erreur technique visible à l'antenne quand un connecteur de chat se déconnecte ou qu'il n'y a pas encore de joueurs.

---

## 4. Contraintes produit

- Le plateau reste un **carré central (1:1)**. Dans `/stream`, il s’inscrit dans une vue **9:16 de 1080 × 1920**, avec des HUD haut et bas et des marges pour les interfaces mobiles. Dans `/play`, la vue est en **16:9 ou équivalent**, avec un HUD et des commandes adaptés au jeu.
- Le jeu reste agréable dès **2 joueurs**, avec des bots si besoin, et lisible jusqu’à **~200 joueurs actifs simultanés**.
- **Latence & anti-spam** : Les chats live (notamment YouTube) imposent des quotas, du polling et une latence de plusieurs secondes ; la plateforme doit absorber les rafales de messages (rate-limiting par joueur, déduplication) sans bloquer le rendu.
- **Drop-in / Drop-out permanent** : Un joueur peut arriver ou partir au milieu d'une manche sans bloquer ni casser la partie.

---

## 5. Boucle de jeu & Cycle de vie d'une session

La plateforme orchestre une boucle infinie composée de phases fixes, indépendante des mini-jeux branchés :

```text
[RESULTS + INTERMISSION 5–10 s] ──► [PLAYING ~2 min] ──► [TIEBREAKER? ~15 s]
            ▲                                                       │
            └─────────────── Rotation jeu suivant ──────────────────┘
```

1. **Résultats et intermission (5 à 10 s)**
   - Affiche les résultats précédents, le haut du classement et le QR code vers `/play`.
   - Annonce le prochain jeu, son mode et ses commandes pendant un compte à rebours animé.
   - Les spectateurs tapent `!ready` ou utilisent *Prêt* sur `/play`. Leur pseudo et leur photo apparaissent à l’écran et font monter la **jauge de hype**.
   - À la fin du compte à rebours, des bots complètent le groupe jusqu’à la cible définie. Les équipes sont assignées et affichées avant le début de la manche.
2. **Manche de jeu (`PLAYING`, ~2 minutes)**
   - Le mini-jeu actif prend le contrôle du carré central (`GameStage`).
   - Les joueurs déjà prêts sont inscrits dès le départ. Un `!ready` ou une commande valide inscrit automatiquement un nouveau joueur en cours de manche.
   - Le HUD haut/bas affiche le timer, le rappel des commandes, les scores/équipes et un flux visuel léger des dernières actions.
3. **Tie-breaker (optionnel, ~15 s)**
   - Déclenché uniquement si le mini-jeu se termine sur une égalité et demande un départage.
   - Géré au niveau de la plateforme par un micro-défi universel rapide (ex. « Cri du chat » : l'équipe ou le joueur qui génère le plus de messages/votes sur 10 s, ou Pierre-Feuille-Ciseau majoritaire).
   - Après le départage ou la fin de la manche, la plateforme calcule les points et repasse à l’intermission avec les résultats.

---

## 6. Identité joueur, Équipes & Scoring global

### Identité (Zéro friction)
- Le compte sur YouTube ou TikTok identifie le joueur par `(platform, platform_user_id)`. Le chat fournit son pseudo et sa photo. La V2 pourra permettre de retrouver ce compte depuis `/play`.
- Sur `/play`, le joueur choisit un pseudo et un avatar, ou en reçoit des générés. Un identifiant de session dans `localStorage` conserve son identité et son score d’une manche à l’autre dans son navigateur.
- La photo ou l’avatar généré sert de pion animé sur le plateau. Un contour peut signaler l’équipe et l’avatar peut aussi refléter un état de jeu, comme un cooldown.

### Attribution des équipes (Hybride adaptatif plateforme)
Pour les mini-jeux en équipe (ex. PvZ-like), la plateforme fournit un service d'équipes unifié, compréhensible sans notification privée :
- **Petit groupe (≤ 20 joueurs actifs)** : affectation équilibrée automatique (round-robin) avec affichage explicite des pseudos/PP dans chaque camp sur le HUD.
  - Le HUD peut passer d’une liste de pseudos à une grille de photos selon le nombre de joueurs.
- **Grand groupe (> 20 joueurs actifs)** : bascule automatique sur une **règle publique transparente** affichée en permanence dans le HUD — un **split alphabétique médian** (ex. pseudos `A–M` dans l'Équipe 1, `N–Z` dans l'Équipe 2, ou pivot calculé sur la médiane des pseudos présents en début de manche). Un spectateur qui rejoint en cours de route sait immédiatement dans quel camp il joue.
- **Override manuel (optionnel)** : si le mini-jeu l'autorise, un joueur peut changer ou choisir son équipe via commande (`!team1` / `!team2`), sous réserve d'équilibrage.

### Scoring global cross-jeux
*(Choix par défaut proposé — ajustable par configuration)*  
Pour rendre comparables des mini-jeux très différents (équipe vs solo) dans un leaderboard unique :
- **Participation active** : `+10 pts` pour tout joueur ayant effectué au moins une action valide durant la manche.
- **Performance / Victoire** :
  - *Jeu en équipe* : `+50 pts` pour chaque membre actif de l'équipe gagnante (`+25 pts` en cas d'égalité non départagée).
  - *Jeu individuel* : podium bonifié (ex. 1er `+100 pts`, 2e `+70 pts`, 3e `+50 pts`, top 25 % `+30 pts`), ou score normalisé sur 100 fourni par le mini-jeu.
- Les points s'accumulent dans un **classement global (All-Time)** et un **classement de session / journalier**.

---

## 7. Pages du site compagnon (Périmètre MVP)

| Route | Public | Rôle & contenu principal |
|---|---|---|
| **`/stream`** | Capture serveur (Chromium headless) | Vue **1080×1920** plein écran, 100 % autonome, sans barre de navigation ni popups. Affiche le HUD haut, le carré central `GameStage`, le HUD bas (commandes, QR code `/play`) et joue les effets sonores (Web Audio). |
| **`/play`** | Joueurs web / mobile | Le jeu est rendu côté client et synchronisé en WebSocket (< 100 ms). Les contrôles dynamiques et les interactions sur le plateau émettent les mêmes commandes que le chat. Le joueur dispose aussi d’un chat libre, d’un bouton *Prêt*, d’un indicateur d’équipe et de son score. |
| **`/leaderboard`** | Tous les spectateurs | Classement global et journalier (PP, pseudo, plateforme, points, victoires), recherche par pseudo, et historique des dernières manches jouées. Les bots de simulation en sont toujours exclus. |
| **`/profile/:id`** | Tous les spectateurs | Fiche joueur : PP, plateforme, rang global, points totaux, taux de victoire, historique des manches récentes et badges débloqués. |
| **`/admin`** | Équipe / Opérateurs (protégé par token) | Configurer les destinations de diffusion et changer à chaud les sources de chat (ID YouTube, handle TikTok). Piloter la rotation, l’intermission et les départages, envoyer des annonces, modérer les joueurs et simuler jusqu’à 200 bots en mode non classé. |

### Aperçu du layout `/stream` (9:16 — 1080×1920)
```text
┌─────────────────────────────────┐  0 px
│  Safe zone haute (notif/status) │
│  [Jeu actif]   [01:42]   [48👥] │  HUD Haut (~360 px)
│  Équipe A (A–M)  vs  B (N–Z)    │
├─────────────────────────────────┤  ~360 px
│                                 │
│                                 │
│       CARRÉ DE JEU (1:1)        │  GameStage (1080 × 1080 px)
│         1080 × 1080 px          │  (Rendu spécifique au GameModule)
│                                 │
│                                 │
├─────────────────────────────────┤  ~1440 px
│  Commandes · Feed · [QR /play]  │  HUD Bas utile (~280 px)
│  ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─  │
│  Marge safe zone UI TikTok/YT   │  (~200 px réservés à l'overlay app)
└─────────────────────────────────┘  1920 px
```

---

## 8. Catalogue de mini-jeux (V1 & Pistes V2)

- **V1 (cibles de la plateforme)** :
  1. **Plants vs Zombies-like** *(mode équipe vs équipe, cases numérotées)* — valide le `TeamManager`, l'agrégation de commandes et les PP sur le plateau.
  2. **Quiz de culture G** *(mode individuel, banque de questions)* — valide le mode solo, les réponses rapides et le classement par manche.
- **Pistes V2 (hors MVP)** :
  - Soumission communautaire de questions (`/submit`) avec pré-filtrage automatique léger.
  - Nouveaux mini-jeux : Clash Royale-like, Football, Labyrinthe individuel (PP sur la carte), Mots croisés communautaires, Blind test.
  - Authentification OAuth optionnelle (lier son compte YouTube au site).
  - Vote du chat pendant l'intermission pour choisir le prochain mini-jeu.

---

## 9. Critères de succès MVP

1. **Autonomie 24/7** : Le pipeline Docker diffuse `/stream` en 1080×1920 vers au moins une destination RTMP et enchaîne les cycles *Intermission → Jeu → Résultats* sans intervention humaine pendant plusieurs heures.
2. Des joueurs sur YouTube Live ou TikTok et des joueurs sur `/play` jouent ensemble dans la même manche et apparaissent sur le même `/leaderboard`.
3. **Tenue en charge** : Le simulateur de `/admin` peut injecter 200 joueurs simulés sans faire chuter la fluidité de `/stream` ni bloquer l'API.
4. **Extensibilité prouvée** : Les 2 mini-jeux V1 (un jeu en équipe, un jeu solo) tournent sur le même contrat `GameModule` sans code spécifique en dur dans l'orchestrateur.

[Spécification produit dans Notion](https://app.notion.com/p/429f74572f8780c2aef8e1be7dd09225)
