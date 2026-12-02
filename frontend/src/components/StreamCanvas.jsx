import { useEffect, useRef } from 'react'
import { GameConnection, SnapshotBuffer, gameSocketUrl } from '../game/connection'
import { H, W } from '../game/layout'
import { Renderer } from '../game/renderer'

/** The 1080x1920 screen that gets captured by OBS and streamed. */
export default function StreamCanvas({ onStats, onCatalog }) {
  const canvasRef = useRef(null)
  const callbacks = useRef({ onStats, onCatalog })
  useEffect(() => {
    callbacks.current = { onStats, onCatalog }
  }, [onStats, onCatalog])

  useEffect(() => {
    const ctx = canvasRef.current.getContext('2d')
    const renderer = new Renderer(ctx)
    const buffer = new SnapshotBuffer()

    const connection = new GameConnection(gameSocketUrl(), {
      onHello: (catalog, state) => {
        renderer.setCatalog(catalog)
        buffer.reset()
        buffer.push(state)
        callbacks.current.onCatalog?.(catalog)
      },
      onState: (snap) => {
        buffer.push(snap)
        renderer.onSnapshot(snap)
        renderer.onEvents(snap.events ?? [])
      },
      onStatus: (online) => renderer.setOnline(online),
    })

    let raf
    let last = performance.now()
    let lastStats = 0
    const loop = (t) => {
      const dt = Math.min(0.1, (t - last) / 1000)
      last = t
      const view = buffer.sample(t / 1000)
      renderer.frame(view, t / 1000, dt)
      if (view && t - lastStats > 500) {
        lastStats = t
        callbacks.current.onStats?.(view.latest)
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(raf)
      connection.close()
    }
  }, [])

  return <canvas ref={canvasRef} width={W} height={H} className="stream-canvas" data-stream-canvas />
}
