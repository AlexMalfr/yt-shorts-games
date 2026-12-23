import { type FormEvent, useState } from 'react'
import { Broadcast, PaperPlaneTilt, Plugs, PlugsConnected } from '@phosphor-icons/react'
import {
  type AdapterConfigRequest,
  type AdapterPlatform,
  type AdapterRuntimeStatus,
  type AdapterState,
  postPlatformChat,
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
  const [chatMessage, setChatMessage] = useState('')
  const [chatTargets, setChatTargets] = useState<AdapterPlatform[]>(['youtube'])
  const [sendingChat, setSendingChat] = useState(false)
  const [chatResults, setChatResults] = useState<string[]>([])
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

  function toggleChatTarget(platform: AdapterPlatform) {
    setChatTargets((prev) =>
      prev.includes(platform) ? prev.filter((item) => item !== platform) : [...prev, platform],
    )
  }

  async function submitPlatformChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = chatMessage.trim()
    if (!trimmed || chatTargets.length === 0) {
      return
    }
    setSendingChat(true)
    setError('')
    setNotice('')
    setChatResults([])
    try {
      const response = await postPlatformChat(token, trimmed, chatTargets)
      const summary = response.results.map(
        (res) => `${res.platform} : ${res.sent ? 'envoyé' : (res.detail ?? 'échec')}`,
      )
      setChatResults(summary)
      if (response.ok) {
        setChatMessage('')
        setNotice('Message envoyé.')
      } else {
        setError('Aucune plateforme n’a accepté le message.')
      }
    } catch (failure: unknown) {
      setError(
        failure instanceof Error ? failure.message : 'Erreur lors de l’envoi dans le chat.',
      )
    } finally {
      setSendingChat(false)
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
        <p className={styles['muted']}>
          Un seul champ suffit. Pour le direct public en cours, utilise le handle seul.
          Priorité au Live Chat ID, puis au Video ID.
        </p>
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
              placeholder="@bimzdottop"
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

      <form className={styles['subCard']} onSubmit={submitPlatformChat}>
        <div className={styles['subCardHeader']}>
          <h3 className={styles['subCardTitle']}>Chat des plateformes uniquement</h3>
        </div>
        <div className={styles['chips']}>
          {(['youtube', 'tiktok'] as const).map((platform) => (
            <label key={platform} className={styles['checkRow']}>
              <input
                type="checkbox"
                checked={chatTargets.includes(platform)}
                onChange={() => toggleChatTarget(platform)}
                disabled={sendingChat}
              />
              <span className={styles['mono']}>{platform}</span>
            </label>
          ))}
        </div>
        <div className={styles['row']}>
          <label className={styles['field']}>
            <span className={styles['label']}>Message (max 200 caractères)</span>
            <textarea
              rows={3}
              className={styles['input']}
              value={chatMessage}
              onChange={(event) => setChatMessage(event.target.value)}
              maxLength={200}
              placeholder="Ex. Rejoignez le plateau en direct sur /play !"
              disabled={sendingChat}
            />
          </label>
          <button
            type="submit"
            className={`${styles['btn']} ${styles['btnPrimary']}`}
            disabled={sendingChat || chatMessage.trim().length === 0 || chatTargets.length === 0}
          >
            <PaperPlaneTilt size={16} weight="bold" aria-hidden="true" />
            Envoyer
          </button>
        </div>
        {chatResults.length > 0 && (
          <ul className={styles['list']}>
            {chatResults.map((line) => (
              <li key={line} className={styles['muted']}>
                {line}
              </li>
            ))}
          </ul>
        )}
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
