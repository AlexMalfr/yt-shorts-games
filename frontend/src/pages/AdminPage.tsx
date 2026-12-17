import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { ArrowsClockwise, LockKey, ShieldCheck, SignOut } from '@phosphor-icons/react'
import {
  AdminApiError,
  type AdminStatusResponse,
  fetchAdminStatus,
} from '../api/adminClient'
import { AdminStreamsSection } from '../components/AdminStreams'
import { BotSimulatorPanel } from '../components/admin/BotSimulatorPanel'
import { ChatAdaptersPanel } from '../components/admin/ChatAdaptersPanel'
import { ModerationPanel } from '../components/admin/ModerationPanel'
import { SessionControls } from '../components/admin/SessionControls'
import styles from './AdminPage.module.css'

const POLL_INTERVAL_MS = 2000

export default function AdminPage() {
  const [token, setToken] = useState('')
  const [tokenInput, setTokenInput] = useState('')
  const [status, setStatus] = useState<AdminStatusResponse | null>(null)
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')
  const [pollError, setPollError] = useState('')

  const refreshStatus = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        return
      }
      try {
        const nextStatus = await fetchAdminStatus(token, signal)
        if (!signal?.aborted) {
          setStatus(nextStatus)
          setPollError('')
        }
      } catch (failure: unknown) {
        if (signal?.aborted) {
          return
        }
        if (failure instanceof AdminApiError && (failure.status === 401 || failure.status === 403)) {
          setToken('')
          setStatus(null)
          setAuthError('Session expirée ou token invalide.')
          return
        }
        setPollError(failure instanceof Error ? failure.message : 'Erreur de rafraîchissement.')
      }
    },
    [token],
  )

  useEffect(() => {
    if (!token) {
      return undefined
    }
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    async function loop() {
      await refreshStatus(controller.signal)
      if (!controller.signal.aborted) {
        timer = setTimeout(() => void loop(), POLL_INTERVAL_MS)
      }
    }

    void loop()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [token, refreshStatus])

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const candidate = tokenInput.trim()
    if (!candidate) {
      return
    }
    setAuthBusy(true)
    setAuthError('')
    try {
      const initialStatus = await fetchAdminStatus(candidate)
      setToken(candidate)
      setTokenInput('')
      setStatus(initialStatus)
      setPollError('')
    } catch (failure: unknown) {
      setAuthError(failure instanceof Error ? failure.message : 'Authentification refusée.')
    } finally {
      setAuthBusy(false)
    }
  }

  function handleLogout() {
    setToken('')
    setStatus(null)
    setAuthError('')
    setPollError('')
  }

  return (
    <main className={styles['page']}>
      <header className={styles['header']}>
        <div className={styles['titleGroup']}>
          <ShieldCheck size={30} weight="bold" color="var(--primary)" aria-hidden="true" />
          <h1 className={styles['title']}>Console Opérateur</h1>
        </div>
        {token && (
          <div className={styles['headerActions']}>
            <button
              type="button"
              className={styles['btn']}
              onClick={() => void refreshStatus()}
            >
              <ArrowsClockwise size={18} weight="bold" aria-hidden="true" />
              Actualiser
            </button>
            <button type="button" className={styles['btn']} onClick={handleLogout}>
              <SignOut size={18} weight="bold" aria-hidden="true" />
              Déconnexion
            </button>
          </div>
        )}
      </header>

      {!token || !status ? (
        <form className={styles['loginCard']} onSubmit={handleLogin}>
          <h2 className={styles['loginTitle']}>
            <LockKey size={22} weight="bold" aria-hidden="true" />
            Connexion Administrateur
          </h2>
          <p className={styles['loginHint']}>
            Le jeton Bearer reste uniquement en mémoire vive pour cette session.
          </p>
          <label className={styles['field']}>
            <span className={styles['label']}>Token administrateur</span>
            <input
              type="password"
              className={styles['input']}
              value={tokenInput}
              onChange={(event) => setTokenInput(event.target.value)}
              autoComplete="off"
              required
              disabled={authBusy}
            />
          </label>
          <button
            type="submit"
            className={`${styles['btn']} ${styles['btnPrimary']}`}
            disabled={authBusy || tokenInput.trim().length === 0}
          >
            {authBusy ? 'Vérification…' : 'Se connecter'}
          </button>
          {authError && (
            <p className={styles['error']} role="alert">
              {authError}
            </p>
          )}
        </form>
      ) : (
        <>
          {pollError && (
            <p className={styles['error']} role="alert">
              {pollError}
            </p>
          )}

          <section className={styles['telemetry']} aria-label="Télémétrie en direct">
            <div className={styles['statCard']}>
              <span className={styles['statLabel']}>Phase</span>
              <span className={`${styles['statValue']} ${styles['statAccent']}`}>{status.phase}</span>
            </div>
            <div className={styles['statCard']}>
              <span className={styles['statLabel']}>Timer</span>
              <span className={styles['statValue']}>{status.time_left.toFixed(1)}s</span>
            </div>
            <div className={styles['statCard']}>
              <span className={styles['statLabel']}>Jeu actif</span>
              <span className={styles['statValue']}>{status.current_game_id ?? '—'}</span>
            </div>
            <div className={styles['statCard']}>
              <span className={styles['statLabel']}>Joueurs actifs</span>
              <span className={styles['statValue']}>{status.active_players_count}</span>
            </div>
            <div className={styles['statCard']}>
              <span className={styles['statLabel']}>WebSockets</span>
              <span className={styles['statValue']}>
                S:{status.ws_clients.stream} / P:{status.ws_clients.play}
              </span>
            </div>
          </section>

          <div className={styles['grid']}>
            <SessionControls
              token={token}
              status={status}
              onStatusRefresh={() => void refreshStatus()}
            />
            <BotSimulatorPanel
              token={token}
              simulator={status.simulator}
              onStatusRefresh={() => void refreshStatus()}
            />
            <ChatAdaptersPanel
              token={token}
              adapters={status.adapters}
              onStatusRefresh={() => void refreshStatus()}
            />
            <ModerationPanel token={token} />
          </div>

          <div className={styles['streamsWrapper']}>
            <AdminStreamsSection token={token} />
          </div>
        </>
      )}
    </main>
  )
}
