import { type FormEvent, useState } from 'react'
import {
  FastForward,
  GameController,
  Lightning,
  Megaphone,
  Plus,
  X,
} from '@phosphor-icons/react'
import {
  type AdminStatusResponse,
  postAnnounce,
  postNextGame,
  postTiebreaker,
  putRotation,
} from '../../api/adminClient'
import styles from './AdminPanels.module.css'

export interface SessionControlsProps {
  token: string
  status: AdminStatusResponse
  onStatusRefresh: () => void
}

interface QueueEntry {
  key: string
  gameId: string
}

interface RotationDraft {
  pool: string[]
  queue: string[]
  targetPlayers: number
}

function toQueueEntries(queue: string[]): QueueEntry[] {
  const counts = new Map<string, number>()
  return queue.map((gameId) => {
    const seen = (counts.get(gameId) ?? 0) + 1
    counts.set(gameId, seen)
    return { key: `${gameId}#${seen}`, gameId }
  })
}

export function SessionControls({ token, status, onStatusRefresh }: SessionControlsProps) {
  const [selectedGame, setSelectedGame] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const [rotationDraft, setRotationDraft] = useState<RotationDraft | null>(null)
  const [queuePick, setQueuePick] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const pool = rotationDraft?.pool ?? status.rotation.pool
  const queue = rotationDraft?.queue ?? status.rotation.queue
  const targetPlayers = rotationDraft?.targetPlayers ?? status.target_player_count
  const rotationDirty = rotationDraft !== null
  const effectiveQueuePick = queuePick || status.rotation.registered_games[0] || ''

  function updateRotationDraft(patch: Partial<RotationDraft>) {
    setRotationDraft({
      pool,
      queue,
      targetPlayers,
      ...patch,
    })
  }

  async function handleNextGame() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await postNextGame(token, selectedGame || null)
      setNotice(
        result.game_id
          ? `Transition effectuée vers ${result.game_id}.`
          : `Transition effectuée (${result.phase}).`,
      )
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur lors du changement de jeu.')
    } finally {
      setBusy(false)
    }
  }

  async function handleTiebreaker() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await postTiebreaker(token)
      setNotice(
        result.ok
          ? 'Tiebreaker déclenché.'
          : `Impossible de déclencher le tiebreaker (phase : ${result.phase}).`,
      )
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur tiebreaker.')
    } finally {
      setBusy(false)
    }
  }

  async function handleAnnounce(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = announcement.trim()
    if (!trimmed) {
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await postAnnounce(token, trimmed)
      setAnnouncement('')
      setNotice('Annonce diffusée à l’antenne.')
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur lors de l’annonce.')
    } finally {
      setBusy(false)
    }
  }

  function togglePoolGame(gameId: string) {
    const nextPool = pool.includes(gameId)
      ? pool.filter((item) => item !== gameId)
      : [...pool, gameId]
    updateRotationDraft({ pool: nextPool })
  }

  function addQueueGame() {
    if (!effectiveQueuePick) {
      return
    }
    updateRotationDraft({ queue: [...queue, effectiveQueuePick] })
  }

  function removeQueueAt(targetIndex: number) {
    updateRotationDraft({ queue: queue.filter((_, idx) => idx !== targetIndex) })
  }

  async function handleSaveRotation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await putRotation(token, {
        pool,
        queue,
        target_player_count: Math.max(0, Math.min(500, Math.trunc(targetPlayers))),
      })
      setRotationDraft(null)
      setNotice('Rotation et objectif de joueurs enregistrés.')
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur lors de la sauvegarde.')
    } finally {
      setBusy(false)
    }
  }

  const queueEntries = toQueueEntries(queue)
  const canTiebreak = status.phase === 'PLAYING'

  return (
    <section className={styles['panel']} aria-labelledby="session-controls-title">
      <header className={styles['panelHeader']}>
        <h2 id="session-controls-title" className={styles['panelTitle']}>
          <GameController size={22} weight="bold" aria-hidden="true" />
          Session &amp; Rotation
        </h2>
        <span className={`${styles['badge']} ${styles['badgeInfo']}`}>{status.phase}</span>
      </header>

      <div className={styles['subCard']}>
        <h3 className={styles['subCardTitle']}>Contrôle immédiat</h3>
        <div className={styles['row']}>
          <label className={styles['field']}>
            <span className={styles['label']}>Jeu à lancer</span>
            <select
              className={styles['select']}
              value={selectedGame}
              onChange={(event) => setSelectedGame(event.target.value)}
              disabled={busy}
            >
              <option value="">Suivant automatique (rotation)</option>
              {status.rotation.registered_games.map((gameId) => (
                <option key={gameId} value={gameId}>
                  {gameId}
                </option>
              ))}
            </select>
          </label>
          <div className={styles['btnGroup']}>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btnPrimary']}`}
              disabled={busy}
              onClick={handleNextGame}
            >
              <FastForward size={18} weight="bold" aria-hidden="true" />
              Lancer le jeu
            </button>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btnWarn']}`}
              disabled={busy || !canTiebreak}
              onClick={handleTiebreaker}
              title={canTiebreak ? 'Déclencher le tiebreaker' : 'Disponible uniquement en phase PLAYING'}
            >
              <Lightning size={18} weight="bold" aria-hidden="true" />
              Tiebreaker
            </button>
          </div>
        </div>
      </div>

      <form className={styles['subCard']} onSubmit={handleAnnounce}>
        <h3 className={styles['subCardTitle']}>Annonce à l’antenne</h3>
        <div className={styles['row']}>
          <label className={styles['field']}>
            <span className={styles['label']}>Message toast (max 200 caractères)</span>
            <input
              type="text"
              className={styles['input']}
              value={announcement}
              onChange={(event) => setAnnouncement(event.target.value)}
              maxLength={200}
              placeholder="Ex. Prochaine manche dans 10 secondes !"
              disabled={busy}
            />
          </label>
          <button
            type="submit"
            className={styles['btn']}
            disabled={busy || announcement.trim().length === 0}
          >
            <Megaphone size={18} weight="bold" aria-hidden="true" />
            Diffuser
          </button>
        </div>
      </form>

      <form className={styles['subCard']} onSubmit={handleSaveRotation}>
        <div className={styles['subCardHeader']}>
          <h3 className={styles['subCardTitle']}>Pool de rotation &amp; File</h3>
          {rotationDirty && (
            <span className={`${styles['badge']} ${styles['badgeWarn']}`}>Non enregistré</span>
          )}
        </div>

        <div className={styles['formGrid']}>
          <div>
            <span className={styles['label']}>Jeux actifs dans le pool</span>
            <div className={styles['chips']} style={{ marginTop: '0.4rem' }}>
              {status.rotation.registered_games.map((gameId) => {
                const active = pool.includes(gameId)
                return (
                  <label key={gameId} className={styles['checkRow']}>
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => togglePoolGame(gameId)}
                      disabled={busy}
                    />
                    <span className={styles['mono']}>{gameId}</span>
                  </label>
                )
              })}
            </div>
          </div>

          <div className={styles['row']}>
            <label className={styles['field']}>
              <span className={styles['label']}>Ajouter à la file prioritaire</span>
              <select
                className={styles['select']}
                value={effectiveQueuePick}
                onChange={(event) => setQueuePick(event.target.value)}
                disabled={busy}
              >
                {status.rotation.registered_games.map((gameId) => (
                  <option key={gameId} value={gameId}>
                    {gameId}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={styles['btn']}
              onClick={addQueueGame}
              disabled={busy || !effectiveQueuePick}
            >
              <Plus size={16} weight="bold" aria-hidden="true" />
              Ajouter
            </button>
          </div>

          {queueEntries.length > 0 ? (
            <div className={styles['chips']} aria-label="File d’attente des jeux">
              {queueEntries.map((entry, idx) => (
                <span key={entry.key} className={styles['chip']}>
                  {entry.gameId}
                  <button
                    type="button"
                    className={styles['chipRemove']}
                    onClick={() => removeQueueAt(idx)}
                    aria-label={`Retirer ${entry.gameId} de la file`}
                  >
                    <X size={14} weight="bold" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className={styles['muted']}>File prioritaire vide (ordre du pool utilisé).</p>
          )}

          <div className={styles['row']}>
            <label className={styles['field']}>
              <span className={styles['label']}>Objectif de joueurs simultanés (0–500)</span>
              <input
                type="number"
                className={styles['input']}
                min={0}
                max={500}
                value={targetPlayers}
                onChange={(event) => {
                  updateRotationDraft({ targetPlayers: Number(event.target.value) })
                }}
                disabled={busy}
              />
            </label>
            <button type="submit" className={`${styles['btn']} ${styles['btnPrimary']}`} disabled={busy}>
              Enregistrer la rotation
            </button>
          </div>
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
