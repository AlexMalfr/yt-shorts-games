# Mini-jeux interactifs en live vertical

Projet APP5 Info de Lucas Monnier (`@LuKun14`), Alexandre Malfreyt (`@AlexMalfr`) et Julien Rosse (`@JulienROSSE`).

La plateforme diffuse en continu des mini-jeux verticaux 9:16. Les spectateurs de YouTube Live et de TikTok jouent sur le même plateau que les joueurs de `/play`. YouTube est la priorité du MVP. TikTok dépend de l’accès au live sur le compte utilisé. Sur le web, les joueurs peuvent rejoindre une manche en cours sans créer de compte. Les cibles sont un plateau lisible de 2 à environ 200 joueurs, un rendu 1080 × 1920 pour la diffusion et des classements globaux, journaliers et hebdomadaires. [Spécification produit dans Notion](https://app.notion.com/p/429f74572f8780c2aef8e1be7dd09225)

La rotation V1 prévoit Potager vs Horde en équipe et un quiz de culture générale en individuel. L’intermission de 5 à 10 secondes présente les résultats et le jeu suivant. Les joueurs rejoignent avec `!ready` ou le bouton « Prêt ». Des bots complètent le groupe jusqu’à la cible configurée. Une manche dure environ deux minutes et peut se terminer par un départage. [Spécification produit dans Notion](https://app.notion.com/p/429f74572f8780c2aef8e1be7dd09225)

## Architecture

- [`frontend/`](frontend/) assemble les vues React. `/stream` affiche le canvas actuel de Potager vs Horde pour la capture. `/play` accueille la future interface interactive. `/admin` permet de préparer les destinations de diffusion. Le classement et les profils font partie du périmètre produit.
- [`backend/`](backend/) héberge la simulation, les WebSockets, la persistance et l’API FastAPI. Il gère les réglages de diffusion et chiffre les clés RTMP. Les connecteurs de chat et l’administration des jeux font partie du périmètre cible.
- [`streamer/`](streamer/) héberge le service indépendant qui ouvre `/stream` dans Chromium, capture le canvas et transmet l’image et l’audio vers les destinations RTMP(S). [Architecture dans Notion](https://app.notion.com/p/429f74572f8780b6a447fc463ac2a66a)
- [`POCs/streaming-threejs-youtube/`](POCs/streaming-threejs-youtube/) contient l’expérience autonome R3F, Chromium headless, FFmpeg et YouTube Live. Elle documente la capture et la reconnexion testées.

## État de l’intégration

La démo actuelle de Potager vs Horde reste accessible à la racine avec le simulateur de chat. Elle utilise son propre cycle de cinq minutes. La rotation et le quiz décrits ci-dessus correspondent au MVP cible.

Le panneau `/admin` permet de configurer, activer et désactiver les destinations YouTube et TikTok et de gérer leurs clés RTMP. Le worker applique les réglages au fil de l’eau et remonte l’état des encodeurs. Le [contrat OpenAPI](openapi.json) couvre les routes HTTP de l’application.

[Consignes de démarrage](README.md) · [Spécification produit](PRODUCT.md) · [Design technique](DESIGN.md) · [Page du projet dans Notion](https://app.notion.com/p/3f2f74572f8780438087d808132d08f3)
