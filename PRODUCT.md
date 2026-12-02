# [PRODUCT.md](http://product.md/) — Plateforme de Mini-Jeux Interactifs en Live Vertical

<quote>
<b>Projet APP5 Info</b> — Équipe : Lucas Monnier (<code>@LuKun14</code>), Alexandre Malfreyt (<code>@AlexMalfr</code>), Julien Rosse (<code>@JulienROSSE</code>).

<b>Portée de ce document</b> : Définition produit de la <b>plateforme de stream interactif automatisé</b> (boucle live, ingestion multi-chat, gestion des joueurs/équipes/scores, site compagnon et diffusion 24/7). Le game design détaillé de chaque mini-jeu (règles internes du Plants vs Zombies-like et du Quiz) est volontairement hors scope et sera spécifié dans des documents dédiés par module.
</quote>

---

## 1. Vision & Pourquoi

L'objectif est de créer un <b>live stream interactif entièrement automatisé</b>, pensé nativement pour les plateformes de contenu vertical (<b>YouTube Shorts, TikTok, X, Instagram</b>), où les spectateurs jouent ensemble en temps réel directement via le chat du live ou depuis le site web compagnon.

### Ce qui rend le projet spécial

- <b>Zéro animateur humain requis</b> : le stream tourne en continu (24/7), enchaîne les mini-jeux, anime les transitions, calcule les scores et gère les égalités de manière autonome.
- <b>Immédiateté format « Shorts »</b> : un spectateur qui tombe sur le live en scrollant comprend en 3 secondes ce qui se passe, comment participer et peut rejoindre la partie en cours en utilisant leur compte de la plateforme ou sans compte dans le cas du web.

<synced-block url="https://app.notion.com/p/429f74572f8780c2aef8e1be7dd09225#429f74572f8780349769c5284744aba4">
- <b>Multi-plateforme + Web synchronisé</b> : tous les spectateurs (YouTube, TikTok et visiteurs du site <code>/play</code>) jouent ensemble sur le même plateau, avec leur photo de profil (PP) représentée à l'écran entourées de la couleur de leur équipe le cas échéant.
</synced-block>

### Inspirations assumées

<table header-row="true">
<colgroup>
<col />
<col width="503" />
</colgroup>
<tr>
<td>
Inspiration
</td>
<td>
Ce que l'on retient
</td>
</tr>
<tr>
<td>
<b>Twitch Plays Pokémon</b>
</td>
<td>
Live autonome contrôlé par des commandes simples dans le chat.
</td>
</tr>
<tr>
<td>
<b>WarioWare</b>
</td>
<td>
Mini-jeux ultra-rythmés (\~2 minutes max), règles lisibles instantanément.
</td>
</tr>
<tr>
<td>
<b>Everybody 1-2-Switch</b>
</td>
<td>
Mini-jeux en équipe contre équipe à taille arbitraire (jusqu'à 100+ joueurs) et interaction téléphone.
</td>
</tr>
<tr>
<td>
<b>Quipslop</b>
</td>
<td>
Stream automatisé en continu couplé à un site compagnon qui persiste le classement.
</td>
</tr>
<tr>
<td>
<b>Marbles on Stream</b>
</td>
<td>
Représentation visuelle des spectateurs (pseudo / PP) comme pions directement à l'écran.
</td>
</tr>
<tr>
<td>
<b>Choice Chamber / Mods PointCrow</b>
</td>
<td>
Effets collectifs déclenchés par le chat (votes, hype, réactions).
</td>
</tr>
</table>

---

## 2. Utilisateurs cibles

1. <b>Le Viewer de flux vertical (YouTube Shorts / TikTok)</b>
   - Découvre le live en scrollant sur mobile.
   - A une attention courte, peut subir quelques secondes de latence vidéo, et veut pouvoir rentrer dans le jeu directement (sans inscription).
   - Interagit via des messages courts dans le chat (commandes simples), peut cliquer sur URL dans le chat pour jouer sans latence sur <code>/play</code>.
2. <b>Le Joueur Web (</b><b><code>/play</code></b><b>)</b>
   - Arrive via le lien (probablement en connaissance de l’existance du live).
   - Veut voir le plateau en temps réel (rendu sur son client, \< 100 ms de latence), cliquer/envoyer des commandes rapidement via des boutons au lieu de commandes, et consulter son classement journalier ou hebdomadaire.
3. <b>L'Opérateur / Équipe (nous)</b>
   - Pilote la plateforme via <code>/admin</code> : changer de jeu, ajuster le liste des jeux en shuffle, ajuster la liste des prochains jeux à suivre, envoyer des messages sur le flux vidéo ou dans le chat des plateformes, ajuster les paramètres, modérer un joueur ou régler la présence / quantité de bots si manque de joueurs (target player count), gérer les flux des différentes plateformes, et assurer les démonstrations en direct.

---

## 3. Objectifs, Non-objectifs & Anti-objectifs

### Objectifs (MVP)

- Diffuser automatiquement en continu un flux <b>vertical 9:16 (1080×1920)</b> depuis un <b>VPS dédié 24/7</b> (avec nom de domaine HTTPS/WSS) sans intervention humaine.
- Faire jouer simultanément <b>de 2 à \~200 joueurs</b> provenant des chats live (<b>YouTube Live </b>en priorité MVP, <b>TikTok</b> en best-effort, configurables à chaud depuis <code>/admin</code>) <b>et</b> du site web <code>/play</code>.
- Enchaîner automatiquement une rotation de mini-jeux modulaires (V1 : <b>Plants vs Zombies-like</b> en équipe et <b>Quiz de culture G</b> en individuel).
- Offrir un site compagnon complet : <code>/stream</code>, <code>/play</code> (interactif), <code>/leaderboard</code>, <code>/profile/:id</code> et <code>/admin</code>.
- Persister un <b>scoring global cross-jeux</b> all time et un historique consultable sur le site, en plus du leaderboard daily et weekly.

### Non-objectifs (hors MVP)

- Authentification OAuth / création de comptes obligatoires et fusion inter-plateformes d'un même humain.
- Monétisation (dons, cadeaux TikTok/SuperChat déclenchant des bonus) — piste V2.

### Anti-objectifs (ce qui ferait échouer le produit même s'il fonctionne techniquement)

- <b>Écran illisible à 200 joueurs</b> : trop de pseudos/avatars superposés ou texte masqué par les boutons natifs de TikTok/YouTube Shorts.
- <b>Expérience punitive face à la latence</b> : mécaniques ou UX qui rendent la participation depuis YouTube/TikTok impossible à cause du délai de 5–10 s.
- <b>Friction d'entrée</b> : obliger à créer un compte ou lire un règlement avant de jouer.

<p />

---

## 4. Contraintes produit

- <b>Format d'écran</b> : Le plateau de jeu occupe un <b>carré central (1:1)</b>
  - <b>9:16 vertical natif (1080×1920)</b> pour <code>/stream</code>, encadré par un HUD supérieur et un HUD inférieur respectant les <b>zones de sécurité (safe zones)</b> des interfaces mobiles (marges en bas pour le chat/description et à droite pour les icônes like/partage de TikTok et YT Shorts).
  - <b>16:9 ou équivalent</b> pour <code>/play</code>, encadré par un HUD et des contrôles à droite, adaptatifs en fonction des jeux.
- <b>Échelle de joueurs</b> : Fonctionnel et agréable dès <b>2 joueurs </b>(avec possibilité de faire du remplissage avec des bots en cas de nombre insuffisant de joueurs) et lisible jusqu'à <b>\~200 joueurs actifs simultanés</b>.
- <b>Latence & anti-spam</b> : Les chats live (notamment YouTube) imposent des quotas, du polling et une latence de plusieurs secondes ; la plateforme doit absorber les rafales de messages (rate-limiting par joueur, déduplication) sans bloquer le rendu.
- <b>Drop-in / Drop-out permanent</b> : Un joueur peut arriver ou partir au milieu d'une manche sans bloquer ni casser la partie.

<p />

---

## 5. Boucle de jeu & Cycle de vie d'une session

La plateforme orchestre une boucle infinie composée de phases fixes, indépendante des mini-jeux branchés :

```txt
[RESULTS + INTERMISSION 5-10s] ──► [PLAYING ~2 min] ──► [TIEBREAKER? ~15s]
         ▲                                                         │
         └─────────────────── Rotation jeu suivant ────────────────┘
```

1. <b>Intermission / Cooldown (5-10 s)</b>
   - Annonce du prochain mini-jeu (nom, mode solo/équipe, commandes clés).
   - Compte à rebours ultra dynamique de la mort qui tue qui hook les viewers entrants.
   - Les spectateurs peuvent taper <code>!ready</code> (ou cliquer sur le bouton <i>Prêt</i> sur <code>/play</code>) : leur pseudo et leur PP apparaissent alors à l'écran et remplissent une <b>jauge de hype</b>.
   - Affichage des résultats du jeu précédent (le cas échéant) et du <b>top leaderboard</b> et du QR code vers <code>/play</code>.
   - Affichage de la liste des joueurs qui s’inscrivent pour le prochain jeu, dynamiquement, avec des animations de fou qui vont bien bien hook les gens et tt.
   - Si moins de joueurs que la cible définie à la fin du décompte, le jeu rajoute automatiquement des bots à la dernière seconde du timer avec une animation et lance le jeu quand même.
   - Pendant quelques secondes avant le début du jeu, alors que les équipes sont “figées” (hors personnes qui rejoignent pendant la partie), on assigne et on affiche les équipes.
2. <b>Manche de jeu (</b><b><code>PLAYING</code></b><b>, \~2 minutes)</b>
   - Le mini-jeu actif prend le contrôle du carré central (<code>GameStage</code>).
   - Les joueurs ayant déjà rejoint la partie avec <code>!ready</code> (ou le bouton <i>Prêt</i>) sont inscrits dès le départ ; tout nouveau message (que ce soit <code>!ready</code> ou une commande de jeu) valide en cours de manche inscrit automatiquement le joueur (drop-in).
   - Le HUD affiche le timer, le rappel des commandes, les scores/équipes.
   - Selon les jeux, les actions des joueurs peuvent d’afficher à côté de leur PP à l’écran.
3. <b>Tie-breaker (optionnel, \~15 s)</b>
   - Déclenché uniquement si le mini-jeu se termine sur une égalité et demande un départage.
   - Géré au niveau de la plateforme par un micro-défi universel rapide (ex. « Cri du chat » : l'équipe ou le joueur qui génère le plus de messages/votes sur 10 s, ou Pierre-Feuille-Ciseau majoritaire).
   - Très dynamique et pressant genre un heartbeat rouge sur l’écran.

<p />

---

## 6. Identité joueur, Équipes & Scoring global

### Identité (Zéro friction)

- <b>Plateformes externes (YouTube, TikTok)</b> : chaque joueur est identifié par son compte sur la plateforme qu’il utilise, qui crée en backend un compte interne au jeu, qu’il pourra récupérer en v2 en jouant sur <code>/play</code>. Son pseudo et sa PP sont récupérés depuis le flux de chat.
- <b>Site web (</b><b><code>/play</code></b><b>)</b> : aucune connexion requise (mais possible en v2 avec les comptes des plateformes). À la première visite, le joueur choisit un pseudo (ou en reçoit un généré) et un avatar (pareil possibilité de le générer avec un assemblage d’assets) ; un identifiant de session persistant (<code>localStorage</code>) lui permet de conserver son score d'une manche à l'autre sur son navigateur.
- <b>Représentation visuelle</b> : La PP du joueur (ou un avatar généré en fallback si indisponible) sert de pion / badge sur le stream. Elle peut être utilisée comme marqueur d’équipe en l’entourant d’une couleur, ou pour d’autres indications de gameplay comme un cooldown etc. Les PP seront animées comme des petits personnages qui sautillent etc sur le plateau de jeu.

### Attribution des équipes (Hybride adaptatif plateforme)

Pour les mini-jeux en équipe (ex. PvZ-like), la plateforme fournit un service d'équipes unifié, compréhensible sans notification privée :

- <b>Petit groupe (≤ 20 joueurs actifs)</b> : affectation équilibrée automatique (round-robin) avec affichage explicite des pseudos/PP dans chaque camp sur le HUD.
  <ul>
  <li>
  Sur le HUD : en dessous d’un certain seuil on peut afficher les pseudos en liste, puis on pourra afficher uniquement les PP en grille 
  </li>
  </ul>
- <b>Grand groupe (> 20 joueurs actifs)</b> : bascule automatique sur une <b>règle publique transparente</b> affichée en permanence dans le HUD — un <b>split alphabétique médian</b> (ex. pseudos <code>A–M</code> dans l'Équipe 1, <code>N–Z</code> dans l'Équipe 2, ou pivot calculé sur la médiane des pseudos présents en début de manche). Un spectateur qui rejoint en cours de route sait immédiatement dans quel camp il joue.
- <b>Override manuel (optionnel)</b> : si le mini-jeu l'autorise, un joueur peut changer ou choisir son équipe via commande (<code>!team1</code> / <code>!team2</code>), sous réserve d'équilibrage.

### Scoring global cross-jeux

<i>(Choix par défaut proposé — ajustable par configuration)</i>

Pour rendre comparables des mini-jeux très différents (équipe vs solo) dans un leaderboard unique :

- <b>Participation active</b> : <code>+10 pts</code> pour tout joueur ayant effectué au moins une action valide durant la manche.
- <b>Performance / Victoire</b> :
  - <i>Jeu en équipe</i> : <code>+50 pts</code> pour chaque membre actif de l'équipe gagnante (<code>+25 pts</code> en cas d'égalité non départagée).
  - <i>Jeu individuel</i> : podium bonifié (ex. 1er <code>+100 pts</code>, 2e <code>+70 pts</code>, 3e <code>+50 pts</code>, top 25 % <code>+30 pts</code>), ou score normalisé sur 100 fourni par le mini-jeu.
- Les points s'accumulent dans un <b>classement global (All-Time)</b> et un <b>classement de session / journalier</b>.
- 👍

<p />

---

## 7. Pages du site compagnon

| Route | Public | Rôle & contenu principal |
| --- | --- | --- |
| <b><code>/stream</code></b> | Capture serveur (Chromium headless) | Vue <b>1080×1920</b> plein écran, 100 % autonome, sans barre de navigation ni popups. Affiche le HUD haut, le carré central <code>GameStage</code>, le HUD bas (commandes, QR code <code>/play</code>) et joue les effets sonores (Web Audio).<br />⇒ Pas censé être ouvert dans un navigateur |
| <b><code>/play</code></b> | Joueurs web / mobile | <b>Miroir interactif temps réel</b> du carré de jeu synchronisé en WebSocket (\< 100 ms, sans flux vidéo lourd car rendu client) : le joueur peut utiliser des contrôles dynamiques du jeu actif (qui émettent les mêmes commandes que le chat), et éventuellement dans certains cas cliquer directement sur le plateau, + champ chat libre, bouton <code>Ready</code>, indicateur d'équipe et score perso. |
| <b><code>/leaderboard</code></b> | Tous les spectateurs | Classement global et journalier (PP, pseudo, plateforme, points, victoires), recherche par pseudo, et historique des dernières jeux jouées. Les bots de simulation en sont toujours exclus. |
| <b><code>/profile/:id</code></b> | Tous les spectateurs | Fiche joueur : PP, plateforme, rang global, points totaux, taux de victoire, historique des manches récentes et badges débloqués. |
| <b><code>/admin</code></b> | Équipe / Opérateurs (protégé par token) | Panneau de pilotage : <b>connecter/changer à chaud</b> les lives externes (ID YouTube, handle TikTok) sans redémarrer le serveur, forcer le passage au jeu suivant / intermission, déclencher un tie-breaker, bannir/muter un joueur, et <b>simulateur de bots/messages</b> (0 à 200 bots en mode non-classé pour tests et démos). |

### Aperçu du layout <code>/stream</code> (9:16 — 1080×1920)

```txt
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

- <b>V1 (cibles de la plateforme)</b> :
  1. <b>Plants vs Zombies-like</b> <i>(mode équipe vs équipe, cases numérotées)</i> — valide le <code>TeamManager</code>, l'agrégation de commandes et les PP sur le plateau.
  2. <b>Quiz de culture G</b> <i>(mode individuel, banque de questions)</i> — valide le mode solo, les réponses rapides et le classement par manche.
- <b>Pistes V2 (hors MVP)</b> :
  - Soumission communautaire de questions (<code>/submit</code>) avec pré-filtrage automatique léger.
  - Nouveaux mini-jeux : Clash Royale-like, Football, Labyrinthe individuel (PP sur la carte), Mots croisés communautaires, Blind test.
  - Authentification OAuth optionnelle (lier son compte YouTube au site).
  - Vote du chat pendant l'intermission pour choisir le prochain mini-jeu.

---

## 9. Critères de succès

1. <b>Autonomie 24/7</b> : Le pipeline Docker diffuse <code>/stream</code> en 1080×1920 vers au moins une destination RTMP et enchaîne les cycles <i>Intermission → Jeu → Résultats</i> sans intervention humaine pendant plusieurs heures.
2. <b>Multi-source réel</b> : Des joueurs sur au moins une plateforme externe (ex. YouTube Live / TikTok) et des joueurs sur <code>/play</code> jouent ensemble dans la même manche et apparaissent sur le même <code>/leaderboard</code>.
3. <b>Tenue en charge</b> : Le simulateur de <code>/admin</code> peut injecter 200 joueurs simulés sans faire chuter la fluidité de <code>/stream</code> ni bloquer l'API.
4. <b>Extensibilité prouvée</b> : Les 2 mini-jeux V1 (un jeu en équipe, un jeu solo) tournent sur le même contrat <code>GameModule</code> sans code spécifique en dur dans l'orchestrateur.