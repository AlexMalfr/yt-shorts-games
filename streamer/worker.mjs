import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { openCapture } from './capture.mjs'

const pollInterval = 2_000
const retryInterval = 5_000
const encoderTimeout = 20_000
const configTimeout = 15_000
const backend = new URL(process.env.STREAM_API_URL || 'http://127.0.0.1:8000')
const pageUrl = new URL(process.env.STREAM_PAGE_URL || 'http://localhost:5173/stream')
const token = process.env.STREAMER_TOKEN
if (!token || !['http:', 'https:'].includes(backend.protocol) || !['http:', 'https:'].includes(pageUrl.protocol)) {
  console.error('STREAMER_TOKEN et des URL HTTP(S) valides sont requis.')
  process.exit(1)
}

const shutdown = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => shutdown.abort())
}

async function workerApi(path, body) {
  const response = await fetch(new URL('/internal/streamer/' + path, backend), {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(3_000)]),
  })
  if (!response.ok) throw new Error('Service de configuration indisponible.')
  return response.status === 204 ? undefined : response.json()
}

function encoder(target) {
  const url = target.server_url.replace(/\/+$/, '') + '/' + target.stream_key
  const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    '-fflags', '+genpts', '-probesize', '1000000', '-analyzeduration', '1000000',
    '-f', 'webm', '-i', 'pipe:0', '-map', '0:v:0', '-map', '0:a:0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-pix_fmt', 'yuv420p', '-r', '30', '-g', '60', '-sc_threshold', '0',
    '-b:v', '4500k', '-minrate', '4500k', '-maxrate', '4500k', '-bufsize', '9000k', '-nal-hrd', 'cbr',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
    '-af', 'aresample=async=1:first_pts=0',
    '-progress', 'pipe:1', '-stats_period', '1',
    '-rw_timeout', '15000000', '-flvflags', 'no_duration_filesize', '-f', 'flv', url,
  ], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
  const output = {
    id: randomUUID(), target, child,
    frame: 0, lastProgress: Date.now(), failed: false,
  }
  const fail = () => { output.failed = true }
  child.on('error', fail)
  child.on('exit', fail)
  child.stdin.on('error', fail)
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (!line.startsWith('frame=')) return
    const frame = Number(line.slice(6))
    if (frame > output.frame) {
      output.frame = frame
      output.lastProgress = Date.now()
    }
  })
  return output
}

const outputs = new Map()
const inputs = new Map()
const retries = new Map()
let capture
let lastConfig = Date.now()
let configAvailable = true

async function writeChunk(id, chunk) {
  const output = inputs.get(id)
  if (output && !output.failed) {
    await new Promise((resolve) => {
      output.child.stdin.write(chunk, (error) => {
        if (error) output.failed = true
        resolve()
      })
    })
  }
}

function captureFailed(id) {
  const output = inputs.get(id)
  if (output) output.failed = true
}

async function stopEncoder(platform) {
  const output = outputs.get(platform)
  outputs.delete(platform)
  inputs.delete(output.id)
  output.child.stdin.destroy()
  output.child.kill('SIGKILL')
  if (capture?.usable) await capture.stop(output.id).catch(() => {})
}

async function closeCapture() {
  await Promise.all([...outputs.keys()].map(stopEncoder))
  await capture?.close().catch(() => {})
  capture = undefined
}

async function applyTargets(targets) {
  if (!targets.length || (capture && !capture.usable)) await closeCapture()
  const desired = new Map(targets.map((target) => [target.platform, target]))
  for (const [platform, output] of outputs) {
    const next = desired.get(platform)
    const changed = !next || next.server_url !== output.target.server_url || next.stream_key !== output.target.stream_key
    const stalled = output.failed || Date.now() - output.lastProgress > encoderTimeout
    if (changed || stalled) {
      await stopEncoder(platform)
      if (!changed) retries.set(platform, Date.now() + retryInterval)
    }
  }
  for (const platform of retries.keys()) {
    if (!desired.has(platform)) retries.delete(platform)
  }
  const pending = targets.filter(({ platform }) =>
    !outputs.has(platform) && (retries.get(platform) ?? 0) <= Date.now())
  if (!pending.length) return

  if (!capture) {
    try {
      capture = await openCapture(pageUrl.href, writeChunk, captureFailed)
    } catch {
      console.error('Page de diffusion indisponible. Nouvelle tentative prévue.')
      for (const { platform } of pending) retries.set(platform, Date.now() + retryInterval)
      return
    }
  }
  for (const target of pending) {
    if (shutdown.signal.aborted) break
    const output = encoder(target)
    outputs.set(target.platform, output)
    inputs.set(output.id, output)
    retries.delete(target.platform)
    try {
      await capture.start(output.id)
    } catch {
      await stopEncoder(target.platform)
      retries.set(target.platform, Date.now() + retryInterval)
    }
  }
}

console.log('Service de diffusion démarré.')
try {
  while (!shutdown.signal.aborted) {
    let targets
    try {
      targets = await workerApi('destinations')
      lastConfig = Date.now()
      configAvailable = true
    } catch {
      if (configAvailable && !shutdown.signal.aborted) console.error('Configuration du backend indisponible.')
      configAvailable = false
      if (Date.now() - lastConfig > configTimeout) await closeCapture()
    }
    if (targets && !shutdown.signal.aborted) {
      await applyTargets(targets)
      const states = Object.fromEntries(targets.map(({ platform }) => {
        const output = outputs.get(platform)
        const state = !output || output.failed ? 'retrying' : (output.frame ? 'encoding' : 'starting')
        return [platform, state]
      }))
      await workerApi('status', states).catch(() => {})
    }
    await delay(pollInterval, undefined, { signal: shutdown.signal }).catch(() => {})
  }
} finally {
  await closeCapture()
}
