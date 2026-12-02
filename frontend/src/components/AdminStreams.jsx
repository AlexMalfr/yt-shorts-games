import { useEffect, useState } from 'react'
import './AdminStreams.css'

const streamApi = '/api/admin/streams'
const platformNames = { youtube: 'YouTube', tiktok: 'TikTok' }
const encoderLabels = { starting: 'Démarrage', encoding: 'Encodage actif', retrying: 'Nouvelle tentative' }

async function requestStreams(token, { platform, configuration, status, signal } = {}) {
  const headers = { Authorization: `Bearer ${token}` }
  if (configuration) headers['Content-Type'] = 'application/json'
  const path = status ? `${streamApi}/status` : platform ? `${streamApi}/${platform}` : streamApi
  const response = await fetch(path, {
    method: configuration ? 'PUT' : 'GET',
    headers,
    body: configuration ? JSON.stringify(configuration) : undefined,
    cache: 'no-store',
    signal,
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok || payload === null) {
    throw new Error(payload?.detail || 'Le serveur n’a pas pu traiter la demande.')
  }
  return payload
}

function DestinationForm({ destination, token, encoderState }) {
  const [saved, setSaved] = useState(destination)
  const [server, setServer] = useState(destination.server_url ?? '')
  const [enabled, setEnabled] = useState(destination.enabled)
  const [removeKey, setRemoveKey] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const heading = `destination-${destination.platform}`

  async function save(event) {
    event.preventDefault()
    const form = event.currentTarget
    const newKey = new FormData(form).get('stream_key')
    const configuration = { server_url: server.trim() || null, enabled }
    if (removeKey) configuration.stream_key = null
    else if (newKey) configuration.stream_key = newKey

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await requestStreams(token, { platform: destination.platform, configuration })
      setSaved(updated)
      setServer(updated.server_url ?? '')
      setEnabled(updated.enabled)
      setRemoveKey(false)
      form.reset()
      setNotice('Configuration enregistrée.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stream-admin-card" onSubmit={save} aria-labelledby={heading}>
      <header className="stream-admin-card-header">
        <h3 id={heading}>{platformNames[destination.platform]}</h3>
        <span className={saved.enabled ? 'stream-admin-enabled' : 'stream-admin-muted'}>
          {saved.enabled ? 'Activée' : 'Désactivée'}
        </span>
      </header>
      {saved.enabled && encoderState && (
        <p className="stream-admin-muted">{encoderLabels[encoderState]}</p>
      )}
      <fieldset disabled={busy}>
        <label>
          Adresse du serveur RTMP(S)
          <input
            type="text"
            value={server}
            onChange={(event) => setServer(event.target.value)}
            maxLength={2048}
            placeholder="rtmps://serveur/live"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label>
          Clé de diffusion
          <input
            name="stream_key"
            type="password"
            maxLength={2048}
            autoComplete="off"
            disabled={removeKey}
            placeholder={saved.has_stream_key ? 'Clé enregistrée' : 'Aucune clé enregistrée'}
          />
        </label>
        <label className="stream-admin-check">
          <input
            type="checkbox"
            checked={enabled}
            disabled={removeKey}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          Activer la destination
        </label>
        {saved.has_stream_key && (
          <label className="stream-admin-check">
            <input
              type="checkbox"
              checked={removeKey}
              onChange={(event) => {
                setRemoveKey(event.target.checked)
                if (event.target.checked) setEnabled(false)
              }}
            />
            Supprimer la clé enregistrée
          </label>
        )}
        <button type="submit">{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
      </fieldset>
      {error && <p className="stream-admin-error" role="alert">{error}</p>}
      {notice && <p className="stream-admin-notice" role="status">{notice}</p>}
    </form>
  )
}

export default function AdminStreams() {
  const [token, setToken] = useState('')
  const [destinations, setDestinations] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [worker, setWorker] = useState(null)

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    let timer

    async function refresh() {
      try {
        const status = await requestStreams(token, { status: true, signal: controller.signal })
        if (!controller.signal.aborted) setWorker(status)
      } catch {
        if (!controller.signal.aborted) setWorker(null)
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 4000)
    }

    refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [token])

  async function signIn(event) {
    event.preventDefault()
    const form = event.currentTarget
    const candidate = new FormData(form).get('token').trim()
    if (!candidate) return
    setBusy(true)
    setError('')
    try {
      const streams = await requestStreams(candidate)
      form.reset()
      setDestinations(streams)
      setToken(candidate)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="companion-page stream-admin">
      <header className="stream-admin-header">
        <h1>Administration</h1>
        {token && <button className="stream-admin-secondary" onClick={() => setToken('')}>Se déconnecter</button>}
      </header>
      <section aria-labelledby="destinations-title">
        <h2 id="destinations-title">Destinations de diffusion</h2>
        {token ? (
          <>
            <p className="stream-admin-muted">
              {worker?.online ? 'Service de diffusion connecté.' : 'En attente du service de diffusion.'}
            </p>
            <div className="stream-admin-destinations">
              {destinations.map((destination) => (
                <DestinationForm
                  key={destination.platform}
                  destination={destination}
                  token={token}
                  encoderState={worker?.destinations[destination.platform]}
                />
              ))}
            </div>
          </>
        ) : (
          <form className="stream-admin-card stream-admin-login" onSubmit={signIn}>
            <fieldset disabled={busy}>
              <label>
                Token administrateur
                <input name="token" type="password" autoComplete="off" required />
              </label>
              <button type="submit">{busy ? 'Connexion…' : 'Se connecter'}</button>
            </fieldset>
            {error && <p className="stream-admin-error" role="alert">{error}</p>}
          </form>
        )}
      </section>
    </main>
  )
}
