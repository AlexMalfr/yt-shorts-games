import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { validateStart } from './protocol.mjs';

export function streamSettings(root) {
  let saved = {};
  try { saved = parseEnv(readFileSync(path.join(root, '.env.stream.local'), 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { ...saved, ...process.env };
}

/** Owns a server-side renderer; browser navigation never controls its lifetime. */
export function createHeadlessController(root, eventOrigin = 'http://127.0.0.1:3090') {
  let child;
  let state = { state: 'idle', mode: 'record', profile: '720p', frames: 0, renderedFrames: 0, bytes: 0, seconds: 0, files: [], error: '' };
  let killTimer;
  let frameRequest;
  const busy = () => Boolean(child);
  function publicState() {
    const saved = streamSettings(root);
    let watchUrl;
    try { const url = new URL(saved.WATCH_URL); if (url.protocol === 'https:' && ['youtube.com', 'www.youtube.com', 'youtu.be'].includes(url.hostname)) watchUrl = url.href; } catch {}
    return { ...state, busy: busy(), configured: Boolean(saved.STREAM_KEY && saved.STREAM_SERVER), watchUrl };
  }
  function start(body) {
    if (child) throw new Error('Un rendu headless est déjà actif.');
    const saved = streamSettings(root);
    const target = body.useSaved
      ? { id: saved.STREAM_PLATFORM || 'youtube', server: saved.STREAM_SERVER || '', key: saved.STREAM_KEY || '' }
      : body.target;
    validateStart({ type: 'start', mode: body.mode, profile: body.profile, targets: [target] });
    const args = ['scripts/headless.mjs', '--managed', ...(body.mode === 'live' ? ['--live'] : [])];
    if (body.mode === 'record') args.push('--seconds', '86400'); // Explicit stop from the page; one-day safety cap for local test files.
    state = { state: 'starting', mode: body.mode, profile: body.profile, frames: 0, renderedFrames: 0, bytes: 0, seconds: 0, sceneVolume: 0.65, files: [], error: '' };
    child = spawn(process.execPath, args, {
      cwd: root, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...saved, HEADLESS_PORT: String(process.env.HEADLESS_PORT || 3091), HEADLESS_PROFILE: body.profile,
        EVENT_SERVER_ORIGIN: eventOrigin,
        ...(body.mode === 'live' ? { STREAM_PLATFORM: target.id, STREAM_SERVER: target.server, STREAM_KEY: target.key } : {}) },
    });
    const owned = child;
    owned.on('message', message => {
      if (message.type === 'status') {
        const { phase, frames, renderedFrames, bytes, seconds, files, error, room } = message;
        state = { ...state, ...(state.state === 'stopping' ? {} : { state: phase }),
          ...(Number.isFinite(frames) ? { frames } : {}), ...(Number.isFinite(renderedFrames) ? { renderedFrames } : {}),
          ...(Number.isFinite(bytes) ? { bytes } : {}), ...(Number.isFinite(seconds) ? { seconds } : {}),
          ...(Array.isArray(files) ? { files } : {}), ...(typeof error === 'string' ? { error } : {}), ...(room ? { room } : {}) };
      }
      if (message.type === 'frame' && frameRequest?.id === message.id) {
        clearTimeout(frameRequest.timer);
        message.data ? frameRequest.resolve(Buffer.from(message.data, 'base64')) : frameRequest.reject(new Error('Aperçu indisponible.'));
        frameRequest = undefined;
      }
    });
    owned.on('error', () => { state = { ...state, state: 'error', error: 'Impossible de lancer le worker headless.' }; });
    owned.on('exit', code => {
      clearTimeout(killTimer);
      frameRequest?.reject(new Error('Worker arrêté.'));
      if (frameRequest) clearTimeout(frameRequest.timer);
      frameRequest = undefined;
      if (child === owned) {
        child = undefined;
        state = { ...state, state: code === 0 ? 'idle' : 'error', error: code === 0 ? state.error : 'Worker arrêté après une erreur. Vérifiez Chromium, FFmpeg et le build.' };
      }
    });
    return publicState();
  }
  function command(message) {
    if (!child?.connected) throw new Error('Aucun rendu headless actif.');
    if (message.type === 'volume') state.sceneVolume = message.value;
    child.send(message, () => {});
  }
  function stop() {
    if (!child) return publicState();
    state.state = 'stopping';
    command({ type: 'stop' });
    clearTimeout(killTimer);
    const owned = child;
    killTimer = setTimeout(() => { if (child === owned) owned.kill('SIGKILL'); }, 35000);
    return publicState();
  }
  function frame() {
    if (frameRequest) return frameRequest.promise;
    const id = randomUUID();
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    const timer = setTimeout(() => { if (frameRequest?.id === id) frameRequest = undefined; reject(new Error('Aperçu trop lent.')); }, 8000);
    frameRequest = { id, promise, resolve, reject, timer };
    try { command({ type: 'frame', id }); } catch (error) { clearTimeout(timer); frameRequest = undefined; reject(error); }
    return promise;
  }
  return { busy, publicState, start, stop, frame, command };
}
