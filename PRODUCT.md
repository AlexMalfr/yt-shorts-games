# PRODUCT.md — Plateforme de Mini-Jeux Interactifs en Live Vertical

> **Projet APP5 Info** — Équipe : Lucas Monnier (`@LuKun14`), Alexandre Malfreyt (`@AlexMalfr`), Julien Rosse (`@JulienROSSE`).
>
> **Portée de ce document** : Définition produit de la **plateforme de stream interactif automatisé** (boucle live, ingestion multi-chat, gestion des joueurs/équipes/scores, site compagnon et diffusion 24/7). Le game design détaillé de chaque mini-jeu (règles internes du Plants vs Zombies-like et du Quiz) est volontairement hors scope et sera spécifié dans des documents dédiés par module.

---

## 1. Vision & Pourquoi

L'objectif est de créer un **live stream interactif entièrement automatisé**, pensé nativement pour les plateformes de contenu vertical (**YouTube Shorts, TikTok, X, Instagram**), où les spectateurs jouent ensemble en temps réel directement via le chat du live ou depuis le site web compagnon.

### Ce qui rend le projet spécial

- **Zéro animateur humain requis** : le stream tourne en continu (24/7), enchaîne les mini-jeux, anime les transitions, calcule les scores et gère les égalités de manière autonome.
- **Immédiateté format « Shorts »** : un spectateur qui tombe sur le live en scrollant comprend en 3 secondes ce qui se passe, comment participer et peut rejoindre la partie en cours en utilisant leur compte de la plateforme ou sans compte dans le cas du web.

- **Multi-plateforme + Web synchronisé** : tous les spectateurs (YouTube, TikTok et visiteurs du site `/play`) jouent ensemble sur le même plateau, avec leur photo de profil (PP) représentée à l'écran entourées de la couleur de leur équipe le cas échéant.

### Inspirations assumées

| Inspiration | Ce que l'on retient |
| --- | --- |
| **Twitch Plays Pokémon** | Live autonome contrôlé par des commandes simples dans le chat. |
| **WarioWare** | Mini-jeux ultra-rythmés (\~2 minutes max), règles lisibles instantanément. |
| **Everybody 1-2-Switch** | Mini-jeux en équipe contre équipe à taille arbitraire (jusqu'à 100+ joueurs) et interaction téléphone. |
| **Quipslop** | Stream automatisé en continu couplé à un site compagnon qui persiste le classement. |
| **Marbles on Stream** | Représentation visuelle des spectateurs (pseudo / PP) comme pions directement à l'écran. |
| **Choice Chamber / Mods PointCrow** | Effets collectifs déclenchés par le chat (votes, hype, réactions). |

---

## 2. Utilisateurs cibles

1. **Le Viewer de flux vertical (YouTube Shorts / TikTok)**
   - Découvre le live en scrollant sur mobile.
   - A une attention courte, peut subir quelques secondes de latence vidéo, et veut pouvoir rentrer dans le jeu directement (sans inscription).
   - Interagit via des messages courts dans le chat (commandes simples), peut cliquer sur URL dans le chat pour jouer sans latence sur `/play`.
2. **Le Joueur Web (`/play`)**
   - Arrive via le lien (probablement en connaissance de l’existance du live).
   - Veut voir le plateau en temps réel (rendu sur son client, \< 100 ms de latence), cliquer/envoyer des commandes rapidement via des boutons au lieu de commandes, et consulter son classement journalier ou hebdomadaire.
3. **L'Opérateur / Équipe (nous)**
   - Pilote la plateforme via `/admin` : changer de jeu, ajuster le liste des jeux en shuffle, ajuster la liste des prochains jeux à suivre, envoyer des messages sur le flux vidéo ou dans le chat des plateformes, ajuster les paramètres, modérer un joueur ou régler la présence / quantité de bots si manque de joueurs (target player count), gérer les flux des différentes plateformes, et assurer les démonstrations en direct.

---

## 3. Objectifs, Non-objectifs & Anti-objectifs

### Objectifs (MVP)

- Diffuser automatiquement en continu un flux **vertical 9:16 (1080×1920)** depuis un **VPS dédié 24/7** (avec nom de domaine HTTPS/WSS) sans intervention humaine.
- Faire jouer simultanément **de 2 à \~200 joueurs** provenant des chats live (**YouTube Live** en priorité MVP, **TikTok** en best-effort, configurables à chaud depuis `/admin`) **et** du site web `/play`.
- Enchaîner automatiquement une rotation de mini-jeux modulaires (V1 : **Plants vs Zombies-like** en équipe et **Quiz de culture G** en individuel).
- Offrir un site compagnon complet : `/stream`, `/play` (interactif), `/leaderboard`, `/profile/:id` et `/admin`.
- Persister un **scoring global cross-jeux** all time et un historique consultable sur le site, en plus du leaderboard daily et weekly.

### Non-objectifs (hors MVP)

- Authentification OAuth / création de comptes obligatoires et fusion inter-plateformes d'un même humain.
- Monétisation (dons, cadeaux TikTok/SuperChat déclenchant des bonus) — piste V2.

### Anti-objectifs (ce qui ferait échouer le produit même s'il fonctionne techniquement)

- **Écran illisible à 200 joueurs** : trop de pseudos/avatars superposés ou texte masqué par les boutons natifs de TikTok/YouTube Shorts.
- **Expérience punitive face à la latence** : mécaniques ou UX qui rendent la participation depuis YouTube/TikTok impossible à cause du délai de 5–10 s.
- **Friction d'entrée** : obliger à créer un compte ou lire un règlement avant de jouer.

---

## 4. Contraintes produit

- **Format d'écran** : Le plateau de jeu occupe un **carré central (1:1)**
  - **9:16 vertical natif (1080×1920)** pour `/stream`, encadré par un HUD supérieur et un HUD inférieur respectant les **zones de sécurité (safe zones)** des interfaces mobiles (marges en bas pour le chat/description et à droite pour les icônes like/partage de TikTok et YT Shorts).
  - **16:9 ou équivalent** pour `/play`, encadré par un HUD et des contrôles à droite, adaptatifs en fonction des jeux.
- **Échelle de joueurs** : Fonctionnel et agréable dès **2 joueurs** (avec possibilité de faire du remplissage avec des bots en cas de nombre insuffisant de joueurs) et lisible jusqu'à **\~200 joueurs actifs simultanés**.
- **Latence & anti-spam** : Les chats live (notamment YouTube) imposent des quotas, du polling et une latence de plusieurs secondes ; la plateforme doit absorber les rafales de messages (rate-limiting par joueur, déduplication) sans bloquer le rendu.
- **Drop-in / Drop-out permanent** : Un joueur peut arriver ou partir au milieu d'une manche sans bloquer ni casser la partie.

---

## 5. Boucle de jeu & Cycle de vie d'une session

La plateforme orchestre une boucle infinie composée de phases fixes, indépendante des mini-jeux branchés :

```txt
[RESULTS + INTERMISSION 5-10s] ──► [PLAYING ~2 min] ──► [TIEBREAKER? ~15s]
         ▲                                                         │
         └─────────────────── Rotation jeu suivant ────────────────┘
```

1. **Intermission / Cooldown (5-10 s)**
   - Annonce du prochain mini-jeu (nom, mode solo/équipe, commandes clés).
   - Compte à rebours ultra dynamique de la mort qui tue qui hook les viewers entrants.
   - Les spectateurs peuvent taper `ready` (ou cliquer sur le bouton *Prêt* sur `/play`) : leur pseudo et leur PP apparaissent alors à l'écran et remplissent une **jauge de hype**.
   - Affichage des résultats du jeu précédent (le cas échéant) et du **top leaderboard** et du QR code vers `/play`.
   - Affichage de la liste des joueurs qui s’inscrivent pour le prochain jeu, dynamiquement, avec des animations de fou qui vont bien bien hook les gens et tt.
   - Si moins de joueurs que la cible définie à la fin du décompte, le jeu rajoute automatiquement des bots à la dernière seconde du timer avec une animation et lance le jeu quand même.
   - Pendant quelques secondes avant le début du jeu, alors que les équipes sont “figées” (hors personnes qui rejoignent pendant la partie), on assigne et on affiche les équipes.
2. **Manche de jeu (`PLAYING`, \~2 minutes)**
   - Le mini-jeu actif prend le contrôle du carré central (`GameStage`).
   - Les joueurs ayant déjà rejoint la partie avec `ready` (ou le bouton *Prêt*) sont inscrits dès le départ ; tout nouveau message (que ce soit `ready` ou une commande de jeu) valide en cours de manche inscrit automatiquement le joueur (drop-in).
   - Le HUD affiche le timer, le rappel des commandes, les scores/équipes.
   - Selon les jeux, les actions des joueurs peuvent d’afficher à côté de leur PP à l’écran.
3. **Tie-breaker (optionnel, \~15 s)**
   - Déclenché uniquement si le mini-jeu se termine sur une égalité et demande un départage.
   - Géré au niveau de la plateforme par un micro-défi universel rapide (ex. « Cri du chat » : l'équipe ou le joueur qui génère le plus de messages/votes sur 10 s, ou Pierre-Feuille-Ciseau majoritaire).
   - Très dynamique et pressant genre un heartbeat rouge sur l’écran.

---

## 6. Identité joueur, Équipes & Scoring global

### Identité (Zéro friction)

- **Plateformes externes (YouTube, TikTok)** : chaque joueur est identifié par son compte sur la plateforme qu’il utilise, qui crée en backend un compte interne au jeu, qu’il pourra récupérer en v2 en jouant sur `/play`. Son pseudo et sa PP sont récupérés depuis le flux de chat.
- **Site web (`/play`)** : aucune connexion requise (mais possible en v2 avec les comptes des plateformes). À la première visite, le joueur choisit un pseudo (ou en reçoit un généré) et un avatar (pareil possibilité de le générer avec un assemblage d’assets) ; un identifiant de session persistant (`localStorage`) lui permet de conserver son score d'une manche à l'autre sur son navigateur.
- **Représentation visuelle** : La PP du joueur (ou un avatar généré en fallback si indisponible) sert de pion / badge sur le stream. Elle peut être utilisée comme marqueur d’équipe en l’entourant d’une couleur, ou pour d’autres indications de gameplay comme un cooldown etc. Les PP seront animées comme des petits personnages qui sautillent etc sur le plateau de jeu.

### Attribution des équipes (Hybride adaptatif plateforme)

Pour les mini-jeux en équipe (ex. PvZ-like), la plateforme fournit un service d'équipes unifié, compréhensible sans notification privée :

- **Petit groupe (≤ 20 joueurs actifs)** : affectation équilibrée automatique (round-robin) avec affichage explicite des pseudos/PP dans chaque camp sur le HUD.
  - Sur le HUD : en dessous d’un certain seuil on peut afficher les pseudos en liste, puis on pourra afficher uniquement les PP en grille
- **Grand groupe (> 20 joueurs actifs)** : bascule automatique sur une **règle publique transparente** affichée en permanence dans le HUD — un **split alphabétique médian** (ex. pseudos `A–M` dans l'Équipe 1, `N–Z` dans l'Équipe 2, ou pivot calculé sur la médiane des pseudos présents en début de manche). Un spectateur qui rejoint en cours de route sait immédiatement dans quel camp il joue.
- **Override manuel (optionnel)** : si le mini-jeu l'autorise, un joueur peut changer ou choisir son équipe via commande (`team1` / `team2`), sous réserve d'équilibrage.

### Scoring global cross-jeux

*(Choix par défaut proposé — ajustable par configuration)*

Pour rendre comparables des mini-jeux très différents (équipe vs solo) dans un leaderboard unique :

- **Participation active** : `+10 pts` pour tout joueur ayant effectué au moins une action valide durant la manche.
- **Performance / Victoire** :
  - *Jeu en équipe* : `+50 pts` pour chaque membre actif de l'équipe gagnante (`+25 pts` en cas d'égalité non départagée).
  - *Jeu individuel* : podium bonifié (ex. 1er `+100 pts`, 2e `+70 pts`, 3e `+50 pts`, top 25 % `+30 pts`), ou score normalisé sur 100 fourni par le mini-jeu.
- Les points s'accumulent dans un **classement global (All-Time)** et un **classement de session / journalier**.
- 👍

---

### Labyrinthes en équipe

- **Chacun son pion**. Guider sa photo au drapeau. Les inscriptions se ferment à la première arrivée. Chaque adversaire devancé rapporte un point au camp du coureur. Fin de manche au dernier coureur restant.
- **Pion partagé**. Un pion par équipe, une voix par joueur et un déplacement majoritaire toutes les trois secondes. La première équipe sortie gagne. Les arrivées simultanées donnent un nul.
- Le serveur génère un plateau connecté à chaque manche. Le temps de jeu reste libre tant que les joueurs bougent. Après une période d’inactivité proportionnelle au parcours, le serveur conserve les scores acquis et passe aux résultats.

## 7. Pages du site compagnon

| Route | Public | Rôle & contenu principal |
| --- | --- | --- |
| **`/`** | Tous | Accueil BIMZ, accès au jeu et règles des quatre modes. |
| **`/stream`** | Capture serveur (Chromium headless) | Vue **1080×1920** plein écran, 100 % autonome, sans barre de navigation ni popups. Affiche le HUD haut avec les commandes du chat, le carré central `GameStage`, le HUD bas (équipes, domaine animé bimz.top et crédits du jeu, sans chat) et joue les effets sonores (Web Audio).<br>⇒ Pas censé être ouvert dans un navigateur |
| **`/play`** | Joueurs web / mobile | **Miroir interactif temps réel** du carré de jeu synchronisé en WebSocket (\< 100 ms, sans flux vidéo lourd car rendu client) : le joueur peut utiliser des contrôles dynamiques du jeu actif (qui émettent les mêmes commandes que le chat), ou agir directement sur le plateau. L’interface propose un bouton `Ready`, un indicateur d'équipe et le score perso. Les avatars animés et les effectifs par équipe apparaissent au-dessus des commandes sur ordinateur et en dessous sur mobile. Le classement s’ouvre dans un nouvel onglet depuis les résultats. Le chat en lecture seule affiche les discussions et les arrivées des joueurs par défaut. « Tout » inclut aussi les commandes publiques. Le quiz montre les votes en direct et révèle la solution au bilan. Les votes du potager apparaissent au bilan du tour. Les crédits du jeu figurent sous le plateau. |
| **`/leaderboard`** | Tous les spectateurs | Classement global et journalier (PP, pseudo, plateforme, points, victoires), recherche par pseudo, et historique des dernières jeux jouées. Les bots de simulation en sont toujours exclus. |
| **`/profile/:id`** | Tous les spectateurs | Fiche joueur : PP, plateforme, rang global, points totaux, taux de victoire, historique des manches récentes et badges débloqués. |
| **`/admin`** | Équipe / Opérateurs (protégé par token) | Panneau de pilotage : **connecter/changer à chaud** les lives externes (ID YouTube, handle TikTok) sans redémarrer le serveur, forcer le passage au jeu suivant / intermission, déclencher un tie-breaker, bannir/muter un joueur, régler le **minimum de participants** (8 par défaut, 0 pour désactiver) et tester la charge avec le simulateur de chat. Les bots automatiques cèdent leur place aux nouveaux joueurs tant que les inscriptions restent ouvertes. Les manches jouées avec eux sont non classées. |

### Aperçu du layout `/stream` (9:16 — 1080×1920)

```txt
┌─────────────────────────────────┐  0 px
│  Safe zone haute (notif/status) │
│  [Jeu actif]   [01:42]   [48👥] │  HUD Haut (~360 px)
│  Commandes du chat              │
├─────────────────────────────────┤  ~360 px
│                                 │
│                                 │
│       CARRÉ DE JEU (1:1)        │  GameStage (1080 × 1080 px)
│         1080 × 1080 px          │  (Rendu spécifique au GameModule)
│                                 │
│                                 │
├─────────────────────────────────┤  ~1440 px
│  Équipes puis invitation        │  HUD bas
│  ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─  │
│  bimz.top puis crédits          │  Zone sous les contrôles TikTok/YT
└─────────────────────────────────┘  1920 px
```

---

## 8. Catalogue de mini-jeux (V1 & Pistes V2)

- **V1 (cibles de la plateforme)** :
  1. **Plants vs Zombies-like** *(mode équipe vs équipe, cases numérotées)* — valide le `TeamManager`, l'agrégation de commandes et les PP sur le plateau.
  2. **Quiz de culture G** *(mode individuel, banque de questions)* — valide le mode solo, les réponses rapides et le classement par manche.
- **Pistes V2 (hors MVP)** :
  - Soumission communautaire de questions (`/submit`) avec pré-filtrage automatique léger.
  - Nouveaux mini-jeux : Clash Royale-like, Football, Mots croisés communautaires, Blind test.
  - Authentification OAuth optionnelle (lier son compte YouTube au site).
  - Vote du chat pendant l'intermission pour choisir le prochain mini-jeu.

---

## 9. Critères de succès

1. **Autonomie 24/7** : Le pipeline Docker diffuse `/stream` en 1080×1920 vers au moins une destination RTMP et enchaîne les cycles *Intermission → Jeu → Résultats* sans intervention humaine pendant plusieurs heures.
2. **Multi-source réel** : Des joueurs sur au moins une plateforme externe (ex. YouTube Live / TikTok) et des joueurs sur `/play` jouent ensemble dans la même manche et apparaissent sur le même `/leaderboard`.
3. **Tenue en charge** : Le simulateur de `/admin` peut injecter 200 joueurs simulés sans faire chuter la fluidité de `/stream` ni bloquer l'API.
4. **Extensibilité prouvée** : Les 2 mini-jeux V1 (un jeu en équipe, un jeu solo) tournent sur le même contrat `GameModule` sans code spécifique en dur dans l'orchestrateur.
