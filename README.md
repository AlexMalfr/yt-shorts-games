# Potager vs Horde

Jeu web jouable **en continu depuis le chat des lives** (YouTube, TikTok, Twitch…).
L'écran du jeu (1080×1920, vertical) est streamé ; les viewers tapent des commandes
dans le chat pour poser des plantes ou envoyer des zombies.

- `backend/` : FastAPI. Il porte la simulation (20 ticks/s), le bot, l'API et le WebSocket, avec une base SQLite.
- `frontend/` : React + Vite. Il fait le rendu canvas de l'écran de stream et fournit un simulateur de chat pour le dev.

## Lancer

```bash
# backend
cd backend
python -m venv .venv
.venv\Scripts\activate            # Linux/macOS : source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
uvicorn app.main:app --reload     # http://localhost:8000/docs

# frontend (autre terminal)
cd frontend
npm install
npm run dev                       # http://localhost:5173
```

- `http://localhost:5173` affiche l'écran de jeu et le simulateur de chat (pseudo, plateforme, viewers simulés).
- `http://localhost:5173/?clean` affiche l'écran seul, pour une source navigateur OBS en 1080×1920.
- `?server=host:port` pointe le front vers un autre backend.

Tests : `cd backend && pytest`

## Règles

- Le plateau est fait de **lignes horizontales empilées sur la hauteur**, avec 9 cases par ligne.
- Les zombies arrivent par la rue, à droite, et marchent vers le potager, à gauche.
- Il y a 6 lignes au minimum, **+2 par joueur actif** (une commande dans les 2 dernières minutes), jusqu'à 50 au maximum.
- Les lignes s'ajoutent tout de suite et se retirent une par une, toutes les 20 s.

| Commande chat         | Effet                                   |
|-----------------------|-----------------------------------------|
| `cactus 5 2`          | pose un cactus ligne 5, case 2          |
| `brute 8`             | envoie une brute au début de la ligne 8 |

Les majuscules, les accents et un `!` devant sont ignorés. Un message qui ne ressemble
pas à une commande est traité comme du chat normal et ignoré.

| Plantes (sève) | Coût | Rôle | Zombies (chair) | Coût | Rôle |
|---|---|---|---|---|---|
| `cactus` | 50 | tire des épines | `zombie` | 30 | le classique |
| `menthe` | 75 | tir givrant, ralentit | `coureur` | 45 | rapide, fragile |
| `tronc` | 40 | mur | `brute` | 110 | lent, énorme |
| `ronce` | 40 | blesse ce qui marche dessus | `ressort` | 70 | saute la 1re plante |
| `pollen` | 40 | produit de la sève | | | |
| `piment` | 125 | explose sur 3 lignes | | | |

Les alias sont définis dans `backend/app/game/catalog.py` (par exemple `tank`, `wall`, `chili`).

**Économie** : chaque camp a une réserve d'énergie **partagée** entre tous ses viewers.
Elle se régénère selon le nombre de lignes. Chaque viewer a aussi 1 s de cooldown.

**Score** : les plantes marquent en tuant des zombies. Les zombies marquent en mangeant
des plantes et en franchissant la clôture. Une **manche** dure 5 min ; le vainqueur est
enregistré en base, le score repart à zéro, et le plateau continue.

**Jeu infini** :
- Un **bot** joue les deux camps quand le chat est calme. Il s'efface à mesure que les
  joueurs arrivent, et garde toujours 25 % de la réserve pour les nouveaux venus.
- Les plantes **fanent** au bout de 100 à 160 s.
- Un potager riche attire la horde : la chair se régénère plus vite.
- Une **vague** de zombies arrive toutes les 60 s.
- Le camp mené au score se régénère plus vite (élastique).

**Calibrage** : toutes les constantes (coûts, PV, vitesses, points, durées, bot) sont
dans [`backend/app/game/catalog.py`](backend/app/game/catalog.py).

## Brancher les chats (multiplexeur)

Envoyez chaque message de chat tel quel ; le serveur trie lui-même les commandes et le chat normal.

```http
POST /api/commands
{ "platform": "youtube", "user": "Alex", "text": "cactus 5 2" }

→ { "ok": true, "ignored": false, "message": "ok" }
```

- `ignored: true` : ce n'est pas une commande, il n'y a rien à faire.
- `ok: false` : une commande refusée (`"case occupée"`, `"pas assez de sève"`, `"trop rapide"`…).
  On peut éventuellement répondre au viewer avec ce message.
- `POST /api/commands/batch` prend `{ "commands": [ ... ] }`, avec jusqu'à 500 messages par appel.
- Un viewer est identifié par le couple `platform` + `user`.

Autres endpoints :
- `GET /api/state` : l'état courant.
- `GET /api/catalog` : la liste des unités.
- `GET /api/leaderboard` : le classement de tous les temps.
- `GET /api/rounds` : les manches jouées.
- `WS /ws/game` : le flux des snapshots (10 Hz) suivi par l'écran de stream.
- La doc interactive est sur `/docs`.

## Architecture

```
backend/app/
  game/catalog.py    unités + toutes les constantes d'équilibrage
  game/commands.py   parsing des messages de chat
  game/engine.py     simulation pure (pas d'I/O, testable)
  game/director.py   bot + pilotage des deux camps
  game/service.py    boucle asyncio, diffusion WebSocket, flush SQLite toutes les 5 s
  api.py             routes HTTP / WS
  models.py          Player, Round (SQLite)
frontend/src/
  game/connection.js WebSocket + buffer d'interpolation
  game/renderer.js   rendu canvas (plateau, HUD, effets, bannières)
  game/sprites.js    sprites vectoriels (aucune image)
  components/        StreamCanvas, ChatSimulator
```
