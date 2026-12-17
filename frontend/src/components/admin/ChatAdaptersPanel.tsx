import { type FormEvent, useState } from 'react'
import { Broadcast, Plugs, PlugsConnected } from '@phosphor-icons/react'
import {
  type AdapterConfigRequest,
  type AdapterPlatform,
  type AdapterRuntimeStatus,
  type AdapterState,
  putAdapterConfig,
} from '../../api/adminClient'
import styles from './AdminPanels.module.css'

export interface ChatAdaptersPanelProps {
  token: string
  adapters: Record<string, AdapterRuntimeStatus>
  onStatusRefresh: () => void
}

const STATE_LABELS: Record<AdapterState, string> = {
  stopped: 'Arrêté',
  connecting: 'Connexion…',
  connected: 'Connecté',
  reconnecting: 'Reconnexion…',
  error: 'Erreur',
}

function badgeClassForState(state: AdapterState): string {
  switch (state) {
    case 'connected':
      return `${styles['badge']} ${styles['badgeOk']}`
    case 'connecting':
    case 'reconnecting':
      return `${styles['badge']} ${styles['badgeWarn']}`
    case 'error':
      return `${styles['badge']} ${styles['badgeDanger']}`
    case 'stopped':
      return styles['badge'] ?? ''
  }
}

function readConfigString(config: Record<string, unknown>, key: string): string {
  const val = config[key]
  return typeof val === 'string' ? val : ''
}

export function ChatAdaptersPanel({
  token,
  adapters,
  onStatusRefresh,
}: ChatAdaptersPanelProps) {
  const ytStatus = adapters['youtube']
  const ttStatus = adapters['tiktok']

  const [ytVideoId, setYtVideoId] = useState(() =>
    ytStatus ? readConfigString(ytStatus.config, 'video_id') : '',
  )
  const [ytLiveChatId, setYtLiveChatId] = useState(() =>
    ytStatus ? readConfigString(ytStatus.config, 'live_chat_id') : '',
  )
  const [ytHandle, setYtHandle] = useState(() =>
    ytStatus ? readConfigString(ytStatus.config, 'handle') : '',
  )
  const [ttUniqueId, setTtUniqueId] = useState(() =>
    ttStatus ? readConfigString(ttStatus.config, 'unique_id') : '',
  )

  const [busyPlatform, setBusyPlatform] = useState<AdapterPlatform | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function submitYoutube(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusyPlatform('youtube')
    setError('')
    setNotice('')
    const body: AdapterConfigRequest = { enabled: true }
    if (ytVideoId.trim()) {
      body.video_id = ytVideoId.trim()
    }
    if (ytLiveChatId.trim()) {
      body.live_chat_id = ytLiveChatId.trim()
    }
    if (ytHandle.trim()) {
      body.handle = ytHandle.trim()
    }
    try {
      await putAdapterConfig(token, 'youtube', body)
      setNotice('Adapter YouTube configuré à chaud.')
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur YouTube.')
    } finally {
      setBusyPlatform(null)
    }
  }

  async function submitTiktok(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusyPlatform('tiktok')
    setError('')
    setNotice('')
    const body: AdapterConfigRequest = { enabled: true }
    if (ttUniqueId.trim()) {
      body.unique_id = ttUniqueId.trim()
    }
    try {
      await putAdapterConfig(token, 'tiktok', body)
      setNotice('Adapter TikTok configuré à chaud.')
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur TikTok.')
    } finally {
      setBusyPlatform(null)
    }
  }

  async function disconnectAdapter(platform: AdapterPlatform) {
    setBusyPlatform(platform)
    setError('')
    setNotice('')
    try {
      await putAdapterConfig(token, platform, { enabled: false })
      setNotice(`Adapter ${platform} arrêté.`)
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : `Erreur arrêt ${platform}.`)
    } finally {
      setBusyPlatform(null)
    }
  }

  const ytState: AdapterState = ytStatus?.state ?? 'stopped'
  const ttState: AdapterState = ttStatus?.state ?? 'stopped'

  return (
    <section className={styles['panel']} aria-labelledby="chat-adapters-title">
      <header className={styles['panelHeader']}>
        <h2 id="chat-adapters-title" className={styles['panelTitle']}>
          <Broadcast size={22} weight="bold" aria-hidden="true" />
          Connecteurs Chat (Hot-Swap)
        </h2>
      </header>

      <form className={styles['subCard']} onSubmit={submitYoutube}>
        <div className={styles['subCardHeader']}>
          <h3 className={styles['subCardTitle']}>YouTube Live Chat</h3>
          <span className={badgeClassForState(ytState)}>{STATE_LABELS[ytState]}</span>
        </div>
        {ytStatus?.detail && <p className={styles['muted']}>{ytStatus.detail}</p>}
        {ytStatus?.error && <p className={styles['error']}>{ytStatus.error}</p>}
        <div className={styles['row']}>
          <label className={styles['field']}>
            <span className={styles['label']}>Video ID</span>
            <input
              type="text"
              className={styles['input']}
              value={ytVideoId}
              onChange={(event) => setYtVideoId(event.target.value)}
              maxLength={128}
              placeholder="dQw4w9WgXcQ"
              disabled={busyPlatform === 'youtube'}
            />
          </label>
          <label className={styles['field']}>
            <span className={styles['label']}>Live Chat ID</span>
            <input
              type="text"
              className={styles['input']}
              value={ytLiveChatId}
              onChange={(event) => setYtLiveChatId(event.target.value)}
              maxLength={256}
              placeholder="Cg0KC..."
              disabled={busyPlatform === 'youtube'}
            />
          </label>
          <label className={styles['field']}>
            <span className={styles['label']}>Handle (@chaine)</span>
            <input
              type="text"
              className={styles['input']}
              value={ytHandle}
              onChange={(event) => setYtHandle(event.target.value)}
              maxLength={128}
              placeholder="@machaine"
              disabled={busyPlatform === 'youtube'}
            />
          </label>
        </div>
        <div className={styles['btnGroup']}>
          <button
            type="submit"
            className={`${styles['btn']} ${styles['btnPrimary']}`}
            disabled={busyPlatform === 'youtube'}
          >
            <PlugsConnected size={16} weight="bold" aria-hidden="true" />
            Connecter YouTube
          </button>
          <button
            type="button"
            className={`${styles['btn']} ${styles['btnGhost']}`}
            disabled={busyPlatform === 'youtube' || ytState === 'stopped'}
            onClick={() => void disconnectAdapter('youtube')}
          >
            <Plugs size={16} weight="bold" aria-hidden="true" />
            Déconnecter
          </button>
        </div>
      </form>

      <form className={styles['subCard']} onSubmit={submitTiktok}>
        <div className={styles['subCardHeader']}>
          <h3 className={styles['subCardTitle']}>TikTok Live (best-effort)</h3>
          <span className={badgeClassForState(ttState)}>{STATE_LABELS[ttState]}</span>
        </div>
        {ttStatus?.detail && <p className={styles['muted']}>{ttStatus.detail}</p>}
        {ttStatus?.error && <p className={styles['error']}>{ttStatus.error}</p>}
        <div className={styles['row']}>
          <label className={styles['field']}>
            <span className={styles['label']}>Unique ID (@utilisateur)</span>
            <input
              type="text"
              className={styles['input']}
              value={ttUniqueId}
              onChange={(event) => setTtUniqueId(event.target.value)}
              maxLength={128}
              placeholder="@moncompte"
              disabled={busyPlatform === 'tiktok'}
            />
          </label>
        </div>
        <div className={styles['btnGroup']}>
          <button
            type="submit"
            className={`${styles['btn']} ${styles['btnPrimary']}`}
            disabled={busyPlatform === 'tiktok'}
          >
            <PlugsConnected size={16} weight="bold" aria-hidden="true" />
            Connecter TikTok
          </button>
          <button
            type="button"
            className={`${styles['btn']} ${styles['btnGhost']}`}
            disabled={busyPlatform === 'tiktok' || ttState === 'stopped'}
            onClick={() => void disconnectAdapter('tiktok')}
          >
            <Plugs size={16} weight="bold" aria-hidden="true" />
            Déconnecter
          </button>
        </div>
      </form>

      {error && (
        <p className={styles['error']} role="alert">
          {error}
        </p>
      )}
      {notice && <output className={styles['notice']}>{notice}</output>}
    </section>
  )
}
