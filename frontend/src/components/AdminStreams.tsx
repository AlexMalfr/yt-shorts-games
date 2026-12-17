import { type FormEvent, useEffect, useState } from 'react'
import './AdminStreams.css'

type StreamPlatform = 'youtube' | 'tiktok'
type EncoderState = 'starting' | 'encoding' | 'retrying'

interface StreamDestination {
  platform: StreamPlatform
  server_url: string | null
  enabled: boolean
  has_stream_key: boolean
}

interface StreamDestinationUpdate {
  server_url: string | null
  enabled: boolean
  stream_key?: string | null
}

interface StreamerStatus {
  online: boolean
  destinations: Partial<Record<StreamPlatform, EncoderState>>
}

interface DestinationFormProps {
  destination: StreamDestination
  token: string
  encoderState: EncoderState | undefined
}

const STREAM_API = '/api/admin/streams'
const PLATFORM_NAMES: Record<StreamPlatform, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
}
const ENCODER_LABELS: Record<EncoderState, string> = {
  starting: 'Démarrage',
  encoding: 'Encodage actif',
  retrying: 'Nouvelle tentative',
}

function extractErrorMessage(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null
  const detail = (payload as Record<string, unknown>)['detail']
  return typeof detail === 'string' && detail.length > 0 ? detail : null
}

async function requestJson<T>(
  path: string,
  token: string,
  options: { configuration?: StreamDestinationUpdate; signal?: AbortSignal | undefined } = {},
): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  if (options.configuration) {
    headers['Content-Type'] = 'application/json'
  }
  const init: RequestInit = {
    method: options.configuration ? 'PUT' : 'GET',
    headers,
    cache: 'no-store',
  }
  if (options.configuration) {
    init.body = JSON.stringify(options.configuration)
  }
  if (options.signal) {
    init.signal = options.signal
  }
  const response = await fetch(path, init)
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok || payload === null) {
    throw new Error(extractErrorMessage(payload) ?? 'Le serveur n’a pas pu traiter la demande.')
  }
  return payload as T
}

function fetchDestinations(token: string): Promise<StreamDestination[]> {
  return requestJson<StreamDestination[]>(STREAM_API, token)
}

function fetchWorkerStatus(token: string, signal: AbortSignal): Promise<StreamerStatus> {
  return requestJson<StreamerStatus>(`${STREAM_API}/status`, token, { signal })
}

function updateDestination(
  token: string,
  platform: StreamPlatform,
  configuration: StreamDestinationUpdate,
): Promise<StreamDestination> {
  return requestJson<StreamDestination>(`${STREAM_API}/${platform}`, token, { configuration })
}

function DestinationForm({ destination, token, encoderState }: DestinationFormProps) {
  const [saved, setSaved] = useState(destination)
  const [server, setServer] = useState(destination.server_url ?? '')
  const [enabled, setEnabled] = useState(destination.enabled)
  const [removeKey, setRemoveKey] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const heading = `destination-${destination.platform}`

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const rawKey = new FormData(form).get('stream_key')
    const newKey = typeof rawKey === 'string' ? rawKey : ''
    const configuration: StreamDestinationUpdate = {
      server_url: server.trim() || null,
      enabled,
    }
    if (removeKey) {
      configuration.stream_key = null
    } else if (newKey) {
      configuration.stream_key = newKey
    }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await updateDestination(token, destination.platform, configuration)
      setSaved(updated)
      setServer(updated.server_url ?? '')
      setEnabled(updated.enabled)
      setRemoveKey(false)
      form.reset()
      setNotice('Configuration enregistrée.')
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur inattendue.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stream-admin-card" onSubmit={save} aria-labelledby={heading}>
      <header className="stream-admin-card-header">
        <h3 id={heading}>{PLATFORM_NAMES[destination.platform]}</h3>
        <span className={saved.enabled ? 'stream-admin-enabled' : 'stream-admin-muted'}>
          {saved.enabled ? 'Activée' : 'Désactivée'}
        </span>
      </header>
      {saved.enabled && encoderState && (
        <p className="stream-admin-muted">{ENCODER_LABELS[encoderState]}</p>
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
      {notice && <output className="stream-admin-notice">{notice}</output>}
    </form>
  )
}

export interface AdminStreamsSectionProps {
  token: string
  initialDestinations?: StreamDestination[] | undefined
}

export function AdminStreamsSection({ token, initialDestinations }: AdminStreamsSectionProps) {
  const [destinations, setDestinations] = useState<StreamDestination[]>(initialDestinations ?? [])
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(!initialDestinations)
  const [worker, setWorker] = useState<StreamerStatus | null>(null)

  useEffect(() => {
    if (initialDestinations) {
      return undefined
    }
    const controller = new AbortController()
    async function load() {
      try {
        const streams = await fetchDestinations(token)
        if (!controller.signal.aborted) {
          setDestinations(streams)
          setLoadError('')
          setLoading(false)
        }
      } catch (failure: unknown) {
        if (!controller.signal.aborted) {
          setLoadError(failure instanceof Error ? failure.message : 'Erreur inattendue.')
          setLoading(false)
        }
      }
    }
    void load()
    return () => {
      controller.abort()
    }
  }, [token, initialDestinations])

  useEffect(() => {
    if (!token) {
      return undefined
    }
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    async function refresh() {
      try {
        const status = await fetchWorkerStatus(token, controller.signal)
        if (!controller.signal.aborted) {
          setWorker(status)
        }
      } catch {
        if (!controller.signal.aborted) {
          setWorker(null)
        }
      }
      if (!controller.signal.aborted) {
        timer = setTimeout(refresh, 4000)
      }
    }

    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [token])

  return (
    <section className="stream-admin" aria-labelledby="destinations-title">
      <h2 id="destinations-title">Destinations de diffusion RTMP</h2>
      <p className="stream-admin-muted">
        {worker?.online ? 'Service de diffusion connecté.' : 'En attente du service de diffusion.'}
      </p>
      {loading && <p className="stream-admin-muted">Chargement des destinations…</p>}
      {loadError && (
        <p className="stream-admin-error" role="alert">
          {loadError}
        </p>
      )}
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
    </section>
  )
}

export default function AdminStreams() {
  const [token, setToken] = useState('')
  const [destinations, setDestinations] = useState<StreamDestination[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const rawToken = new FormData(form).get('token')
    const candidate = typeof rawToken === 'string' ? rawToken.trim() : ''
    if (!candidate) {
      return
    }
    setBusy(true)
    setError('')
    try {
      const streams = await fetchDestinations(candidate)
      form.reset()
      setDestinations(streams)
      setToken(candidate)
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur inattendue.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="companion-page stream-admin">
      <header className="stream-admin-header">
        <h1>Administration</h1>
        {token && (
          <button type="button" className="stream-admin-secondary" onClick={() => setToken('')}>
            Se déconnecter
          </button>
        )}
      </header>
      {token ? (
        <AdminStreamsSection token={token} initialDestinations={destinations} />
      ) : (
        <section aria-labelledby="destinations-title">
          <h2 id="destinations-title">Destinations de diffusion</h2>
          <form className="stream-admin-card stream-admin-login" onSubmit={signIn}>
            <fieldset disabled={busy}>
              <label>
                Token administrateur
                <input name="token" type="password" autoComplete="off" required />
              </label>
              <button type="submit">{busy ? 'Connexion…' : 'Se connecter'}</button>
            </fieldset>
            {error && (
              <p className="stream-admin-error" role="alert">
                {error}
              </p>
            )}
          </form>
        </section>
      )}
    </main>
  )
}
