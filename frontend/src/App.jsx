import { useState } from 'react'
import ChatSimulator from './components/ChatSimulator'
import StreamCanvas from './components/StreamCanvas'
import './App.css'

// ?clean -> only the stream screen (for OBS browser sources)
const clean = new URLSearchParams(window.location.search).has('clean')

export default function App() {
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
