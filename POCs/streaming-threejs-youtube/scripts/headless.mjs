import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { PROFILES, validateStart } from '../server/protocol.mjs';
import { streamSettings } from '../server/headless-controller.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
const settings = streamSettings(root);
const args = process.argv.slice(2);
const localRtmp = args.includes('--local-rtmp');
const live = args.includes('--live') || localRtmp;
const demo = args.includes('--demo');
const secondsIndex = args.indexOf('--seconds');
const seconds = secondsIndex < 0 ? (live && !localRtmp ? Infinity : 20) : Number(args[secondsIndex + 1]);
const profile = settings.HEADLESS_PROFILE || '720p';
const port = Number(settings.HEADLESS_PORT || 3091);
if (!(seconds > 0) || (secondsIndex >= 0 && !Number.isFinite(seconds)) || !Object.hasOwn(PROFILES, profile) || !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Utilisez --seconds <durée positive>, HEADLESS_PROFILE=720p ou 1080p, et un port valide.');
}
if (!existsSync('dist/index.html')) throw new Error('Lancez npm run build avant le rendu headless.');
const target = localRtmp
  ? { id: 'youtube', enabled: true, server: 'rtmp://127.0.0.1:19350/live', key: 'poc' }
  : { id: settings.STREAM_PLATFORM || 'youtube', enabled: true, server: settings.STREAM_SERVER || '', key: settings.STREAM_KEY || '' };
// Validate without ever printing a destination URL, key, or page error stack.
validateStart({ type: 'start', mode: live ? 'live' : 'record', profile, targets: [target] });
const base = `http://127.0.0.1:${port}`;
const executablePath = settings.HEADLESS_EXECUTABLE || (process.platform === 'win32' && existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe') ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
let stopping = false;
let browser;
let page;
let relay;
let attempt = 0;
let lastReport;
const emit = message => { if (process.connected) process.send(message, () => {}); };
process.on('message', async message => {
  if (message.type === 'stop') { stopping = true; return; }
  if (!page || page.isClosed()) { if (message.type === 'frame') emit({ type: 'frame', id: message.id }); return; }
  try {
    if (message.type === 'effect') await bounded(page.evaluate(effect => window.pocRenderer?.effect(effect), message.effect));
    if (message.type === 'volume') await bounded(page.evaluate(value => window.pocRenderer?.volume(value), message.value));
    if (message.type === 'frame') {
      const png = await page.locator('canvas').screenshot({ timeout: 5000 });
      emit({ type: 'frame', id: message.id, data: png.toString('base64') });
    }
  } catch { if (message.type === 'frame') emit({ type: 'frame', id: message.id }); }
});
if (args.includes('--managed')) process.on('disconnect', () => { stopping = true; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });
const encodedFrames = stats => Object.values(stats.targets).reduce((total, target) => total + (target.frames || 0), 0);
function bounded(promise, ms = 10000) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Délai dépassé.')), ms); })]).finally(() => clearTimeout(timer));
}

async function cleanup() {
  if (page && !page.isClosed()) {
    try {
      await bounded(page.evaluate(() => window.pocRenderer?.stop()));
      await page.waitForFunction(() => window.pocRenderer?.stats().status === 'idle', null, { timeout: 20000 });
      const stats = await page.evaluate(() => window.pocRenderer.stats());
      if (lastReport) { lastReport.files = stats.files; lastReport.finalTargets = stats.targets; }
    } catch { /* A failed browser/encoder is restarted as one unit. */ }
  }
  if (browser) await bounded(browser.close()).catch(() => {});
  browser = undefined; page = undefined;
  if (relay && relay.exitCode === null) {
    const owned = relay;
    const exited = new Promise(resolve => owned.once('exit', resolve));
    owned.kill();
    await bounded(exited, 3000).catch(() => owned.kill('SIGKILL'));
  }
  relay = undefined;
}

try {
  do {
    let failed = false;
    try {
      attempt++;
      emit({ type: 'status', phase: 'starting', error: '' });
      console.log(`Headless : ${live ? 'RTMP' : 'test MP4'} · ${profile} · tentative ${attempt}. Aucune fenêtre de navigateur.`);
      relay = spawn(process.execPath, ['server/index.mjs', '--serve'], {
        cwd: root, env: { ...settings, PORT: String(port), HEADLESS_CHILD: '1' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
      });
      relay.on('error', () => {});
      const health = await bounded(new Promise((resolve, reject) => {
        relay.once('message', resolve);
        relay.once('exit', () => reject(new Error('Relais arrêté.')));
        relay.once('error', reject);
      }));
      if (!health.ffmpeg || stopping) throw new Error('FFmpeg indisponible ou arrêt demandé.');
      browser = await chromium.launch({
        ...(executablePath ? { executablePath } : { channel: 'chromium' }),
        headless: true, chromiumSandbox: true,
        args: ['--enable-gpu', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
      });
      page = await browser.newPage({ viewport: { width: PROFILES[profile].width, height: PROFILES[profile].height }, deviceScaleFactor: 1 });
      page.setDefaultTimeout(10000);
      // This isolated worker only needs its own local application, never third-party pages.
      await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
      const eventsUrl = new URL('/events', settings.EVENT_SERVER_ORIGIN || 'http://127.0.0.1:3090');
      eventsUrl.protocol = eventsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
      await page.goto(`${base}/?${new URLSearchParams({ renderer: '1', profile, events: eventsUrl.href })}`);
      await page.waitForFunction(() => window.pocRenderer?.stats().ready, null, { timeout: 20000 });
      const graphics = await page.locator('canvas').evaluate(canvas => {
        const gl = canvas.getContext('webgl2');
        const info = gl?.getExtension('WEBGL_debug_renderer_info');
        return { width: canvas.width, height: canvas.height, renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown' };
      });
      await page.evaluate(config => window.pocRenderer.start(config), { mode: live ? 'live' : 'record', targets: live ? [target] : [] });
      await page.waitForFunction(() => {
        const stats = window.pocRenderer.stats();
        return stats.error || Object.values(stats.targets).some(target => target.state === 'error' || (target.frames || 0) > 0);
      }, null, { timeout: 30000 });
      let stats = await page.evaluate(() => window.pocRenderer.stats());
      if (stats.error || Object.values(stats.targets).some(target => target.state === 'error')) throw new Error('Capture ou sortie FFmpeg refusée.');
      const started = Date.now();
      let lastChange = started;
      let renderChange = started;
      let previousEncoded = encodedFrames(stats);
      let previousRendered = stats.framesRendered;
      let demoTick = -1;
      const initialRendered = stats.framesRendered;
      emit({ type: 'status', phase: 'streaming', frames: encodedFrames(stats), renderedFrames: stats.framesRendered, bytes: stats.bytes, seconds: 0, room: stats.room });
      console.log(`Flux encodé. Canvas ${graphics.width}×${graphics.height}. Rendu : ${graphics.renderer}`);
      await mkdir('artifacts', { recursive: true });
      await page.locator('canvas').screenshot({ path: 'artifacts/headless-canvas.png' });
      while (!stopping && (Date.now() - started) / 1000 < seconds) {
        const age = (Date.now() - started) / 1000;
        if (demo && Math.floor(age / 10) !== demoTick) {
          demoTick = Math.floor(age / 10);
          await bounded(page.evaluate(tick => window.pocRenderer.effect(tick % 2 ? 'win' : 'ball'), demoTick));
        }
        await delay(1000);
        stats = await bounded(page.evaluate(() => window.pocRenderer.stats()));
        if (relay.exitCode !== null || stats.error || stats.status !== 'streaming' || Object.values(stats.targets).some(target => target.state === 'error')) throw new Error('Capture, relais ou destination interrompue.');
        const encoded = encodedFrames(stats);
        emit({ type: 'status', phase: 'streaming', frames: encoded, renderedFrames: stats.framesRendered, bytes: stats.bytes, seconds: Math.floor((Date.now() - started) / 1000), room: stats.room });
        if (!stats.room.connected) throw new Error('Serveur d’événements déconnecté.');
        if (encoded > previousEncoded) { previousEncoded = encoded; lastChange = Date.now(); }
        if (stats.framesRendered > previousRendered) { previousRendered = stats.framesRendered; renderChange = Date.now(); }
        if (Date.now() - lastChange > 20000 || Date.now() - renderChange > 10000) throw new Error('Plus de nouvelles images : redémarrage du rendu.');
      }
      const duration = (Date.now() - started) / 1000;
      lastReport = { mode: live ? 'live' : 'record', headless: true, attempt, graphics, seconds: duration,
        renderedFrames: stats.framesRendered - initialRendered, renderedFps: Number(((stats.framesRendered - initialRendered) / duration).toFixed(1)),
        encodedFrames: encodedFrames(stats), bytes: stats.bytes };
    } catch (error) {
      failed = true;
      // Browser launch errors can include environment/arguments; keep logs credential-free.
      console.error('Échec du worker. Vérifiez Chrome/Chromium, WebGL, FFmpeg et la configuration RTMP.');
      if (!live || seconds !== Infinity) process.exitCode = 1;
      emit({ type: 'status', phase: live && seconds === Infinity ? 'restarting' : 'error', error: 'Worker interrompu : vérifiez Chromium, FFmpeg et la destination.' });
    } finally { await cleanup(); }
    if (lastReport) {
      emit({ type: 'status', phase: 'idle', files: lastReport.files || [] });
      await writeFile('artifacts/headless-report.json', JSON.stringify(lastReport, null, 2));
      console.log(`Rapport : artifacts/headless-report.json · ${lastReport.renderedFps} fps rendues · ${lastReport.encodedFrames} images encodées.`);
      for (const file of lastReport.files || []) console.log(`Fichier : ${file.slice(1)}`);
      lastReport = undefined;
    }
    if (!failed || !live || seconds !== Infinity || stopping) break;
    console.log('Nouvelle tentative dans 5 secondes.');
    await delay(5000);
  } while (!stopping);
} finally {
  await cleanup();
  // A managed child's IPC listener otherwise keeps Node alive after recording stops.
  if (process.connected) process.disconnect();
}
