# Service de diffusion

Le service ouvre `/stream` dans Chromium headless, capture le canvas 1080 × 1920 et encode une sortie H.264/AAC à 30 fps par destination. YouTube et TikTok peuvent fonctionner simultanément. Un changement de clé ou un échec d’une sortie redémarre son encodeur. Le jeu et les autres sorties continuent.

Le worker lit les destinations actives directement auprès de FastAPI et lui indique les encodeurs en démarrage, actifs ou en nouvelle tentative. Ce statut mesure la progression de FFmpeg. La publication sur la plateforme dépend de l’événement et du compte côté YouTube ou TikTok.

## Configuration locale

1. Copier [`backend/.env.example`](../backend/.env.example) vers `backend/.env`. Générer deux tokens distincts en exécutant deux fois la première commande, et une clé de chiffrement avec la seconde. Renseigner `ADMIN_TOKEN`, `STREAMER_TOKEN` et `STREAM_CREDENTIAL_KEY`, puis redémarrer FastAPI depuis `backend/`.

   ```bash
   python -c "from secrets import token_urlsafe; print(token_urlsafe(32))"
   python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
   ```

2. Ouvrir [`/admin`](http://localhost:5173/admin) et saisir `ADMIN_TOKEN`. Configurer l’adresse et la clé de la destination. Si l’adresse d’une destination change, renseigner la clé correspondante ou supprimer la précédente. Conserver `STREAM_CREDENTIAL_KEY` avec les sauvegardes de la base pour pouvoir déchiffrer les clés RTMP.

3. Depuis `streamer/`, installer les dépendances et Chromium. FFmpeg doit être disponible sur le PATH, ou via `FFMPEG_PATH`.

   ```bash
   npm ci
   npx playwright install chromium
   ```

4. Copier `.env.example` du streamer vers `.env` et renseigner le même `STREAMER_TOKEN` que dans le backend. Pour utiliser un navigateur Chromium déjà installé, indiquer son exécutable avec `STREAM_CHROMIUM_PATH`. Compiler puis lancer le service avec `npm run build` puis `npm start` (et vérifier avec `npm run typecheck` et `npm run lint`).

## Capture et exploitation

- La page de capture fournit un `canvas[data-stream-canvas]` à 1080 × 1920. Les éléments d’antenne doivent être dessinés dans ce canvas. Pour le jeu de démo, la piste audio est silencieuse. Les futurs effets sonores peuvent brancher leurs nœuds audio à la destination fournie par l’événement `broadcastaudio` sur `window`. [API Canvas Capture](https://w3c.github.io/mediacapture-fromelement/)
- Garder `/internal/streamer/*` sur le réseau privé du backend. Le worker s’authentifie avec son propre token et transmet l’URL complète uniquement à FFmpeg. Les sorties de diagnostic brutes de FFmpeg sont écartées car elles peuvent contenir cette URL.
- Chaque destination possède un encodeur indépendant. Cela isole les redémarrages au prix d’un coût CPU par sortie. Vérifier la charge et la stabilité sur l’hôte cible avant une diffusion 24 h/24. Un superviseur de service peut redémarrer le worker si le processus Node s’arrête.
- Consulter les détails de capture et les essais YouTube du [POC historique](../POCs/streaming-threejs-youtube/).

## Contrat HTTP

L’administration utilise `GET /api/admin/streams`, `PUT /api/admin/streams/{platform}` et `GET /api/admin/streams/status` avec un bearer `ADMIN_TOKEN`. Dans un `PUT`, omettre `stream_key` pour garder la valeur à la même adresse. Envoyer `null` avec une destination désactivée pour supprimer la clé.

Le worker accède à `GET /internal/streamer/destinations` et `POST /internal/streamer/status` avec `STREAMER_TOKEN`. Le premier renvoie les seules sorties actives sous la forme `{platform, server_url, stream_key}[]`. Le second reçoit les états d’encodeur, indexés par plateforme. Les clés ne figurent pas dans les réponses d’administration.

Pour exporter à nouveau le [contrat OpenAPI](../openapi.json), lancer la commande suivante depuis `backend/`.

```bash
python -c "import json; from pathlib import Path; from app.main import app; Path('../openapi.json').write_text(json.dumps(app.openapi(), ensure_ascii=False, indent=2) + chr(10), encoding='utf-8')"
```
