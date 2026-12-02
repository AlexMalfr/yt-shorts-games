import { useEffect, useRef, useState } from 'react';
import Scene from './Scene';
import { audio } from './audio';
import { profiles, useBroadcast, type Destination, type Platform, type Profile } from './useBroadcast';
import { useHeadless } from './useHeadless';
import { useRoom, type EventType } from './useRoom';
import { youtubeVideoId } from './youtube';

const platforms: Record<Platform, string> = { youtube: 'YouTube', tiktok: 'TikTok', x: 'X', instagram: 'Instagram' };

export default function App() {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [profile, setProfile] = useState<Profile>('720p');
  const room = useRoom();
  const [destination, setDestination] = useState<Destination>({ id: 'youtube', enabled: true, server: 'rtmps://a.rtmps.youtube.com/live2', key: '' });
  const [monitor, setMonitor] = useState(false);
  const [relay, setRelay] = useState('Vérification du relais…');
  const [notice, setNotice] = useState('');
  const broadcast = useBroadcast();
  const headless = useHeadless();
  const [serverMode, setServerMode] = useState(true);
  const [useSaved, setUseSaved] = useState(true);
  const [useYouTubeAPI, setUseYouTubeAPI] = useState(false);
  const [sceneVolume, setSceneVolume] = useState(65);
  const [previewVersion, setPreviewVersion] = useState(0);
  const busy = broadcast.busy || headless.busy || headless.pending;
  const status = serverMode ? headless.state : broadcast.status;
  const files = serverMode ? headless.files : broadcast.files;
  useEffect(() => { setUseSaved(headless.configured); }, [headless.configured]);
  useEffect(() => { setUseYouTubeAPI(Boolean(headless.youtube?.connected)); }, [headless.youtube?.connected]);
  useEffect(() => { if (headless.busy) { setServerMode(true); setProfile(headless.profile); } }, [headless.busy, headless.profile]);
  useEffect(() => {
    if (!headless.busy || headless.state !== 'streaming') return;
    const update = () => { if (!document.hidden) setPreviewVersion(Date.now()); };
    update();
    const timer = setInterval(update, 3000);
    return () => clearInterval(timer);
  }, [headless.busy, headless.state]);
  const p = profiles[profile];
  const ended = ['complete', 'revoked'].includes(headless.youtube?.broadcast?.status || '');
  const videoId = ended ? undefined : youtubeVideoId(headless.watchUrl);
  const balls = room.events.filter(event => event.type === 'ball');
  useEffect(() => { audio.setMonitor(monitor); }, [monitor]);

  useEffect(() => {
    fetch('/api/health').then(response => response.json()).then(health => {
      setRelay(health.ffmpeg ? 'Relais prêt · FFmpeg disponible' : 'FFmpeg absent : vérifiez FFMPEG_PATH.');
    }).catch(() => setRelay('Relais inaccessible : lancez npm run dev.'));
  }, []);

  async function trigger(type: EventType) {
    try {
      await audio.unlockScene();
      if (!room.send(type)) setNotice('Le serveur d’événements est déconnecté.');
    } catch { setNotice('Audio de la scène indisponible.'); }
  }
  function start(mode: 'record' | 'live') {
    if (serverMode) { void headless.start(mode, profile, useSaved, destination, useYouTubeAPI); return; }
    if (canvas.current) void broadcast.start(canvas.current, profile, mode, [destination]);
  }

  return <main>
    <header><h1>POC · Événements partagés → R3F → RTMP</h1><p>{serverMode ? 'Le serveur headless et chaque page rendent la même scène à partir des événements WebSocket.' : 'Chaque page rend les événements partagés. La capture de cet onglet exige qu’il reste visible.'}</p></header>
    <section className="room-bar" aria-label="Clients du serveur d’événements">
      <span className="identity" data-testid="client-identity" data-client-id={room.client?.id} data-client-color={room.client?.color}><i style={{ background: room.client?.color || '#888' }} />Vous : {room.client ? room.client.id.slice(0, 6) : 'connexion…'} <code>{room.client?.color}</code></span>
      <span>{room.connected ? 'WebSocket connecté' : 'Reconnexion…'} · {room.peers.length} clients · événement #{room.sequence}</span>
      <span className="peers">{room.peers.map(peer => <span key={peer.id} title={peer.id}><i style={{ background: peer.color }} />{peer.role === 'headless' ? 'Headless' : 'Web'} {peer.id.slice(0, 4)}</span>)}</span>
    </section>
    <div className="layout">
      <section className="controls">
        <h2>Éléments React / HTML</h2>
        <p>Ces contrôles restent hors de la vidéo.</p>
        <label>Lieu du rendu<select disabled={busy} value={serverMode ? 'server' : 'tab'} onChange={event => setServerMode(event.target.value === 'server')}><option value="server">Serveur · headless (continue sans cette page)</option><option value="tab">Cet onglet · test interactif</option></select></label>
        <label>Résolution<select disabled={busy} value={profile} onChange={event => setProfile(event.target.value as Profile)}><option value="720p">720 × 1280 · 30 fps</option><option value="1080p">1080 × 1920 · 30 fps</option></select></label>
        <button className="ball-button" disabled={!room.connected} onClick={() => void trigger('ball')}><i style={{ background: room.client?.color }} />Lancer une balle de ma couleur</button>
        <div className="shared-actions"><button disabled={!room.connected} onClick={() => void trigger('drop')}>Chute du cube + son</button><button disabled={!room.connected} onClick={() => void trigger('win')}>Victoire + son</button><button disabled={!room.connected} onClick={() => void trigger('clear')}>Vider les balles</button></div>
        <button onClick={() => { void audio.ui().catch(() => setNotice('Audio local indisponible.')); setNotice('Son du site joué : il reste hors du stream.'); }}>Jouer un son du site</button>
        <label>Volume scène → stream<input aria-label="Volume scène" type="range" min="0" max="100" value={serverMode && headless.busy ? Math.round((headless.sceneVolume ?? 0.65) * 100) : sceneVolume} onChange={event => { const value = Number(event.target.value); setSceneVolume(value); audio.setSceneVolume(value / 100); if (serverMode && headless.busy) void headless.volume(value / 100); }} /></label>
        <label>Volume site → local<input aria-label="Volume site" type="range" min="0" max="100" defaultValue="35" onChange={event => audio.setUiVolume(Number(event.target.value) / 100)} /></label>
        <label className="check"><input type="checkbox" checked={monitor} onChange={event => { setMonitor(event.target.checked); void audio.unlockScene().catch(() => setNotice('Audio local indisponible.')); }} />Écouter le rendu client</label>
        <small>Les événements de jeu sont diffusés à tous. Les sons du site restent uniquement locaux.</small>
      </section>

      <section className="controls">
        <h2>{serverMode ? 'Sortie serveur headless' : 'Sortie depuis cet onglet'}</h2><p>{relay}</p>
        <fieldset disabled={busy}>
          {serverMode && headless.youtube?.connected && <label className="check"><input type="checkbox" checked={useYouTubeAPI} onChange={event => setUseYouTubeAPI(event.target.checked)} />Gérer le live via l’API YouTube</label>}
          {serverMode && !useYouTubeAPI && <label className="check"><input type="checkbox" checked={useSaved} disabled={!headless.configured} onChange={event => setUseSaved(event.target.checked)} />Utiliser les accès de .env.stream.local</label>}
          {serverMode && useYouTubeAPI ? <small>Chaîne : {headless.youtube?.channel?.title || 'vérification…'} · DVR désactivé · latence extrêmement faible · arrêt automatique désactivé.</small> : serverMode && useSaved ? <small>Accès chargés côté serveur. La clé ne transite pas dans cette page.</small> : <>
          <label>Plateforme<select value={destination.id} onChange={event => setDestination({ ...destination, id: event.target.value as Platform, server: event.target.value === 'youtube' ? 'rtmps://a.rtmps.youtube.com/live2' : '', key: '' })}>{Object.entries(platforms).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label>URL serveur<input type="url" placeholder="rtmps://serveur/live" value={destination.server} onChange={event => setDestination({ ...destination, server: event.target.value })} /></label>
          <label>Clé de stream<input type="password" autoComplete="new-password" placeholder="Clé fournie par la plateforme" value={destination.key} onChange={event => setDestination({ ...destination, key: event.target.value })} /></label>
          </>}
        </fieldset>
        <small>{serverMode && useYouTubeAPI ? 'L’événement est réutilisé tant qu’il reste ouvert. Chaque nouvel événement reçoit les mêmes réglages, vérifiés avant l’envoi.' : serverMode && useSaved ? 'Clé lue dans le fichier serveur ignoré par Git, jamais renvoyée au navigateur.' : 'Clé saisie conservée en mémoire uniquement. Accès RTMP requis sur votre compte.'}</small>
        {busy ? <button className="primary" disabled={headless.pending || status === 'stopping' || status === 'offline'} onClick={serverMode ? headless.stop : broadcast.stop}>{status === 'stopping' ? 'Finalisation…' : serverMode ? 'Arrêter le rendu serveur' : 'Arrêter'}</button> : <>
          <button className="primary" onClick={() => start('live')}>{serverMode ? 'Démarrer le stream headless' : 'Démarrer depuis cet onglet'}</button>
          <button onClick={() => start('record')}>{serverMode ? 'Tester le headless en MP4, sans clé' : 'Tester en MP4 local, sans clé'}</button>
        </>}
        <small>{status === 'offline' ? 'Serveur inaccessible · état non actualisé' : busy ? (serverMode ? headless.mode : broadcast.mode) === 'record' ? 'Test MP4 local · aucune diffusion YouTube' : 'Envoi RTMP actif · la publication YouTube est vérifiée séparément ci-dessous' : 'Aucune capture active'}</small>
        <small>{status} · {serverMode ? headless.seconds : broadcast.elapsed}s · {((serverMode ? headless.bytes : broadcast.bytes) / 1e6).toFixed(1)} Mo envoyés</small>
        {serverMode ? <small>{headless.frames} images encodées · {headless.renderedFrames} images rendues</small> : Object.entries(broadcast.targets).map(([id, target]) => <small key={id}>{id} : {target.message || `${target.state} · ${target.frames || 0} images`}</small>)}
        {serverMode && headless.room && <small data-testid="headless-room">Client headless {headless.room.clientId?.slice(0, 6)} · {headless.room.color} · événement #{headless.room.sequence} · {headless.room.ballIds.length} balles reçues</small>}
        {serverMode && headless.state === 'streaming' && <button onClick={() => void headless.effect('ball')}>Balle depuis le client headless</button>}
        {files.map(file => <a key={file} href={file} download>Télécharger le MP4 de test</a>)}
        {serverMode && headless.watchUrl && <a href={headless.watchUrl} target="_blank" rel="noreferrer">Ouvrir le lien YouTube configuré</a>}
        {serverMode && <small role="status">{!headless.youtube?.connected ? 'Publication YouTube non vérifiée · connecter OAuth avec npm run youtube:auth.' : headless.youtube.error ? `YouTube : vérification impossible · ${headless.youtube.error}` : `YouTube : ${headless.youtube.broadcast?.status === 'live' ? 'EN DIRECT confirmé par l’API' : headless.youtube.broadcast?.status || 'aucun événement préparé'} · ${headless.youtube.broadcast?.settingsVerified ? 'réglages vérifiés' : 'réglages à vérifier'}`}</small>}
        {serverMode && headless.youtube?.channel && <a href={`https://www.youtube.com/channel/${headless.youtube.channel.id}/live`} target="_blank" rel="noreferrer">Adresse publique permanente de la chaîne</a>}
      </section>
    </div>
    <section className={`views-grid ${serverMode ? '' : 'single-view'}`} aria-label="Rendus de la scène">
      {serverMode && <section className="preview" aria-label="Rendu serveur headless"><h2>Serveur headless</h2><div className="stage">{headless.state === 'streaming'
        ? <img className="server-frame" src={`/api/headless/frame?t=${previewVersion}`} alt="Image du canvas produit par le serveur headless" />
        : <p className="preview-placeholder">{headless.busy ? `Rendu serveur : ${headless.state}…` : 'Démarrer le rendu headless pour voir son canvas ici.'}</p>}</div><small>Aperçu toutes les 3 s · le flux sort à 30 fps</small></section>}
      <section className="preview" aria-label="Rendu client local"><h2>Ce client <i style={{ background: room.client?.color }} /></h2><div className="stage"><Scene profile={profile} room={room} onCanvas={element => { canvas.current = element; }} /></div><small>Rendu WebGL local · {p.width} × {p.height} · {balls.length} balles</small></section>
      {serverMode && <section className="preview" aria-label="Live YouTube"><h2>YouTube</h2><div className="stage">{videoId && headless.youtube?.broadcast?.embedEnabled === false
        ? <p className="preview-placeholder">YouTube n’autorise pas encore l’intégration du live de cette chaîne.<br /><a href={headless.watchUrl} target="_blank" rel="noreferrer">Regarder le live sur YouTube</a></p>
        : videoId
        ? <iframe title="Live YouTube configuré" src={`https://www.youtube.com/embed/${videoId}?playsinline=1&rel=0&mute=1`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        : <p className="preview-placeholder">{ended ? 'Événement YouTube terminé. Le prochain démarrage préparera un nouveau live.' : headless.youtube?.connected ? 'Démarrer le live pour préparer son événement YouTube.' : 'Renseigner WATCH_URL dans .env.stream.local.'}</p>}</div><small>{headless.busy && headless.mode === 'record' ? 'Test MP4 : cette session n’est pas envoyée à YouTube.' : headless.youtube?.connected ? 'Événement renvoyé par l’API YouTube · latence de la plateforme.' : 'Lien WATCH_URL · latence de la plateforme. Un ancien lien peut afficher un replay.'}</small></section>}
    </section>
    <section className="event-log" aria-label="Événements reçus"><h2>Événements reçus du serveur <span>#{room.sequence}</span></h2><ul>{room.events.slice(-8).reverse().map(event => <li key={event.id} data-event-id={event.id} data-client-id={event.clientId} data-color={event.color}><i style={{ background: event.color }} /><code>#{event.sequence}</code> {event.type === 'ball' ? 'Balle' : event.type === 'drop' ? 'Chute' : 'Victoire'} · client {event.clientId.slice(0, 6)} <code>{event.color}</code></li>)}</ul><small>Les balles restent 30 secondes. Un nouveau client récupère les événements encore actifs.</small></section>
    {((serverMode ? headless.error : broadcast.error) || room.error || notice) && <p className="message" role="status">{(serverMode ? headless.error : broadcast.error) || room.error || notice}</p>}
    <footer>{serverMode ? 'Rendu Chromium headless côté serveur → capture canvas + audio scène → FFmpeg → RTMP(S). Fermer cette page ne l’arrête pas.' : 'Capture dans cet onglet → FFmpeg → RTMP(S). Garder cet onglet visible.'}</footer>
  </main>;
}
