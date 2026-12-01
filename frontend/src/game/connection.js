/** WebSocket link to the game server, with automatic reconnection. */
export class GameConnection {
  constructor(url, { onHello, onState, onStatus }) {
    this.url = url
    this.handlers = { onHello, onState, onStatus }
    this.retry = 0
    this.closed = false
    this.connect()
  }

  connect() {
    const ws = new WebSocket(this.url)
    this.ws = ws
    ws.onopen = () => {
      this.retry = 0
      this.handlers.onStatus?.(true)
    }
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data)
      if (msg.t === 'hello') this.handlers.onHello?.(msg.catalog, msg.state)
      else if (msg.t === 'state') this.handlers.onState?.(msg)
    }
    ws.onclose = () => {
      this.handlers.onStatus?.(false)
      if (this.closed) return
      const delay = Math.min(5000, 500 * 2 ** this.retry++)
      this.timer = setTimeout(() => this.connect(), delay)
    }
  }

  close() {
    this.closed = true
    clearTimeout(this.timer)
    this.ws?.close()
  }
}

export function gameSocketUrl() {
  const params = new URLSearchParams(window.location.search)
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
  const host = params.get('server') ?? window.location.host
  return `${proto}://${host}/ws/game`
}

/**
 * Keeps the last snapshots and renders slightly in the past so moving units
 * can be interpolated smoothly between two 10 Hz server snapshots.
 */
export class SnapshotBuffer {
  constructor(delay = 0.13) {
    this.delay = delay
    this.reset()
  }

  reset() {
    this.snaps = []
    this.offset = null
  }

  push(snap) {
    const local = performance.now() / 1000
    const offset = local - snap.time
    if (this.offset === null || Math.abs(offset - this.offset) > 1.5) {
      this.offset = offset // first snapshot, or the server restarted
      this.snaps = []
    } else {
      this.offset = Math.min(offset, this.offset + 0.0005)
    }
    this.snaps.push(snap)
    if (this.snaps.length > 12) this.snaps.shift()
  }

  sample(nowSec) {
    const n = this.snaps.length
    if (!n) return null
    const t = nowSec - this.offset - this.delay
    let a = this.snaps[0]
    let b = a
    for (let i = n - 1; i >= 0; i--) {
      if (this.snaps[i].time <= t) {
        a = this.snaps[i]
        b = this.snaps[Math.min(i + 1, n - 1)]
        break
      }
    }
    const span = b.time - a.time
    const alpha = span > 0 ? Math.min(1, Math.max(0, (t - a.time) / span)) : 1
    return { a, b, alpha, latest: this.snaps[n - 1] }
  }
}
