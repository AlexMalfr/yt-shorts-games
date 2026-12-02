import { useState } from 'react'
import AdminStreams from './components/AdminStreams'
import ChatSimulator from './components/ChatSimulator'
import StreamCanvas from './components/StreamCanvas'
import './App.css'

function GamePreview({ clean }) {
  const [stats, setStats] = useState(null)
  const [catalog, setCatalog] = useState(null)

  return (
    <div className={clean ? 'app clean' : 'app'}>
      <main className="stage">
        <StreamCanvas onStats={setStats} onCatalog={setCatalog} />
      </main>
      {!clean && <ChatSimulator stats={stats} catalog={catalog} />}
    </div>
  )
}

export default function App() {
  const path = window.location.pathname.replace(/\/+$/, '')
  if (path === '/admin') return <AdminStreams />
  if (path === '/play') {
    return (
      <main className="companion-page">
        <h1>Jouer</h1>
        <p>Les contrôles de jeu en ligne sont en préparation.</p>
        <a href="/">Ouvrir la démo</a>
      </main>
    )
  }
  // Keep the existing OBS URL alongside the dedicated capture route.
  const clean = path === '/stream' || new URLSearchParams(window.location.search).has('clean')
  return <GamePreview clean={clean} />
}
