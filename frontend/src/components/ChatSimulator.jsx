import { useEffect, useRef, useState } from 'react'

const PLATFORMS = ['youtube', 'tiktok', 'twitch']
const FAKE_NAMES = [
  'Lulu', 'xXDarkXx', 'Mamie_Rose', 'Kevin59', 'PetitPois', 'Zed', 'Nina', 'TomTom', 'Baguette',
  'Sacha', 'Mehdi', 'Jade', 'Pixel', 'Coco', 'Raph', 'Inès', 'Yanis', 'Clem', 'Hugo', 'Léa',
  'Moussa', 'Chloé', 'Enzo', 'Manon', 'Nathan', 'Sarah', 'Lucas', 'Emma', 'Noah', 'Zoé',
]
const PLANT_WEIGHTS = { cactus: 4, menthe: 2, tronc: 2, ronce: 1, pollen: 2, piment: 0.6 }
const ZOMBIE_WEIGHTS = { zombie: 4, coureur: 2, brute: 1.2, ressort: 1.5 }

function pick(weights) {
  const entries = Object.entries(weights)
  let r = Math.random() * entries.reduce((s, [, w]) => s + w, 0)
  for (const [key, w] of entries) if ((r -= w) <= 0) return key
  return entries[0][0]
}

function randomCommand(lanes, cols) {
  const lane = 1 + Math.floor(Math.random() * lanes)
  if (Math.random() < 0.55) {
    const col = 1 + Math.floor(Math.random() ** 1.6 * Math.min(cols, 7))
    return `${pick(PLANT_WEIGHTS)} ${lane} ${col}`
  }
  return `${pick(ZOMBIE_WEIGHTS)} ${lane}`
}

async function sendCommand(platform, user, text) {
  const res = await fetch('/api/commands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ platform, user, text }),
  })
  return res.json()
}

/** Dev panel standing in for the real chat multiplexer. */
export default function ChatSimulator({ stats, catalog }) {
  const [user, setUser] = useState(() => `Viewer${Math.floor(Math.random() * 900 + 100)}`)
  const [platform, setPlatform] = useState('youtube')
  const [text, setText] = useState('')
  const [log, setLog] = useState([])
  const [fakeCount, setFakeCount] = useState(0)
  const statsRef = useRef(stats)
  useEffect(() => {
    statsRef.current = stats
  }, [stats])

  const submit = async (e) => {
    e?.preventDefault()
    const cmd = text.trim()
    if (!cmd) return
    try {
      const r = await sendCommand(platform, user, cmd)
      const status = r.ignored ? 'ignoré (pas une commande)' : r.ok ? 'ok' : r.message
      setLog((l) => [{ cmd, status, ok: r.ok, id: crypto.randomUUID() }, ...l].slice(0, 6))
    } catch {
      setLog((l) => [{ cmd, status: 'serveur injoignable', ok: false, id: crypto.randomUUID() }, ...l].slice(0, 6))
    }
    setText('')
  }

  // simulated viewers, each with its own rhythm
  useEffect(() => {
    if (!fakeCount) return undefined
    const viewers = FAKE_NAMES.slice(0, fakeCount).map((name, i) => ({
      name,
      platform: PLATFORMS[i % PLATFORMS.length],
      next: performance.now() + Math.random() * 4000,
    }))
    const id = setInterval(() => {
      const now = performance.now()
      const s = statsRef.current
      for (const v of viewers) {
        if (now < v.next) continue
        v.next = now + 2500 + Math.random() * 6000
        sendCommand(v.platform, v.name, randomCommand(s?.lanes ?? 6, s?.cols ?? 9)).catch(() => {})
      }
    }, 250)
    return () => clearInterval(id)
  }, [fakeCount])

  return (
    <aside className="sim">
      <header className="sim-head">
        <h1>Simulateur de chat</h1>
        <p>Remplace le multiplexeur des lives pendant le dev.</p>
      </header>

      {stats && (
        <section className="sim-stats">
          <Stat label="Lignes" value={stats.lanes} />
          <Stat label="Joueurs actifs" value={stats.players} />
          <Stat label="Bot" value={`${Math.round(stats.bot * 100)} %`} />
        </section>
      )}

      <section className="sim-card">
        <h2>Écrire comme un viewer</h2>
        <div className="row">
          <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="Pseudo" maxLength={40} />
          <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
            {PLATFORMS.map((p) => <option key={p}>{p}</option>)}
          </select>
        </div>
        <form className="row" onSubmit={submit}>
          <input
            className="cmd"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="cactus 3 2  ·  brute 5"
            autoFocus
          />
          <button type="submit">Envoyer</button>
        </form>
        {catalog && (
          <div className="chips">
            {catalog.plants.map((p) => (
              <button key={p.key} className="chip plant" onClick={() => setText(`${p.key} 1 1`)} title={p.description}>
                {p.key} <small>{p.cost}</small>
              </button>
            ))}
            {catalog.zombies.map((z) => (
              <button key={z.key} className="chip zombie" onClick={() => setText(`${z.key} 1`)} title={z.description}>
                {z.key} <small>{z.cost}</small>
              </button>
            ))}
          </div>
        )}
        <ul className="log">
          {log.map((l) => (
            <li key={l.id} className={l.ok ? 'ok' : 'ko'}>
              <code>{l.cmd}</code> <span>{l.status}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="sim-card">
        <h2>Viewers simulés</h2>
        <p className="hint">Chaque viewer actif ajoute 2 lignes (max 50).</p>
        <div className="row slider">
          <input type="range" min={0} max={FAKE_NAMES.length} value={fakeCount}
            onChange={(e) => setFakeCount(Number(e.target.value))} />
          <strong>{fakeCount}</strong>
        </div>
      </section>

      <footer className="sim-foot">
        <a href="/docs" target="_blank" rel="noreferrer">API (Swagger)</a>
        <a href="?clean" target="_blank" rel="noreferrer">Vue OBS sans panneau</a>
      </footer>
    </aside>
  )
}

function Stat({ label, value }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}
