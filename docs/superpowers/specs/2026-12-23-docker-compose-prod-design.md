# Design — Déploiement Docker Compose (production derrière Traefik)

**Date :** 2026-12-23
**Portée :** petite évolution (3 Dockerfiles, `Caddyfile`, `docker-compose.yml`, `.env.example` racine et env vars manquantes dans `streamer/`).

## Contexte et objectif

Mettre en place un `docker-compose.yml` de production uniquement, exposant un unique port **HTTP** destiné à être placé derrière un reverse proxy **Traefik** (qui gère le TLS / HTTPS / WSS et le nom de domaine). La topologie reprend les 3 services décrits dans `DESIGN.md` §7 (`backend`, `frontend`, `streamer`).

## Hors périmètre

- Configuration Traefik externe (labels, certificats, Let's Encrypt) et terminaison TLS dans le Compose.
- Mode développement local avec hot-reload.
- Migration SQLite → PostgreSQL (le Compose garde SQLite WAL sur volume persistant, tout en restant compatible `DATABASE_URL`).

## Approches considérées

1. **Option A — 3 services (`frontend` avec Caddy HTTP, `backend`, `streamer` avec Playwright Chromium) — retenue**
   - Fidèle à `DESIGN.md` §7, un seul point d'entrée HTTP (`:8080`), blocage public de `/internal/*`, zéro hairpin NAT pour `streamer`.
   - Adaptation par rapport à `DESIGN.md` : Caddy tourne en HTTP pur (`auto_https off`) car Traefik termine le TLS en amont.
2. **Option B — 4 services (Caddy séparé du build `frontend`)**
   - Rejetée : ajoute un conteneur et un partage de volume sans gain sur un seul VPS.
3. **Option C — Chromium système Debian dans `streamer`**
   - Rejetée : risque de désynchronisation de version entre Chromium Debian et Playwright.

## Conception retenue

### 1. `backend` (`backend/Dockerfile`, `backend/.dockerignore`)
- Image `python:3.12-slim`, installation de `requirements.txt` uniquement (sans `requirements-dev.txt`).
- Utilisateur non-root (`app`), volume nommé `backend_data` monté sur `/data` (`DATABASE_URL=sqlite:////data/app.db`).
- Démarrage : `alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --proxy-headers --forwarded-allow-ips='*'`.
  - `--workers 1` est obligatoire car l'état temps réel du jeu est en mémoire.
  - `--proxy-headers` permet de respecter `X-Forwarded-Proto` / `X-Forwarded-For` transmis par Traefik puis Caddy.
- Healthcheck : requête Python `urllib` sur `http://127.0.0.1:8000/api/health`.
- Aucun port publié sur l'hôte (réseau privé Docker uniquement).

### 2. `frontend` (`frontend/Dockerfile`, `frontend/.dockerignore`, `frontend/Caddyfile`)
- Build multi-stage : `node:22-slim` (`npm ci && npm run build`) → `caddy:2-alpine` servant `/srv`.
- `Caddyfile` en **HTTP pur** sur `:8080` (`auto_https off`) :
  - `respond /internal* 403` (bloque tout accès externe à l'API du worker).
  - `handle /api/*` et `handle /ws/*` → `reverse_proxy backend:8000`.
  - `handle` → `root * /srv`, `try_files {path} /index.html`, `file_server`.
- Port publié sur l'hôte : `${BIND_ADDR:-127.0.0.1}:${HTTP_PORT:-8080}:8080` (modifiable via `.env`, ex. `0.0.0.0:8080:8080` si Traefik tourne dans un autre réseau/hôte).
- `depends_on` : `backend` (`service_healthy`).

### 3. `streamer` (`streamer/Dockerfile`, `streamer/.dockerignore`)
- Image `node:22-slim` + `ffmpeg` + Playwright Chromium (`npx playwright install --with-deps chromium`).
- Build TypeScript (`npm ci && npm run build`), démarrage `npm start`.
- Options Docker : `init: true`, `shm_size: 1gb`, `restart: unless-stopped`.
- Utilisateur non-root pour la sécurité et la compatibilité avec `chromiumSandbox: true`.
- Réseau interne uniquement : `STREAM_API_URL=http://backend:8000`, `STREAM_PAGE_URL=http://frontend:8080/stream`.
- Variables encodage alignées sur `DESIGN.md` §7/§8.1 ajoutées dans `streamer/src/worker.ts` et `streamer/src/capture.ts` :
  - `STREAM_FPS` (défaut `30`, `gop = 2 * fps`)
  - `STREAM_BITRATE` (défaut `4500k`, `bufsize = 2 * bitrate`)
  - `STREAM_PRESET` (défaut `veryfast`)
  - `STREAM_CHROMIUM_SANDBOX` (défaut `true`, option `false` si l'hôte Docker bloque les user namespaces Chromium).
- `depends_on` : `backend` (`service_healthy`) et `frontend` (`service_started`).

### 4. Orchestration et configuration
- `docker-compose.yml` à la racine avec `restart: unless-stopped`, réseau interne par défaut, volume `backend_data`.
- `.env.example` à la racine documentant :
  - `BIND_ADDR`, `HTTP_PORT`
  - `PUBLIC_BASE_URL`, `CORS_ORIGINS` (format JSON ex. `["https://stream.example.com"]`)
  - `ADMIN_TOKEN`, `STREAMER_TOKEN`, `STREAM_CREDENTIAL_KEY`
  - `YOUTUBE_API_KEY` (optionnel)
  - `STREAM_FPS`, `STREAM_BITRATE`, `STREAM_PRESET`, `STREAM_CHROMIUM_SANDBOX`
- Section de déploiement Docker ajoutée dans `README.md`.

### 5. Choix laissés à l'implémentation
- Détails mineurs de mise en cache des layers Docker, noms d'utilisateurs non-root (`app`, `node`), et formatage exact des messages d'erreur de validation env vars dans `streamer/`.
- `backend/app/main.py` conserve `Base.metadata.create_all` (idempotent après `alembic upgrade head`).
