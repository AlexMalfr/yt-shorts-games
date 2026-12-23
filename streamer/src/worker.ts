import { type ChildProcessByStdio, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import { type CaptureSession, openCapture } from './capture.js'

type StreamPlatform = 'youtube' | 'tiktok'
type EncoderState = 'starting' | 'encoding' | 'retrying'

interface WorkerDestination {
  platform: StreamPlatform
  server_url: string
  stream_key: string
}

interface EncoderOutput {
  id: string
  target: WorkerDestination
  child: ChildProcessByStdio<Writable, Readable, null>
  frame: number
  lastProgress: number
  failed: boolean
}

const POLL_INTERVAL = 2_000
const RETRY_INTERVAL = 5_000
const ENCODER_TIMEOUT = 20_000
const CONFIG_TIMEOUT = 15_000
const ALLOWED_PRESETS = new Set([
  'ultrafast',
  'superfast',
  'veryfast',
  'faster',
  'fast',
  'medium',
  'slow',
  'slower',
  'veryslow',
])

function parseFps(raw: string | undefined): number {
  if (!raw) return 30
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 120) {
    throw new Error('STREAM_FPS doit être un entier entre 1 et 120.')
  }
  return parsed
}

function parseBitrate(raw: string | undefined): { bitrate: string; bufsize: string } {
  const value = raw?.trim() || '4500k'
  const match = /^([1-9]\d*)([kKmM]?)$/.exec(value)
  if (!match) {
    throw new Error('STREAM_BITRATE doit être de la forme <nombre>[k|M] (ex. 4500k).')
  }
  const amount = Number(match[1])
  const unit = match[2] ?? ''
  return { bitrate: `${amount}${unit}`, bufsize: `${amount * 2}${unit}` }
}

function parsePreset(raw: string | undefined): string {
  const value = raw?.trim() || 'veryfast'
  if (!ALLOWED_PRESETS.has(value)) {
    throw new Error(`STREAM_PRESET invalide : ${value}.`)
  }
  return value
}

const STREAM_FPS = parseFps(process.env['STREAM_FPS'])
const STREAM_GOP = String(STREAM_FPS * 2)
const { bitrate: STREAM_BITRATE, bufsize: STREAM_BUFSIZE } = parseBitrate(process.env['STREAM_BITRATE'])
const STREAM_PRESET = parsePreset(process.env['STREAM_PRESET'])

const backend = new URL(process.env['STREAM_API_URL'] || 'http://127.0.0.1:8000')
const pageUrl = new URL(process.env['STREAM_PAGE_URL'] || 'http://localhost:5173/stream')
const rawToken = process.env['STREAMER_TOKEN']
if (!rawToken || !['http:', 'https:'].includes(backend.protocol) || !['http:', 'https:'].includes(pageUrl.protocol)) {
  console.error('STREAMER_TOKEN et des URL HTTP(S) valides sont requis.')
  process.exit(1)
}
const token: string = rawToken

const shutdown = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => shutdown.abort())
}

function isStreamPlatform(value: unknown): value is StreamPlatform {
  return value === 'youtube' || value === 'tiktok'
}

function isWorkerDestination(value: unknown): value is WorkerDestination {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    isStreamPlatform(record['platform']) &&
    typeof record['server_url'] === 'string' &&
    typeof record['stream_key'] === 'string'
  )
}

async function requestWorkerApi(path: string, body?: unknown): Promise<Response> {
  const init: RequestInit = {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    redirect: 'error',
    signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(3_000)]),
  }
  if (body !== undefined) {
    init.body = JSON.stringify(body)
  }
  const response = await fetch(new URL(`/internal/streamer/${path}`, backend), init)
  if (!response.ok) throw new Error('Service de configuration indisponible.')
  return response
}

async function fetchDestinations(): Promise<WorkerDestination[]> {
  const response = await requestWorkerApi('destinations')
  const payload: unknown = await response.json()
  if (!Array.isArray(payload) || !payload.every(isWorkerDestination)) {
    throw new Error('Réponse de destinations invalide.')
  }
  return payload
}

async function reportStatus(states: Partial<Record<StreamPlatform, EncoderState>>): Promise<void> {
  await requestWorkerApi('status', states)
}

function encoder(target: WorkerDestination): EncoderOutput {
  const url = `${target.server_url.replace(/\/+$/, '')}/${target.stream_key}`
  const child = spawn(
    process.env['FFMPEG_PATH'] || 'ffmpeg',
    [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-fflags',
      '+genpts',
      '-probesize',
      '1000000',
      '-analyzeduration',
      '1000000',
      '-f',
      'webm',
      '-i',
      'pipe:0',
      '-map',
      '0:v:0',
      '-map',
      '0:a:0',
      '-c:v',
      'libx264',
      '-preset',
      STREAM_PRESET,
      '-tune',
      'zerolatency',
      '-pix_fmt',
      'yuv420p',
      '-fps_mode',
      'cfr',
      '-r',
      String(STREAM_FPS),
      '-g',
      STREAM_GOP,
      '-keyint_min',
      STREAM_GOP,
      '-force_key_frames',
      'expr:gte(t,n_forced*2)',
      '-sc_threshold',
      '0',
      '-b:v',
      STREAM_BITRATE,
      '-minrate',
      STREAM_BITRATE,
      '-maxrate',
      STREAM_BITRATE,
      '-bufsize',
      STREAM_BUFSIZE,
      '-nal-hrd',
      'cbr',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-af',
      'aresample=async=1:first_pts=0',
      '-progress',
      'pipe:1',
      '-stats_period',
      '1',
      '-rw_timeout',
      '15000000',
      '-flvflags',
      'no_duration_filesize',
      '-f',
      'flv',
      url,
    ],
    {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    },
  )
  const output: EncoderOutput = {
    id: randomUUID(),
    target,
    child,
    frame: 0,
    lastProgress: Date.now(),
    failed: false,
  }
  const fail = () => {
    output.failed = true
  }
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

const outputs = new Map<StreamPlatform, EncoderOutput>()
const inputs = new Map<string, EncoderOutput>()
const retries = new Map<StreamPlatform, number>()
let capture: CaptureSession | undefined
let lastConfig = Date.now()
let configAvailable = true

async function writeChunk(id: string, chunk: Buffer): Promise<void> {
  const output = inputs.get(id)
  if (output && !output.failed) {
    await new Promise<void>((resolve) => {
      output.child.stdin.write(chunk, (error) => {
        if (error) output.failed = true
        resolve()
      })
    })
  }
}

function captureFailed(id: string): void {
  const output = inputs.get(id)
  if (output) output.failed = true
}

async function stopEncoder(platform: StreamPlatform): Promise<void> {
  const output = outputs.get(platform)
  if (!output) return
  outputs.delete(platform)
  inputs.delete(output.id)
  output.child.stdin.destroy()
  output.child.kill('SIGKILL')
  if (capture?.usable) await capture.stop(output.id).catch(() => {})
}

async function closeCapture(): Promise<void> {
  await Promise.all([...outputs.keys()].map(stopEncoder))
  await capture?.close().catch(() => {})
  capture = undefined
}

async function startTarget(activeCapture: CaptureSession, target: WorkerDestination): Promise<void> {
  if (shutdown.signal.aborted) return
  const output = encoder(target)
  outputs.set(target.platform, output)
  inputs.set(output.id, output)
  retries.delete(target.platform)
  try {
    await activeCapture.start(output.id)
  } catch {
    await stopEncoder(target.platform)
    retries.set(target.platform, Date.now() + RETRY_INTERVAL)
  }
}

async function applyTargets(targets: WorkerDestination[]): Promise<void> {
  if (!targets.length || (capture && !capture.usable)) await closeCapture()
  const desired = new Map(targets.map((target) => [target.platform, target]))
  const stops: Array<Promise<void>> = []
  for (const [platform, output] of outputs) {
    const next = desired.get(platform)
    const changed =
      !next || next.server_url !== output.target.server_url || next.stream_key !== output.target.stream_key
    const stalled = output.failed || Date.now() - output.lastProgress > ENCODER_TIMEOUT
    if (changed || stalled) {
      stops.push(
        stopEncoder(platform).then(() => {
          if (!changed) retries.set(platform, Date.now() + RETRY_INTERVAL)
          return undefined
        }),
      )
    }
  }
  if (stops.length) {
    await Promise.all(stops)
  }
  for (const platform of retries.keys()) {
    if (!desired.has(platform)) retries.delete(platform)
  }
  const pending = targets.filter(
    ({ platform }) => !outputs.has(platform) && (retries.get(platform) ?? 0) <= Date.now(),
  )
  if (!pending.length) return

  if (!capture) {
    try {
      capture = await openCapture(pageUrl.href, writeChunk, captureFailed, STREAM_FPS)
    } catch {
      console.error('Page de diffusion indisponible. Nouvelle tentative prévue.')
      for (const { platform } of pending) retries.set(platform, Date.now() + RETRY_INTERVAL)
      return
    }
  }
  const activeCapture = capture
  await Promise.all(pending.map((target) => startTarget(activeCapture, target)))
}

async function pollOnce(): Promise<void> {
  let targets: WorkerDestination[] | undefined
  try {
    targets = await fetchDestinations()
    lastConfig = Date.now()
    configAvailable = true
  } catch {
    if (configAvailable && !shutdown.signal.aborted) console.error('Configuration du backend indisponible.')
    configAvailable = false
    if (Date.now() - lastConfig > CONFIG_TIMEOUT) await closeCapture()
  }
  if (targets && !shutdown.signal.aborted) {
    await applyTargets(targets)
    const states = Object.fromEntries(
      targets.map(({ platform }): [StreamPlatform, EncoderState] => {
        const output = outputs.get(platform)
        const state: EncoderState = !output || output.failed ? 'retrying' : output.frame ? 'encoding' : 'starting'
        return [platform, state]
      }),
    ) as Partial<Record<StreamPlatform, EncoderState>>
    await reportStatus(states).catch(() => {})
  }
}

console.log('Service de diffusion démarré.')
try {
  let activePoll: Promise<void> | undefined
  await new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = () => {
      clearTimeout(timer)
      void (activePoll ?? Promise.resolve()).finally(resolve)
    }
    if (shutdown.signal.aborted) {
      resolve()
      return
    }
    shutdown.signal.addEventListener('abort', finish, { once: true })

    const tick = () => {
      activePoll = pollOnce().finally(() => {
        activePoll = undefined
        if (shutdown.signal.aborted) {
          resolve()
          return
        }
        timer = setTimeout(tick, POLL_INTERVAL)
      })
    }
    tick()
  })
} finally {
  await closeCapture()
}
