import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { Prohibit, UserCheck } from '@phosphor-icons/react'
import { type BanEntry, fetchBans, postBan } from '../../api/adminClient'
import styles from './AdminPanels.module.css'

export interface ModerationPanelProps {
  token: string
}

export function ModerationPanel({ token }: ModerationPanelProps) {
  const [bans, setBans] = useState<BanEntry[]>([])
  const [platform, setPlatform] = useState('youtube')
  const [userId, setUserId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const reloadBans = useCallback(async () => {
    try {
      const list = await fetchBans(token)
      setBans(list)
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur chargement des bans.')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const list = await fetchBans(token, controller.signal)
        if (!controller.signal.aborted) {
          setBans(list)
          setLoading(false)
        }
      } catch (failure: unknown) {
        if (!controller.signal.aborted) {
          setError(failure instanceof Error ? failure.message : 'Erreur chargement des bans.')
          setLoading(false)
        }
      }
    }
    void load()
    return () => {
      controller.abort()
    }
  }, [token])

  async function handleBanSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmedId = userId.trim()
    if (!trimmedId) {
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await postBan(token, {
        platform,
        platform_user_id: trimmedId,
        banned: true,
      })
      setUserId('')
      setNotice(`Utilisateur ${platform}:${trimmedId} banni.`)
      await reloadBans()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur lors du bannissement.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUnban(entry: BanEntry) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await postBan(token, {
        platform: entry.platform,
        platform_user_id: entry.platform_user_id,
        banned: false,
      })
      setNotice(`Utilisateur ${entry.platform}:${entry.platform_user_id} débanni.`)
      await reloadBans()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur lors du débannissement.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={styles['panel']} aria-labelledby="moderation-title">
      <header className={styles['panelHeader']}>
        <h2 id="moderation-title" className={styles['panelTitle']}>
          <Prohibit size={22} weight="bold" aria-hidden="true" />
          Modération
        </h2>
        <span className={styles['badge']}>{bans.length} banni(s)</span>
      </header>

      <form className={styles['subCard']} onSubmit={handleBanSubmit}>
        <h3 className={styles['subCardTitle']}>Bannir un joueur</h3>
        <div className={styles['row']}>
          <label className={styles['field']}>
            <span className={styles['label']}>Plateforme</span>
            <select
              className={styles['select']}
              value={platform}
              onChange={(event) => setPlatform(event.target.value)}
              disabled={busy}
            >
              <option value="youtube">youtube</option>
              <option value="tiktok">tiktok</option>
              <option value="web">web</option>
            </select>
          </label>
          <label className={styles['field']}>
            <span className={styles['label']}>Identifiant plateforme (platform_user_id)</span>
            <input
              type="text"
              className={styles['input']}
              value={userId}
              onChange={(event) => setUserId(event.target.value)}
              maxLength={128}
              placeholder="UC... ou session_id"
              disabled={busy}
            />
          </label>
          <button
            type="submit"
            className={`${styles['btn']} ${styles['btnDanger']}`}
            disabled={busy || userId.trim().length === 0}
          >
            <Prohibit size={16} weight="bold" aria-hidden="true" />
            Bannir
          </button>
        </div>
      </form>

      <div className={styles['subCard']}>
        <h3 className={styles['subCardTitle']}>Liste noire active</h3>
        {loading && <p className={styles['muted']}>Chargement…</p>}
        {!loading && bans.length === 0 && (
          <p className={styles['muted']}>Aucun joueur banni actuellement.</p>
        )}
        {bans.length > 0 && (
          <ul className={styles['list']}>
            {bans.map((entry) => (
              <li
                key={`${entry.platform}:${entry.platform_user_id}`}
                className={styles['listItem']}
              >
                <div>
                  <span className={styles['badge']}>{entry.platform}</span>{' '}
                  <strong className={styles['mono']}>
                    {entry.username ?? entry.platform_user_id}
                  </strong>
                  {entry.username && (
                    <span className={`${styles['muted']} ${styles['mono']}`}>
                      {' '}
                      ({entry.platform_user_id})
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btnGhost']}`}
                  disabled={busy}
                  onClick={() => void handleUnban(entry)}
                >
                  <UserCheck size={16} weight="bold" aria-hidden="true" />
                  Débannir
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && (
        <p className={styles['error']} role="alert">
          {error}
        </p>
      )}
      {notice && <output className={styles['notice']}>{notice}</output>}
    </section>
  )
}
