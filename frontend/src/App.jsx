import { useEffect, useState } from 'react'
import './App.css'

function App() {
  const [status, setStatus] = useState('…')

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setStatus(d.status))
      .catch(() => setStatus('unreachable'))
  }, [])

  return (
    <main>
      <h1>yt-shorts-games</h1>
      <p>API: {status}</p>
    </main>
  )
}

export default App
