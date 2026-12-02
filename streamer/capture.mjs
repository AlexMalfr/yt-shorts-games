import { chromium } from 'playwright'

const viewport = { width: 1080, height: 1920 }

export async function openCapture(url, onChunk, onFailure) {
  const browser = await chromium.launch({
    executablePath: process.env.STREAM_CHROMIUM_PATH,
    chromiumSandbox: true,
    args: ['--autoplay-policy=no-user-gesture-required'],
  })

  try {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
    let usable = true
    page.on('crash', () => { usable = false })
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) usable = false
    })
    await page.exposeBinding('writeBroadcastChunk', ({ frame }, id, chunk) => {
      if (frame === page.mainFrame()) return onChunk(id, Buffer.from(chunk, 'base64'))
    })
    await page.exposeBinding('broadcastCaptureFailed', ({ frame }, id) => {
      if (frame === page.mainFrame()) onFailure(id)
    })
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 10_000 })
    if (!response?.ok()) throw new Error('Page de rendu indisponible.')
    await page.locator('canvas[data-stream-canvas]').waitFor({ timeout: 10_000 })

    await page.evaluate(({ width, height }) => {
      const canvas = document.querySelector('canvas[data-stream-canvas]')
      if (canvas.width !== width || canvas.height !== height) throw new Error('Canvas de diffusion invalide.')
      const audio = new AudioContext()
      const destination = audio.createMediaStreamDestination()
      const silence = audio.createConstantSource()
      silence.offset.value = 0
      silence.connect(destination)
      silence.start()
      void audio.resume().catch(() => {})
      window.dispatchEvent(new CustomEvent('broadcastaudio', {
        detail: { context: audio, destination },
      }))
      const stream = new MediaStream([
        ...canvas.captureStream(30).getVideoTracks(),
        ...destination.stream.getAudioTracks(),
      ])
      const recorders = new Map()

      window.broadcastCapture = {
        start(id) {
          const recorder = new MediaRecorder(stream, {
            mimeType: 'video/webm;codecs=vp8,opus',
            videoBitsPerSecond: 6_000_000,
          })
          let pending = 0
          let queue = Promise.resolve()
          const fail = () => {
            if (recorders.has(id)) void window.broadcastCaptureFailed(id).catch(() => {})
          }
          recorder.ondataavailable = ({ data }) => {
            if (!data.size || !recorders.has(id)) return
            if (pending >= 12) {
              fail()
              return
            }
            pending++
            queue = queue.then(async () => {
              if (!recorders.has(id)) return
              const encoded = await new Promise((resolve, reject) => {
                const reader = new FileReader()
                reader.onerror = reject
                reader.onload = () => {
                  // A WebM MIME type can contain a codec list with commas.
                  resolve(reader.result.slice(reader.result.lastIndexOf(',') + 1))
                }
                reader.readAsDataURL(data)
              })
              await window.writeBroadcastChunk(id, encoded)
            }).catch(fail).finally(() => { pending-- })
          }
          recorder.onerror = fail
          recorder.start(250)
          recorders.set(id, recorder)
        },
        stop(id) {
          const recorder = recorders.get(id)
          recorders.delete(id)
          if (recorder?.state === 'recording') recorder.stop()
        },
      }
    }, viewport)
    usable = true

    return {
      get usable() { return usable && browser.isConnected() && !page.isClosed() },
      start: (id) => page.evaluate((id) => window.broadcastCapture.start(id), id),
      stop: (id) => page.evaluate((id) => window.broadcastCapture?.stop(id), id),
      close: () => browser.close(),
    }
  } catch (error) {
    await browser.close()
    throw error
  }
}
