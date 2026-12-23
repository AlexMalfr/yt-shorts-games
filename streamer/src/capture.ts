import { chromium, type LaunchOptions } from 'playwright'

const VIEWPORT = { width: 1080, height: 1920 }

export interface CaptureSession {
  readonly usable: boolean
  start(id: string): Promise<void>
  stop(id: string): Promise<void>
  close(): Promise<void>
}

interface BroadcastCaptureController {
  start(id: string): void
  stop(id: string): void
}

declare global {
  interface Window {
    broadcastCapture?: BroadcastCaptureController
    writeBroadcastChunk?: (id: string, chunk: string) => Promise<void>
    broadcastCaptureFailed?: (id: string) => Promise<void>
  }
}

export async function openCapture(
  url: string,
  onChunk: (id: string, chunk: Buffer) => Promise<void> | void,
  onFailure: (id: string) => void,
  fps = 30,
): Promise<CaptureSession> {
  const chromiumSandbox = process.env['STREAM_CHROMIUM_SANDBOX'] !== 'false'
  const launchOptions: LaunchOptions = {
    chromiumSandbox,
    args: ['--autoplay-policy=no-user-gesture-required'],
  }
  const executablePath = process.env['STREAM_CHROMIUM_PATH']
  if (executablePath) {
    launchOptions.executablePath = executablePath
  }
  const browser = await chromium.launch(launchOptions)

  try {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    let usable = true
    page.on('crash', () => {
      usable = false
    })
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) usable = false
    })
    await page.exposeBinding('writeBroadcastChunk', ({ frame }, id: unknown, chunk: unknown) => {
      if (frame === page.mainFrame() && typeof id === 'string' && typeof chunk === 'string') {
        return onChunk(id, Buffer.from(chunk, 'base64'))
      }
      return undefined
    })
    await page.exposeBinding('broadcastCaptureFailed', ({ frame }, id: unknown) => {
      if (frame === page.mainFrame() && typeof id === 'string') {
        onFailure(id)
      }
    })
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 10_000 })
    if (!response?.ok()) throw new Error('Page de rendu indisponible.')
    await page.locator('canvas[data-stream-canvas]').waitFor({ timeout: 10_000 })

    await page.evaluate(({ width, height, targetFps }) => {
      const canvas = document.querySelector('canvas[data-stream-canvas]')
      if (!(canvas instanceof HTMLCanvasElement) || canvas.width !== width || canvas.height !== height) {
        throw new Error('Canvas de diffusion invalide.')
      }
      const audio = new AudioContext()
      const destination = audio.createMediaStreamDestination()
      const silence = audio.createConstantSource()
      silence.offset.value = 0
      silence.connect(destination)
      silence.start()
      void audio.resume().catch(() => {})
      window.dispatchEvent(
        new CustomEvent('broadcastaudio', {
          detail: { context: audio, destination },
        }),
      )
      const stream = new MediaStream([
        ...canvas.captureStream(targetFps).getVideoTracks(),
        ...destination.stream.getAudioTracks(),
      ])
      const recorders = new Map<string, MediaRecorder>()

      window.broadcastCapture = {
        start(id: string) {
          const recorder = new MediaRecorder(stream, {
            mimeType: 'video/webm;codecs=vp8,opus',
            videoBitsPerSecond: 6_000_000,
          })
          let pending = 0
          let queue = Promise.resolve()
          const fail = () => {
            if (recorders.has(id)) void window.broadcastCaptureFailed?.(id).catch(() => {})
          }
          recorder.addEventListener('dataavailable', ({ data }) => {
            if (!data.size || !recorders.has(id)) return
            if (pending >= 12) {
              fail()
              return
            }
            pending++
            queue = queue
              .then(async () => {
                if (!recorders.has(id)) return undefined
                const encoded = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader()
                  reader.addEventListener('error', () => reject(reader.error ?? new Error('FileReader error')))
                  reader.addEventListener('load', () => {
                    if (typeof reader.result !== 'string') {
                      reject(new Error('Unexpected FileReader result'))
                      return
                    }
                    // A WebM MIME type can contain a codec list with commas.
                    resolve(reader.result.slice(reader.result.lastIndexOf(',') + 1))
                  })
                  reader.readAsDataURL(data)
                })
                await window.writeBroadcastChunk?.(id, encoded)
                return undefined
              })
              .catch(fail)
              .finally(() => {
                pending--
              })
          })
          recorder.addEventListener('error', fail)
          recorder.start(250)
          recorders.set(id, recorder)
        },
        stop(id: string) {
          const recorder = recorders.get(id)
          recorders.delete(id)
          if (recorder?.state === 'recording') recorder.stop()
        },
      }
    }, { ...VIEWPORT, targetFps: fps })
    usable = true

    return {
      get usable() {
        return usable && browser.isConnected() && !page.isClosed()
      },
      start: (targetId: string) =>
        page.evaluate((captureId) => window.broadcastCapture?.start(captureId), targetId),
      stop: (targetId: string) =>
        page.evaluate((captureId) => window.broadcastCapture?.stop(captureId), targetId),
      close: () => browser.close(),
    }
  } catch (error) {
    await browser.close()
    throw error
  }
}
