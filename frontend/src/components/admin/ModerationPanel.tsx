import { useCallback, useEffect, useRef, useState } from 'react'
import { Prohibit, Timer, UserCheck } from '@phosphor-icons/react'
import {
  type BanEntry,
  type MuteEntry,
  type ModerationPlayer,
  deleteBan,
  fetchBans,
  fetchMutes,
  putBan,
  resetPoints,
  searchPlayers,
  setMute,
} from '../../api/adminClient'
import { PlayerAvatar } from '../sdk/PlayerAvatar'
import styles from './AdminPanels.module.css'

export interface ModerationPanelProps {
  token: string
}

const keyOf = (p: BanEntry) => `${p.platform}:${p.platform_user_id}`
const until = (p: MuteEntry) =>
  new Date(p.expires_at).toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

export function ModerationPanel({ token }: ModerationPanelProps) {
  const [bans, setBans] = useState<BanEntry[]>([])
  const [mutes, setMutes] = useState<MuteEntry[]>([])
  const [players, setPlayers] = useState<ModerationPlayer[]>([])
  const [search, setSearch] = useState({ query: '' })
  const [platform, setPlatform] = useState('web')
  const [userId, setUserId] = useState('')
  const [minutes, setMinutes] = useState(5)
  const dialog = useRef<HTMLDialogElement>(null)
  const [pending, setPending] = useState<{
    title: string
    detail: string
    apply: () => void
  } | null>(null)
  const lastLoad = useRef<AbortController | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  function confirmAction(title: string, detail: string, apply: () => void) {
    setPending({ title, detail, apply })
    dialog.current?.showModal()
  }

  const reload = useCallback(async () => {
    lastLoad.current?.abort()
    const controller = new AbortController()
    lastLoad.current = controller
    const { signal } = controller
    try {
      const [blocked, timed] = await Promise.all([
        fetchBans(token, signal),
        fetchMutes(token, signal),
      ])
      if (signal.aborted) return
      setBans(blocked)
      setMutes(timed)
    } catch {
      if (!signal.aborted) setError('Impossible de charger les sanctions.')
    }
  }, [token])

  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), 0)
    return () => {
      window.clearTimeout(timer)
      lastLoad.current?.abort()
    }
  }, [reload])

  useEffect(() => {
    const next = mutes[0]
    if (!next) return
    const delay = Math.max(1000, Date.parse(next.expires_at) - Date.now() + 250)
    const timer = window.setTimeout(() => void reload(), delay)
    return () => window.clearTimeout(timer)
  }, [mutes, reload])

  function refresh() {
    setSearch((prev) => ({ ...prev }))
    return reload()
  }

  useEffect(() => {
    const term = search.query.trim()
    if (!term) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(async () => {
      try {
        const rows = await searchPlayers(token, term, signal)
        if (!signal.aborted) setPlayers(rows)
      } catch {
        if (!signal.aborted) setError('Recherche impossible.')
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }, 250)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [token, search])

  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(message)
      await refresh()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Action impossible.')
    } finally {
      setBusy(false)
    }
  }

  function controls(p: BanEntry, id?: number | null) {
    const banned = bans.some((b) => keyOf(b) === keyOf(p))
    const muted = mutes.some((m) => keyOf(m) === keyOf(p))
    const label = p.username || p.platform_user_id
    const target = `${label} (${keyOf(p)})`
    const disabled = busy || !p.platform_user_id
    return (
      <div className={styles['btnGroup']}>
        {banned ? (
          <button
            type="button"
            className={styles['btn']}
            disabled={disabled}
            onClick={() =>
              void run(() => deleteBan(token, p.platform, p.platform_user_id), `${label} débanni`)
            }
          >
            <UserCheck size={16} /> Débannir
          </button>
        ) : (
          <>
            <button
              type="button"
              className={[styles['btn'], styles['btnWarn']].join(' ')}
              disabled={disabled}
              onClick={() =>
                void run(
                  () => setMute(token, p, muted ? null : minutes),
                  muted ? `Mute levé pour ${label}` : `${label} en mute pour ${minutes} min`,
                )
              }
            >
              <Timer size={16} /> {muted ? 'Lever le mute' : `Mute ${minutes} min`}
            </button>
            <button
              type="button"
              className={[styles['btn'], styles['btnDanger']].join(' ')}
              disabled={disabled}
              onClick={() =>
                confirmAction(
                  `Bannir ${target} ?`,
                  'Ses commandes seront bloquées et son profil sera masqué des classements jusqu’au déban.',
                  () =>
                    void run(() => putBan(token, p.platform, p.platform_user_id), `${label} banni`),
                )
              }
            >
              <Prohibit size={16} /> Bannir
            </button>
          </>
        )}
        {typeof id === 'number' && (
          <button
            type="button"
            className={[styles['btn'], styles['btnGhost']].join(' ')}
            disabled={disabled}
            onClick={() =>
              confirmAction(
                `Réinitialiser les points de ${target} ?`,
                'Remise à zéro définitive sur les trois classements. Les manches et les victoires sont conservées.',
                () => void run(() => resetPoints(token, id), `Points de ${label} remis à zéro`),
              )
            }
          >
            Réinitialiser les points
          </button>
        )}
      </div>
    )
  }

  const manual = { platform, platform_user_id: userId.trim(), username: null }
  return (
    <section className={styles['panel']} aria-labelledby="moderation-title">
      <header className={styles['panelHeader']}>
        <h2 id="moderation-title" className={styles['panelTitle']}>
          <Prohibit size={22} weight="bold" aria-hidden="true" /> Modération
        </h2>
        <button
          type="button"
          className={styles['btn']}
          disabled={busy}
          onClick={() => void refresh()}
        >
          Actualiser
        </button>
      </header>
      <div className={styles['row']}>
        <label className={styles['field']}>
          <span className={styles['label']}>Rechercher un joueur</span>
          <input
            type="search"
            className={styles['input']}
            placeholder="Pseudo ou identifiant"
            maxLength={128}
            value={search.query}
            onChange={(e) => {
              setSearch({ query: e.target.value })
              setPlayers([])
              setLoading(!!e.target.value.trim())
              setError('')
              setNotice('')
            }}
          />
        </label>
        <label className={styles['field']}>
          <span className={styles['label']}>Durée du mute</span>
          <select
            className={styles['select']}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
          >
            {[1, 5, 15, 30, 60, 1440].map((n) => (
              <option key={n} value={n}>
                {n < 60 ? `${n} min` : `${n / 60} h`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className={styles['muted']}>
        Le mute suspend les commandes BIMZ. Le ban masque aussi le joueur des classements.
      </p>
      {error && (
        <p className={styles['error']} role="alert">
          {error}
        </p>
      )}
      {notice && <output className={styles['notice']}>{notice}</output>}
      {search.query.trim() &&
        (loading ? (
          <p>Recherche…</p>
        ) : players.length === 0 ? (
          <p>Aucun joueur trouvé.</p>
        ) : (
          <ul className={styles['list']}>
            {players.map((p) => (
              <li className={styles['moderationRow']} key={keyOf(p)}>
                <div className={styles['playerInfo']}>
                  <PlayerAvatar
                    player={{ ...p, username: p.username ?? p.platform_user_id }}
                    size={36}
                  />
                  <div>
                    <strong>{p.username}</strong>{' '}
                    {p.id !== null ? `${p.total_points} pts` : 'En jeu'}
                    <p className={styles['muted']}>{keyOf(p)}</p>
                  </div>
                </div>
                {controls(p, p.id)}
              </li>
            ))}
          </ul>
        ))}
      <details className={styles['simulation']}>
        <summary>Par identifiant plateforme</summary>
        <div className={styles['row']}>
          <label className={styles['field']}>
            Plateforme
            <select
              className={styles['select']}
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
            >
              {['web', 'youtube', 'tiktok'].map((site) => (
                <option key={site}>{site}</option>
              ))}
            </select>
          </label>
          <label className={styles['field']}>
            Identifiant plateforme
            <input
              className={styles['input']}
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              maxLength={128}
              placeholder="UC… ou session_id"
            />
          </label>
        </div>
        {controls(manual)}
      </details>
      <h3 className={styles['subCardTitle']}>Sanctions actives ({mutes.length + bans.length})</h3>
      {mutes.length + bans.length > 0 && (
        <ul className={styles['list']}>
          {[...mutes, ...bans].map((p) => (
            <li key={keyOf(p)} className={styles['moderationRow']}>
              <div>
                <strong>{p.username || p.platform_user_id}</strong>{' '}
                <span className={styles['badge']}>
                  {'expires_at' in p ? `Mute jusqu’au ${until(p as MuteEntry)}` : 'Banni'}
                </span>
                <p className={styles['muted']}>{keyOf(p)}</p>
              </div>
              {controls(p)}
            </li>
          ))}
        </ul>
      )}
      <dialog ref={dialog} className={styles['moderationDialog']} aria-labelledby="confirm-title">
        <h3 id="confirm-title">{pending?.title}</h3>
        <p>{pending?.detail}</p>
        <div className={styles['btnGroup']}>
          <button type="button" className={styles['btn']} onClick={() => dialog.current?.close()}>
            Annuler
          </button>
          <button
            type="button"
            className={[styles['btn'], styles['btnDanger']].join(' ')}
            onClick={() => {
              dialog.current?.close()
              pending?.apply()
            }}
          >
            Confirmer
          </button>
        </div>
      </dialog>
    </section>
  )
}
