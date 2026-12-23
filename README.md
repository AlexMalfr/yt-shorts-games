[![BIMZ, mini-jeux en direct](docs/images/bimz.webp)](https://bimz.top)

# BIMZ — Mini-jeux en direct

**[Accueil](https://bimz.top) | [Jouer sans inscription](https://bimz.top/play) | [Classement](https://bimz.top/leaderboard) | [YouTube](https://www.youtube.com/@bimzdottop) | [TikTok](https://www.tiktok.com/@bimz.top)**

**Projet APP5 Info** — Lucas Monnier, Alexandre Malfreyt et Julien Rosse

Une plateforme de mini-jeux interactifs pour les directs verticaux. Les spectateurs jouent depuis le chat du live ou le site compagnon. Le projet vise une diffusion autonome 24 h/24, avec une rotation de jeux courts et un classement commun.

## Aperçu

| Le direct | Sur mobile | Fin de manche |
| :---: | :---: | :---: |
| [![Écran du direct invitant les joueurs à écrire ready avant le Laby partagé](docs/images/direct.webp)](docs/images/direct.webp) | [![Laby partagé sur mobile avec les pions des équipes et les flèches de vote](docs/images/labyrinthe.webp)](docs/images/labyrinthe.webp) | [![Victoire des Éclairs et podium du Laby individuel](docs/images/podium.webp)](docs/images/podium.webp) |

Dans **Laby partagé**, chaque équipe pilote un seul pion. Toutes les trois secondes, le pion avance dans la direction qui a reçu le plus de votes. La première équipe à atteindre le drapeau gagne.

<details>
<summary>Voir les six captures du site sur ordinateur</summary>

| Accueil | Console opérateur |
| :---: | :---: |
| [![Page d’accueil et sélection de jeux](docs/images/accueil.webp)](docs/images/accueil.webp) | [![Commandes de la manche, rotation et réglage des bots](docs/images/gestion.webp)](docs/images/gestion.webp) |
| **Quiz Flash** | **Potager vs Horde** |
| [![Votes en direct, boutons de réponse et chat](docs/images/quiz-web.webp)](docs/images/quiz-web.webp) | [![Vote sur la première ligne du potager](docs/images/potager.webp)](docs/images/potager.webp) |
| **Classement** | **Profil** |
| [![Classement des joueurs et dernières manches](docs/images/classement.webp)](docs/images/classement.webp) | [![Statistiques, badges et historique de Mila](docs/images/profil.webp)](docs/images/profil.webp) |

Les captures proviennent de parties locales avec des profils de démonstration. Cliquer sur une image pour l’agrandir.

</details>

## Expérience visée

- Entre 2 et environ 200 joueurs partagent le même plateau. Ils peuvent rejoindre une manche en cours depuis YouTube Live, TikTok selon les accès disponibles ou `/play` sans compte.
- La rotation propose **Potager vs Horde**, **Quiz Flash** et deux variantes du **Labyrinthe**. L’intermission présente les résultats et le jeu suivant. Les bots complètent le groupe selon la configuration de l’opérateur.
- Le site compagnon propose une vue de jeu interactive, des classements et des profils. `/admin` sert au pilotage des jeux et de la diffusion.

[Spécification produit](PRODUCT.md) — [Page du projet dans Notion](https://app.notion.com/p/3f2f74572f8780438087d808132d08f3)

## Structure

| Dossier | Rôle |
| --- | --- |
| [`frontend/`](frontend/) | Interface React avec la vue de capture `/stream`, la page `/play` et le panneau `/admin`. |
| [`backend/`](backend/) | API FastAPI, état de jeu, WebSockets et persistance SQLite. |
| [`streamer/`](streamer/) | Service indépendant qui capture `/stream` et transmet le flux aux destinations RTMP(S) configurées. |
| [`POCs/`](POCs/) | Expérimentations autonomes et notes de validation. |

## Tester le chat sans diffusion

En développement avec Vite, ouvrir [le stream avec chat](http://localhost:5173/stream?chat). Entrée envoie le message à la partie locale via `/ws/play`. Tester `ready`, puis les touches affichées au-dessus du jeu. Chaque nouvel onglet ouvert séparément dispose de son propre profil de test. Les réponses au quiz apparaissent immédiatement dans le chat. Les votes du potager y apparaissent au bilan. Aucun message n’est envoyé à YouTube. Le paramètre est ignoré dans le build de production.

## Jouer à deux équipes

Ouvrir `/play` dans deux navigateurs avec des sessions distinctes et `/stream` pour voir le rendu vertical. Sur le Web, cliquer sur « Je suis prêt » ou jouer directement sur le plateau. Toucher une ligne dans Potager vs Horde, une réponse ou sa touche colorée dans Quiz Flash. Sur le stream, envoyer `ready` puis le numéro de ligne ou la lettre de la réponse dans le chat. Une voix par joueur et par tour. Le chat Web est en lecture seule. « Discussions » affiche les messages et les arrivées des joueurs. « Tout » ajoute les commandes de jeu publiques. Les avatars sont regroupés par équipe, avec un badge robot pour les bots et un contour jaune pour ton pion. Dans Quiz Flash, les pions et le nombre de votes apparaissent en direct sous chaque réponse. La solution, les gains et les votes du potager restent masqués jusqu’au bilan. Seul `ready` sert à rejoindre la partie. Les commandes s’écrivent sans préfixe. Les messages du chat d’origine restent visibles sur leur plateforme.

Sur `/play`, touche ton portrait pour choisir une des huit mascottes. **Mélanger** génère de nouvelles variantes. Le portrait enregistré te suit sur le plateau et, après la manche, sur ton profil et au classement. Les joueurs du live conservent leur photo si elle est disponible. Les bots ont des portraits de robots.

- **Potager vs Horde** (`garden`) — Voter de `1` à `4` pendant 11 s. Chaque équipe joue sa ligne la plus votée. Un tirage tranche les ex æquo et choisit pour un camp sans vote. Le Potager ajoute une fleur à deux tirs. La Horde envoie deux monstres. Chaque fleur tire une fois par vague, d’abord sur les plus proches. Les fleurs initiales ont un seul tir. Survivre à deux salves donne une intrusion. La Horde gagne à cinq intrusions, sinon le Potager gagne après huit vagues et la dernière salve. Le score personnel compte les votes qui ont emporté la décision.
- **Quiz Flash** (`quiz`) — Six questions de 15 s suivies chacune de 5 s de correction. Répondre par `A`, `B`, `C` ou `D` (ou de `1` à `4`). Le score de chaque équipe augmente du pourcentage arrondi de bonnes réponses parmi ses votants. Le score personnel compte les bonnes réponses.
- **Laby individuel** (`maze`) — Rejoindre avant la première arrivée. Guider sa photo jusqu’au drapeau. Chaque adversaire encore en piste à l’arrivée rapporte un point à son équipe. La manche se termine dès qu’il ne reste qu’un coureur.
- **Laby partagé** (`maze_shared`) — Piloter un pion par équipe. Toutes les 3 secondes, la direction la plus votée est appliquée. En cas d’égalité entre directions, un tirage les départage. Sans vote, le pion reste sur place. La première équipe au drapeau gagne. Deux arrivées au même tour donnent une égalité.

Dans les deux labyrinthes, utiliser les flèches du clavier, la croix directionnelle ou une case voisine. Dans le chat, envoyer `H`, `G`, `B` ou `D` pour haut, gauche, bas ou droite. Le chronomètre mesure le temps écoulé. La rotation reprend après une période d’inactivité au moins égale à trois secondes par pas du chemin le plus court, avec un minimum de 60 s en individuel et de 90 s en partagé. Les 15 dernières secondes sont signalées. Un déplacement valide ou un vote valide relance le délai.

Le classement global utilise le barème commun de la plateforme. Dans `/admin`, le panneau **Bots automatiques** règle le minimum de participants (`TARGET_PLAYER_COUNT=8` au démarrage, 0 pour désactiver). Quatre secondes avant le départ, les bots occupent les places libres. Avec trois joueurs inscrits, cinq bots complètent le groupe. Chaque nouvel arrivant remplace un bot, y compris en cours de jeu. Le nombre de joueurs humains peut dépasser le minimum.

La présence est déterminée par les inscriptions et les commandes valides de la manche. Les spectateurs ne comptent pas. Les participants conservent leur place en cas de reconnexion. La course individuelle verrouille les inscriptions à la première arrivée. Le nombre de participants repart de zéro à chaque intermission.

Une manche jouée avec des bots automatiques reste non classée, même après leur remplacement. Le simulateur de chat avancé reste disponible pour les tests. Ses participants occupent aussi des places.

### Fin de manche et annonces

Une égalité déclenche une seule **revanche** sur le même jeu, après un compte à rebours de 5 s par défaut (`TIEBREAKER_DURATION_SEC`). Les équipes sont conservées et les scores de manche repartent de zéro. Seul le résultat final est enregistré. Une deuxième égalité, une partie en solo, une course terminée pour inactivité ou une manche sans action humaine ne déclenchent pas de revanche automatique.

Dans `/admin`, **Revanche** relance aussi le jeu à la demande. **Terminer la manche** enregistre les scores déjà acquis et revient directement à l’attente, même pendant le compte à rebours. Les votes encore ouverts ne sont pas comptés. Dans le potager, la Horde doit avoir atteint cinq intrusions pour gagner.

**Annonce sur le stream et /play** accepte 200 caractères sur six lignes maximum. Le message des organisateurs apparaît au-dessus du plateau sur `/play` et remplace temporairement l’invitation en bas de `/stream`. Le QR code renvoie vers [bimz.top](https://bimz.top). Son dégradé animé conserve un contraste supérieur à 7:1 sur fond bleu nuit avant compression. Le formulaire **Chat des plateformes uniquement** est indépendant.

### Modération

Dans `/admin`, chercher un joueur par pseudo ou identifiant, puis vérifier sa plateforme et sa photo. Le menu **Par identifiant plateforme** permet aussi de bloquer directement un identifiant.

- **Mute** suspend les commandes et les messages reçus par BIMZ pendant 1, 5, 15 ou 30 minutes, 1 h ou 24 h. Le joueur reste classé. **Lever le mute** le réactive immédiatement.
- **Bannir** bloque les mêmes actions et retire le joueur des trois classements. **Débannir** le réintègre avec ses points. Un ban remplace un éventuel mute.
- **Réinitialiser les points** remet définitivement les trois totaux à zéro après confirmation. Les manches passées, leurs gains historiques et les victoires restent consultables. Seuls les nouveaux gains comptent ensuite.

Les sanctions persistent au redémarrage. Elles s’appliquent dans BIMZ, sans modérer le chat natif des plateformes. Sur le Web, elles ciblent l’identité locale du navigateur. Une nouvelle session avec un nouvel identifiant est un autre joueur.

### Crédits du quiz

[Questions](backend/app/games/questions.json) de Philippe Bresoux, [OpenQuizzDB](https://www.openquizzdb.org/), extraites du [miroir Zeuh](https://github.com/Zeuh/OpenQuizzDB/tree/a16819964d171e40e6652368fc562f3bd27d0c5b/data). Le champ `source` indique le numéro du fichier puis l’identifiant de la question. Sélection débutant, conversion du format, corrections typographiques et mélange des choix. La banque adaptée est redistribuée sous [CC BY-SA 4.0](backend/app/games/LICENSE-OpenQuizzDB.txt).

## Démarrage local

Prérequis de développement : Python 3.12 et Node.js 22.12 ou plus récent dans la branche 22.

Dans un premier terminal, depuis la racine du dépôt :

```bash
cd backend
python -m venv .venv
# Linux/macOS : source .venv/bin/activate
# PowerShell : .\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt -r requirements-dev.txt
python -m uvicorn app.main:app --reload
```

Dans un deuxième terminal, depuis la racine :

```bash
cd frontend
npm ci
npm run dev
```

- [Accueil et démo](http://localhost:5173/)
- [Vue de diffusion](http://localhost:5173/stream)
- [Vue joueur](http://localhost:5173/play)
- [Administration](http://localhost:5173/admin)
- [Documentation interactive de l’API](http://localhost:8000/docs)

Les [instructions du service de diffusion](streamer/README.md) expliquent comment activer l’administration et lancer Chromium et FFmpeg.

## Déploiement production (Docker Compose)

Le [`docker-compose.yml`](docker-compose.yml) lance les trois services (`backend`, `frontend`, `streamer`) et expose un unique port HTTP (par défaut `127.0.0.1:8080`) destiné à être placé derrière un reverse proxy qui gère le TLS (HTTPS/WSS).

### Prérequis

- Docker et Docker Compose v2.
- Un nom de domaine pointant vers le serveur.
- Un reverse proxy HTTPS/WSS redirigeant vers le port HTTP exposé (`BIND_ADDR:HTTP_PORT`, ou le port `8080` du service `frontend` sur le réseau Docker partagé).

### Installation et démarrage

1. Copier [`.env.example`](.env.example) vers `.env` et restreindre ses permissions (`chmod 600 .env`).
2. Renseigner `PUBLIC_BASE_URL` et `CORS_ORIGINS` (tableau JSON) avec l’URL publique HTTPS, puis `BIND_ADDR` / `HTTP_PORT` si besoin.
3. Générer et renseigner les trois secrets obligatoires (distincts) :

```bash
python3 -c "from secrets import token_urlsafe; print(token_urlsafe(32))"
python3 -c "import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"
```

   - `ADMIN_TOKEN` et `STREAMER_TOKEN` avec la première commande.
   - `STREAM_CREDENTIAL_KEY` avec la seconde.
   - `YOUTUBE_API_KEY` (optionnelle pour le jeu, requise pour activer le chat YouTube Live depuis `/admin`).

4. Construire et démarrer la stack :

```bash
docker compose up -d --build
```

- `backend` applique les migrations Alembic (`alembic upgrade head`) au démarrage et stocke la base SQLite WAL dans le volume `backend_data`. Il reste sur le réseau privé Docker.
- `frontend` sert le build statique React en HTTP pur sur `:8080`, proxifie `/api/*` et `/ws/*` vers `backend:8000` et bloque tout accès public à `/internal*` (`403`).
- `streamer` capture `http://frontend:8080/stream` et lit `/internal/streamer/*` sur `http://backend:8000` en interne. Ajuster `STREAM_FPS`, `STREAM_BITRATE` et `STREAM_PRESET` selon la capacité de l’hôte. Si le runtime conteneur bloque le sandbox Chromium, passer `STREAM_CHROMIUM_SANDBOX=false`.

### Vérification

1. Vérifier l’état des conteneurs : `docker compose ps` (`backend` et `frontend` doivent être `healthy`).
2. Tester les routes publiques :
   - `GET /` et `GET /stream` → `200`
   - `GET /api/health` → `200` (`"status":"ok","db_ok":true`)
   - `GET /internal/streamer/destinations` → `403`
3. Ouvrir `/admin` avec `ADMIN_TOKEN` pour configurer les destinations RTMP(S) et activer les adaptateurs de chat.

### Mise à jour et sauvegardes

```bash
git pull
docker compose up -d --build
```

- Si `frontend` a été recréé, redémarrer `streamer` (`docker compose restart streamer`) pour que Chromium charge le nouveau bundle `/stream`.
- Après un redémarrage de `backend`, les adaptateurs de chat repartent à l’état `stopped` et doivent être réactivés dans `/admin`. Une fois [le direct public](https://www.youtube.com/@bimzdottop/live) lancé, saisir uniquement `@bimzdottop` dans **Handle** et cliquer sur **Connecter YouTube**. Pour cibler un direct précis, utiliser son **Video ID** ou son **Live Chat ID**. Le serveur privilégie le chat, puis la vidéo, puis la chaîne.
- Conserver `STREAM_CREDENTIAL_KEY` avec les sauvegardes du volume `backend_data` pour pouvoir déchiffrer les clés RTMP.

## Documentation et tests

- [PRODUCT.md](PRODUCT.md) détaille les objectifs et les parcours.
- [DESIGN.md](DESIGN.md) décrit l’architecture et les contrats prévus.
- [openapi.json](openapi.json) décrit les routes HTTP implémentées. FastAPI expose également le schéma à [`/openapi.json`](http://localhost:8000/openapi.json).
- Depuis `backend/`, lancer `python -m pytest`. Depuis `frontend/`, lancer `npm run typecheck`, `npm run lint` et `npm run build`. Depuis `streamer/`, lancer `npm run typecheck`, `npm run lint` et `npm run build`.
