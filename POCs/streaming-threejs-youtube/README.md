# POC : React Three Fiber → RTMP

Le but est de prouver la capture d’un canvas Three.js 9:16 et de ses effets sonores, puis leur envoi à un serveur RTMP. L’interface React autour sert uniquement à piloter le test.

```text
R3F canvas.captureStream(30) ───────────────┐
AudioContext scène → MediaStreamDestination ├→ MediaRecorder WebM (VP8/Opus)
                                         │  → WebSocket → Node → FFmpeg
AudioContext site → haut-parleurs          │  → RTMP(S) H.264/AAC
                  (hors capture)          └  ou MP4 local pour vérification
```

## Lancer

Node.js 22+, npm et FFmpeg dans le PATH sont nécessaires.

```sh
npm install
npm run dev
```

Ouvrir **http://127.0.0.1:5190**. Le relais écoute sur `127.0.0.1:3090`. Si FFmpeg est ailleurs, copier `.env.example` vers `.env` et renseigner `FFMPEG_PATH`.

Pour laisser tourner le PoC sans Vite, construire puis servir la version compilée. Sur PowerShell :

```powershell
npm run build
$env:PORT = '5190'
npm start
```

Dans ce mode, la page, l'API et les WebSockets utilisent tous le port 5190. Ne pas lancer simultanément `npm run dev` sur ce port. Le processus doit rester actif ; pour H24, il faudra le superviser sur le serveur d'hébergement. La version compilée évite aussi la dépendance au cache de développement Vite, qui a rencontré une erreur de permissions dans ce dossier OneDrive.

La page utilise désormais **Serveur · headless** par défaut. Ses boutons démarrent/arrêtent un processus Chromium sur le serveur et lui transmettent les effets. **Masquer ou fermer la page ne l'arrête pas** ; rouvrir la page retrouve la session en cours. L'image centrale pendant une session est un aperçu du vrai canvas serveur, actualisé toutes les 3 secondes, sans audio local. Le flux sort toujours à 30 fps. Le processus Node doit rester lancé.

Le choix **Cet onglet · test interactif** garde l'ancien fonctionnement : le navigateur de l'utilisateur effectue le rendu et sa capture s'arrête quand l'onglet est masqué.

## Événements partagés et plusieurs clients

Le serveur Node héberge une salle WebSocket `/events`, indépendante de la capture média `/stream`. Chaque page web et chaque rendu headless ouvre sa propre connexion à la même salle. Le serveur attribue un identifiant et une couleur aléatoire à chaque connexion.

Ouvrir le POC dans deux onglets, puis utiliser **Lancer une balle de ma couleur** dans chacun : les deux couleurs apparaissent dans tous les rendus. **Balle depuis le client headless** permet de tester l'émission par le renderer serveur lui-même. Chute, victoire et vidage des balles sont également des événements partagés. Les sons de l'interface restent locaux.

En mode headless, trois vues 9:16 sont affichées :

- **Serveur headless** : aperçu du canvas effectivement capturé, rafraîchi toutes les 3 secondes.
- **Ce client** : vrai canvas R3F local, rendu à partir des événements WebSocket, même si aucun stream n'est actif.
- **YouTube** : lecteur intégré de l'événement suivi par l'API YouTube si OAuth est connecté. Sans OAuth, il utilise `WATCH_URL` dans `.env.stream.local` et ne peut pas confirmer que ce lien désigne un live actif.

Le serveur décide de l'ordre, des dates et des paramètres aléatoires des événements ; il ignore les couleurs/identités proposées par un client. Les animations utilisent le temps du serveur, synchronisé par ping/pong, et une formule de mouvement commune. Un événement est envoyé environ 120 ms avant son instant d'exécution. Un nouveau client reçoit un snapshot contenant les événements encore actifs. Les sons passés ne sont pas rejoués lors de cette connexion.

Les balles durent 30 secondes. Le POC garde au maximum 128 événements en mémoire, sans base de données ni historique durable. Une reconnexion reçoit une nouvelle identité/couleur ; les balles déjà envoyées gardent la couleur enregistrée dans leur événement. Un redémarrage du serveur d'événements réinitialise la salle. Les tests couvrent plusieurs clients, les identités non usurpables, l'ordre, les doublons, l'arrivée tardive et le vidage partagé.

1. Cliquer sur **Tester le headless en MP4, sans clé**.
2. Déclencher un effet de la scène, puis un son du site.
3. Arrêter et télécharger le MP4 : seule la scène est visible, seuls ses sons sont audibles.
4. Pour un vrai live, renseigner l’URL serveur et la clé fournies par la plateforme, puis démarrer le stream. Vérifier l’aperçu côté plateforme et y lancer la publication si nécessaire.

Les clés saisies dans le formulaire restent en mémoire, sans localStorage ni écriture dans un fichier. L'option **Utiliser les accès de .env.stream.local** lit le fichier serveur existant : sa clé n'est jamais renvoyée au navigateur. Les erreurs FFmpeg brutes sont masquées car elles peuvent contenir la clé. Le relais est prévu pour une machine locale de confiance.

## Piloter les événements YouTube avec OAuth

La clé RTMP identifie l'encodeur ; le DVR, la latence et les démarrages/arrêts automatiques appartiennent à l'événement YouTube. Réutiliser une clé ne garantit pas de conserver les réglages. Une simple clé API Google ne permet pas de piloter les lives : OAuth est nécessaire.

1. Activer **YouTube Data API v3** dans un projet Google Cloud et créer un client OAuth de type **Ordinateur de bureau**.
2. Télécharger ses identifiants dans `secrets/youtube-client.json`. Le dossier `secrets/` est ignoré par Git.
3. Vérifier la chaîne et la visibilité dans `youtube.config.json`, puis lancer `npm run youtube:auth`.
4. Ouvrir dans le navigateur l'URL écrite dans `artifacts/youtube-auth-url.json`, autoriser l'accès et sélectionner la chaîne du projet. Le retour OAuth utilise `http://127.0.0.1:3092/oauth2callback`, avec état aléatoire et PKCE. La connexion est refusée si la chaîne ne correspond pas à la configuration.
5. Dans le PoC, garder **Gérer le live via l'API YouTube** coché avant de démarrer le headless. Le serveur détecte les jetons enregistrés sans redémarrage. Pour charger une nouvelle version du code, reconstruire et redémarrer le serveur compilé, ou utiliser `npm run dev` pendant le développement.

Le serveur conserve l'ID de l'événement et du flux réutilisable dans `secrets/youtube-live.json`. Il réutilise un événement encore ouvert ; si cet événement est terminé ou révoqué, il en crée un nouveau. Chaque nouvel événement reçoit explicitement **DVR désactivé**, **latence extrêmement faible**, **auto-start activé**, **auto-stop désactivé**, sans heure de fin. Ces réglages sont relus depuis l'API avant de lancer l'encodeur ; si YouTube ne les confirme pas, l'envoi est refusé. Les clés RTMP et les jetons OAuth restent côté serveur. Le fichier `.env.stream.local` conserve les accès du mode manuel.

La publication YouTube est vérifiée séparément de l'envoi RTMP, au maximum toutes les 30 secondes. L'interface ne considère pas des images encodées ou un flux d'ingestion actif comme une preuve de publication. Le lecteur suit automatiquement l'ID renvoyé par l'API, et une ancienne rediffusion n'est plus affichée comme le live courant. Un redémarrage du serveur réinitialise le rendu, mais conserve l'ID de l'événement sur disque ; il faut relancer le rendu headless. Ce PoC ne remplace pas un service supervisé pour l'hébergement H24.

Si YouTube refuse l'intégration du lecteur pour la chaîne (`invalidEmbedSetting`), le PoC prépare un live sans intégration et affiche un lien vers YouTube dans la troisième vue. Les réglages de latence, de DVR et de démarrage/arrêt restent exigés. La vérification OAuth utilise l'identifiant fixe de la chaîne dès qu'il est connu : l'API peut normaliser différemment les accents du @identifiant affiché sur YouTube.

Validation du 5 novembre 2026 : connexion OAuth à la chaîne du projet, création d'un événement public et cube confirmé dans le lecteur YouTube. Après 111 secondes sans encodeur, l'API indiquait toujours le même événement `live` avec ingestion `inactive`. La reprise a réutilisé son ID, conservé les quatre réglages et retrouvé une ingestion `active` de santé `good`. La preuve sans identifiants secrets est enregistrée dans `artifacts/youtube-reconnect-proof.json`. Ce test court ne valide pas une reprise après plusieurs heures ni une endurance H24. L'archivage YouTube n'a pas été désactivé.

Attention au mode **Test** de l'application OAuth : les jetons de renouvellement pour ces permissions expirent généralement après sept jours. Cela convient aux essais, mais demande une configuration OAuth adaptée avant une exploitation H24. Références : [authentification YouTube Live](https://developers.google.com/youtube/data/live/registering_an_application), [événements et flux](https://developers.google.com/youtube/data/live/guides/implementation/broadcasts-and-streams), [expiration OAuth](https://developers.google.com/identity/protocols/oauth2#expiration).

## Prouver le trajet RTMP sans plateforme

Dans un second terminal :

```sh
npm run test:receiver
```

Dans le POC, saisir le serveur `rtmp://127.0.0.1:19350/live` et la clé de test `poc`. Démarrer, jouer un effet, puis arrêter. Le récepteur écrit `artifacts/rtmp-received.flv`.

```sh
npm run test:media -- artifacts/rtmp-received.flv
npm test
npm run build
```

Validation locale réalisée dans Edge : canvas réel **720 × 1280**, réception RTMP **40,24 s**, H.264 **30 fps**, AAC stéréo **44,1 kHz**. Retour scène local coupé : effets toujours présents dans la réception (crête −6,3 dBFS). Capture MP4 avec son du site seulement : silence (−91 dBFS). L'envoi et la publication de tests réels sur YouTube ont également été vérifiés.

## Fichiers du mécanisme

- `src/Scene.tsx` : cube R3F, effets visuels et déclenchement des sons.
- `src/audio.ts` : deux AudioContexts séparés ; seul celui de la scène rejoint le stream.
- `src/useBroadcast.ts` : capture du canvas + piste audio, MediaRecorder, transfert WebSocket, arrêt.
- `server/index.mjs` et `server/protocol.mjs` : réception WebM et encodage FFmpeg vers RTMP(S) ou MP4.

## Mode serveur headless

Même scène R3F et même capture audio/vidéo, dans un processus Chrome/Chromium sans fenêtre. La page `?renderer=1` n'affiche que le canvas ; elle n'a pas besoin d'un onglet au premier plan. L'interface de test reste disponible séparément.

Le lanceur CLI ci-dessous est une autre façon de démarrer le même mécanisme, sans passer par la page. Les commandes de la page pilotent uniquement le worker qu'elles ont démarré. Pour arrêter un lanceur CLI indépendant, arrêter son processus.

```sh
npm install
npx playwright install --with-deps chromium
npm run build
# Preuve locale de 20 secondes avec sons, sans clé :
# Garder le serveur principal démarré dans un premier terminal (npm start ou npm run dev).
node scripts/headless.mjs --seconds 20 --demo
```

Sur Windows, le lanceur utilise Chrome déjà installé s'il le trouve. `HEADLESS_EXECUTABLE` permet de choisir un autre exécutable. Sur Linux, il utilise Chromium installé avec Playwright. Le navigateur garde son sandbox : lancer le service sous un utilisateur non root.

Pour un test de plateforme, renseigner `.env.stream.local` (ignoré par Git) à partir de `.env.stream.example` : `STREAM_PLATFORM`, `STREAM_SERVER`, `STREAM_KEY` et `WATCH_URL`. Ne pas mettre de clé dans une commande ou une URL de page. `WATCH_URL` sert à communiquer le lien pour vérifier le résultat ; le lanceur ne publie pas d'action sur la page de la plateforme.

```sh
# Essai borné vers la plateforme configurée :
node scripts/headless.mjs --live --seconds 60 --demo
# En continu, avec redémarrage navigateur + FFmpeg après une panne :
node scripts/headless.mjs --live --demo
```

Le test RTMP local fonctionne aussi sans aucune clé réelle : lancer `npm run test:receiver`, puis `node scripts/headless.mjs --local-rtmp --seconds 60 --demo`.

Validation headless sur cette machine : **60 fps R3F**, WebGL accéléré par GPU, et réception RTMP locale **720 × 1280 / H.264 30 fps / AAC stéréo**, avec effets sonores (crête −5,9 dBFS). Envoi RTMPS vers YouTube testé pendant environ une minute ; cube ensuite confirmé visuellement dans le lecteur public d'un replay de test. Cela ne constitue pas un test d'endurance H24.

Validation du contrôle web : session MP4 lancée depuis la page, page fermée (compteur FFmpeg passé de 1 902 à 2 622 images), puis page rouverte et session retrouvée. L'aperçu, un effet sonore et l'arrêt avec finalisation du MP4 ont également été vérifiés. Les commandes HTTP exigent l'origine de l'application ; les tests vérifient aussi que l'API ne retourne pas la clé.

### Clé RTMP et URL YouTube : deux identifiants différents

La clé d'ingestion peut être réutilisée pour plusieurs événements YouTube. Chaque événement (`liveBroadcast`) est une vidéo distincte avec son propre ID et sa propre URL. `WATCH_URL` sert seulement à retrouver le lecteur : changer ce champ ne change pas l'événement auquel YouTube associe la clé.

Pour H24, créer une **diffusion programmée** dans Gestion : ce mode expose les contrôles de démarrage et d'arrêt automatiques. L'heure prévue ne fixe pas la durée du live. Avant de connecter l'encodeur, activer **Démarrage automatique / Auto-start**, désactiver **Arrêt automatique / Auto-stop**, désactiver le **DVR** si le jeu exige de rester au direct et sélectionner **Latence extrêmement faible**. Le DVR concerne le retour en arrière pendant le live ; il ne désactive pas l'archivage.

Ne pas terminer manuellement l'événement lors d'une simple reconnexion. L'URL est celle de cet événement, pas celle de la clé d'ingestion. Si YouTube clôture l'événement, un nouveau direct aura une nouvelle URL, même en conservant la même clé. Auto-stop désactivé demande à YouTube de laisser l'événement ouvert lors d'une perte du flux ; cela ne garantit pas la conservation de l'événement après une longue coupure. Le mode API du PoC réutilise l'événement ouvert ou en crée un nouveau avec les réglages demandés. Pour partager un point d'entrée stable vers le direct public courant, utiliser le lien `/channel/IDENTIFIANT_UC/live` affiché dans le PoC une fois la chaîne connectée.

Sources : [événements et flux YouTube](https://developers.google.com/youtube/data/live/broadcasts-and-streams), [auto-start et auto-stop](https://support.google.com/youtube/answer/9854503), [cycle de vie d'un direct](https://developers.google.com/youtube/data/live/life-of-a-broadcast).

`--demo` émet une balle ou une victoire partagée toutes les 10 secondes. Sans ce flag, les événements viennent des autres clients et des commandes de contrôle. Le lanceur surveille séparément les frames R3F et FFmpeg et sa connexion aux événements, ferme ses processus à l'arrêt, et écrit `artifacts/headless-report.json` et `artifacts/headless-canvas.png`. Le renderer utilise le port loopback 3091. Depuis la page, le worker reçoit automatiquement l'origine du serveur d'événements. Pour le lanceur CLI, `EVENT_SERVER_ORIGIN` permet de remplacer l'origine par défaut `http://127.0.0.1:3090` par `http://127.0.0.1:5190` en mode compilé sur ce port. Avec un port de renderer différent, autoriser son origine avec `EVENT_RENDER_ORIGIN` sur le serveur principal.

Pour H24, faire superviser le lanceur par systemd ou un conteneur avec politique de redémarrage. Le watchdog du POC relance après un blocage ou une perte de destination ; il ne remplace pas la supervision du processus Node lui-même. L'accélération GPU et les fps doivent être mesurés sur le serveur cible ; une exécution locale courte ne valide pas une endurance de 24 h. Le logiciel conserve un état de scène en mémoire : un redémarrage le réinitialise.

Exemple minimal de service systemd à adapter au serveur (chemins Node/projet et utilisateur) :

```ini
[Service]
User=streamer
WorkingDirectory=/opt/ytshort-chat-games
ExecStart=/usr/bin/node scripts/headless.mjs --live --demo
Restart=always
RestartSec=5
TimeoutStopSec=40
KillMode=control-group
```

Références headless : [Chrome sans interface](https://developer.chrome.com/docs/automation-and-testing/headless), [Playwright et Chromium headless](https://playwright.dev/docs/browsers#chromium-new-headless-mode), [WebGL et GPU en headless](https://developer.chrome.com/blog/supercharge-web-ai-testing).

## Limites du POC

- Mode interactif : Chrome/Edge sur ordinateur ; une capture active s’arrête si l'onglet est masqué. Mode serveur : Chromium headless sans fenêtre, indépendant du focus. Aucune capture d’écran, caméra ou microphone n’est demandée.
- Deux profils 9:16 : 720 × 1280 et 1080 × 1920, à 30 fps en sortie. Seul le profil 720p a été vérifié de bout en bout. L’aperçu CSS réduit ne change pas les pixels capturés.
- Sortie live en débit vidéo constant : 2 500 kb/s en 720p, 6 000 kb/s en 1080p, plus l'audio AAC. Le remplissage CBR maintient le débit sur les scènes statiques ; les MP4 restent en débit variable. Après un changement d'encodage, relancer le worker headless pour charger les nouveaux réglages.
- Réception RTMP locale et envoi RTMPS YouTube testés ; cube confirmé visuellement dans le lecteur YouTube. TikTok/X/Instagram restent à tester avec des accès valides. Le choix de plateforme sert d’étiquette : l’URL serveur et la clé déterminent la destination.
- Un live vertical YouTube peut être découvert dans le flux Shorts ; il ne s’agit pas de publier un fichier Short. L’accès encodeur et la publication effective dépendent du compte et de la plateforme.
- Mode interactif sans reconnexion ; mode headless continu avec redémarrage du worker après incident. Pas de garantie de latence ni de continuité pendant une reconnexion. Encodage navigateur puis réencodage FFmpeg : mesurer CPU/latence avant d’en faire un service permanent.

Références : [captureStream](https://developer.chrome.com/blog/capture-stream), [destination audio Web Audio](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamAudioDestinationNode), [FFmpeg RTMP](https://ffmpeg.org/ffmpeg-protocols.html#rtmp), [YouTube Live vertical](https://support.google.com/youtube/answer/2474026), [X Producer](https://help.x.com/en/using-x/producer).
