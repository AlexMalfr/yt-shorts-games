import { createServer } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { validateStart, encoderArgs, PROFILES } from './protocol.mjs';
import { createHeadlessController } from './headless-controller.mjs';
import { createEventHub } from './events.mjs';
import { createYouTubeController } from './youtube.mjs';

if (existsSync('.env')) process.loadEnvFile('.env');
const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.PORT || 3090);
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const ffmpegReady = spawnSync(ffmpeg, ['-version'], { stdio: 'ignore', timeout: 5000 }).status === 0;
const recordings = path.join(root, 'recordings');
await mkdir(recordings, { recursive: true });
const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, 'http://127.0.0.1:5190', 'http://localhost:5190', process.env.APP_ORIGIN].filter(Boolean));
const allowedHosts = new Set([...origins].map(origin => new URL(origin).host));
let active = null;
const serving = process.argv.includes('--serve');
const headless = createHeadlessController(root, `http://127.0.0.1:${port}`);
const youtube = createYouTubeController(root);
let startingHeadless = false;
let youtubeManaged = false;
function headlessState() {
  const state = headless.publicState();
  const yt = youtube.publicState();
  return { ...state, youtube: yt, youtubeManaged,
    watchUrl: yt.connected ? yt.broadcast?.watchUrl : state.watchUrl };
}
const eventHub = createEventHub();
const eventOrigins = new Set([...origins, 'http://127.0.0.1:3091', 'http://localhost:3091', process.env.EVENT_RENDER_ORIGIN].filter(Boolean));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.mp4': 'video/mp4' };

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (!allowedHosts.has(req.headers.host) || (req.headers.origin && !origins.has(req.headers.origin))) { res.writeHead(403).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/youtube' && req.method === 'GET' && process.env.HEADLESS_CHILD !== '1') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(await youtube.refresh())); return;
  }
  if (url.pathname.startsWith('/api/headless')) {
    if (process.env.HEADLESS_CHILD === '1') { res.writeHead(404).end(); return; }
    try {
      if (url.pathname === '/api/headless/frame' && req.method === 'GET') {
        const png = await headless.frame();
        res.writeHead(200, { 'Content-Type': 'image/png' }).end(png); return;
      }
      let result;
      if (req.method === 'GET' && url.pathname === '/api/headless') {
        await youtube.refresh(); result = headlessState();
      }
      else if (req.method === 'POST' && origins.has(req.headers.origin) && req.headers['content-type']?.startsWith('application/json')) {
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 8192) throw new Error('Requête trop volumineuse.'); }
        const message = JSON.parse(body || '{}');
        if (url.pathname === '/api/headless/start') {
          if (active || startingHeadless || headless.busy()) throw new Error('Un rendu est déjà actif ou en préparation.');
          if (!Object.hasOwn(PROFILES, message.profile)) throw new Error('Profil vidéo invalide.');
          startingHeadless = true;
          try {
            if (message.mode === 'live' && message.useYouTubeAPI === true) {
              const target = await youtube.ensureBroadcast();
              headless.start({ ...message, useSaved: false, target });
              youtubeManaged = true;
            } else { headless.start(message); youtubeManaged = false; }
            result = headlessState();
          } finally { startingHeadless = false; }
        } else if (url.pathname === '/api/headless/stop') { headless.stop(); result = headlessState(); }
        else if (url.pathname === '/api/headless/command') {
          if (message.type === 'effect' && ['ball', 'drop', 'win', 'clear'].includes(message.effect)) headless.command(message);
          else if (message.type === 'volume' && Number.isFinite(message.value) && message.value >= 0 && message.value <= 1) headless.command(message);
          else throw new Error('Commande invalide.');
          result = { ok: true };
        } else { res.writeHead(404).end(); return; }
      } else { res.writeHead(403).end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
    } catch (error) {
      // Never return JSON parser excerpts (the body may contain a stream key).
      const message = error instanceof SyntaxError ? 'JSON invalide.' : error.message;
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: message }));
    }
    return;
  }
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  if (url.pathname === '/api/health') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, ffmpeg: ffmpegReady, busy: Boolean(active), protocol: 1 }));
    return;
  }
  let file;
  if (/^\/recordings\/session-[a-zA-Z0-9-]+\.mp4$/.test(url.pathname)) file = path.join(recordings, path.basename(url.pathname));
  else if (serving) {
    try {
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const candidate = path.resolve(root, 'dist', relative || 'index.html');
      if (!candidate.startsWith(path.join(root, 'dist') + path.sep)) { res.writeHead(403).end(); return; }
      file = existsSync(candidate) ? candidate : path.join(root, 'dist', 'index.html');
    } catch { res.writeHead(400).end(); return; }
  }
  if (!file) { res.writeHead(404).end(); return; }
  try {
    const info = await stat(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Content-Length': info.size });
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch { res.writeHead(404).end(); }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false });
server.on('upgrade', (req, socket, head) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/events') {
    if (!allowedHosts.has(req.headers.host) || !eventOrigins.has(req.headers.origin)) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    eventHub.wss.handleUpgrade(req, socket, head, ws => eventHub.wss.emit('connection', ws, req));
    return;
  }
  if (req.url !== '/stream' || !allowedHosts.has(req.headers.host) || !origins.has(req.headers.origin)) {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return;
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
});

wss.on('connection', ws => {
  let session;
  let idleTimer = setTimeout(() => ws.close(1008, 'Start timeout'), 10000);
  const send = value => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value)); };
  const fail = message => send({ type: 'error', message });

  function finish() {
    if (!session || session.ending) return;
    session.ending = true;
    clearTimeout(idleTimer);
    for (const worker of session.workers) if (!worker.closed) {
      worker.child.stdin.end();
      worker.timer = setTimeout(() => { worker.forced = true; worker.child.kill('SIGKILL'); }, 12000);
    }
    maybeDone();
  }
  function maybeDone() {
    if (!session || !session.workers.every(worker => worker.closed)) return;
    const files = session.workers.filter(w => w.file && w.success).map(w => `/recordings/${path.basename(w.file)}`);
    if (active === session) active = null;
    send({ type: 'stopped', files });
    ws.close(1000, 'Finished');
  }

  ws.on('message', (data, binary) => {
    if (binary) {
      if (!session || session.ending) return;
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { fail('Capture interrompue : aucun média reçu depuis 15 secondes.'); finish(); }, 15000);
      for (const worker of session.workers) {
        if (worker.closed || worker.child.stdin.destroyed) continue;
        // WebM is a continuous container: dropping individual chunks corrupts it.
        if (worker.child.stdin.writableLength > 8 * 1024 * 1024) {
          worker.overloaded = true;
          send({ type: 'target', id: worker.id, state: 'error', message: 'Encodeur saturé : destination arrêtée. Réduisez la résolution.' });
          worker.child.kill('SIGKILL');
        } else worker.child.stdin.write(data, () => {});
      }
      return;
    }
    let message;
    try { message = JSON.parse(data.toString()); } catch { fail('Message invalide.'); return; }
    if (message.type === 'stop') { finish(); return; }
    if (message.type !== 'start' || session) { fail('Session déjà démarrée ou commande inconnue.'); return; }
    if (active || headless.busy()) { fail('Un autre rendu utilise déjà le relais.'); ws.close(1008); return; }
    if (!ffmpegReady) { fail('FFmpeg absent. Installez-le ou définissez FFMPEG_PATH.'); ws.close(1011); return; }
    let config;
    try { config = validateStart(message); } catch (error) { fail(error.message); ws.close(1008); return; }
    clearTimeout(idleTimer);
    session = { workers: [], ending: false };
    active = session;
    for (const target of config.targets) {
      const file = config.mode === 'record' ? path.join(recordings, `session-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.mp4`) : null;
      const child = spawn(ffmpeg, encoderArgs(config.profile, target, file), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      const worker = { child, id: target.id, file, closed: false, success: false, frames: 0, progress: '' };
      session.workers.push(worker);
      // FFmpeg stderr may contain the entire destination URL, including the key.
      // Consume it without returning it to the browser or writing it to disk/logs.
      child.stderr.resume();
      child.stdin.on('error', () => {});
      child.stdout.on('data', buffer => {
        worker.progress += buffer.toString();
        let end;
        while ((end = worker.progress.indexOf('\n')) >= 0) {
          const line = worker.progress.slice(0, end).trim();
          worker.progress = worker.progress.slice(end + 1);
          if (line.startsWith('frame=')) {
            worker.frames = Number(line.slice(6));
            if (worker.frames > 0) send({ type: 'target', id: worker.id, state: 'encoding', frames: worker.frames });
          }
        }
      });
      child.on('error', () => { send({ type: 'target', id: worker.id, state: 'error', message: 'Impossible de lancer FFmpeg.' }); });
      child.on('close', code => {
        worker.closed = true;
        clearTimeout(worker.timer);
        worker.success = code === 0 && worker.frames > 0 && !worker.forced && !worker.overloaded;
        send({ type: 'target', id: worker.id, state: worker.success ? 'done' : 'error', frames: worker.frames,
          message: worker.success ? undefined : 'Sortie interrompue. Vérifiez le serveur, la clé, l’accès encodeur ou la charge CPU.' });
        maybeDone();
      });
    }
    idleTimer = setTimeout(() => { fail('Aucun média reçu.'); finish(); }, 15000);
    send({ type: 'ready' });
  });
  ws.on('error', finish);
  ws.on('close', () => { clearTimeout(idleTimer); finish(); });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`\n  Vertical relay → http://127.0.0.1:${port}`);
  console.log(`  FFmpeg ${ffmpegReady ? 'disponible' : 'ABSENT (définir FFMPEG_PATH)'}. ${serving ? 'Interface de production activée.' : 'Lancez Vite pour ouvrir le studio.'}\n`);
  process.send?.({ type: 'ready', ffmpeg: ffmpegReady });
});
function shutdown() {
  headless.stop();
  eventHub.close();
  for (const worker of active?.workers || []) worker.child.kill('SIGKILL');
  for (const ws of wss.clients) ws.terminate();
  server.close(() => process.exit());
  setTimeout(() => process.exit(), 1000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
