import { type FormEvent, useState } from 'react'
import {
  FastForward,
  GameController,
  ArrowClockwise,
  FlagCheckered,
  Megaphone,
  Plus,
  X,
} from '@phosphor-icons/react'
import {
  type AdminStatusResponse,
  postAnnounce,
  postFinishGame,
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
  const rotationDirty = rotationDraft !== null
  const effectiveQueuePick = queuePick || status.rotation.registered_games[0] || ''

  function updateRotationDraft(patch: Partial<RotationDraft>) {
    setRotationDraft({
      pool,
      queue,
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

  async function endRound(replay: boolean) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (replay) {
        await postTiebreaker(token)
        setNotice('Revanche lancée avec les mêmes équipes.')
      } else {
        await postFinishGame(token)
        setNotice('Scores enregistrés. Retour en salle d’attente.')
      }
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Impossible de terminer la manche.')
    } finally {
      setBusy(false)
    }
  }

  async function handleAnnounce(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = announcement.trim()
    if (!trimmed || tooManyLines) {
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await postAnnounce(token, trimmed)
      setAnnouncement('')
      setNotice('Annonce diffusée sur le stream et sur /play.')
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
      })
      setRotationDraft(null)
      setNotice('Rotation enregistrée.')
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur lors de la sauvegarde.')
    } finally {
      setBusy(false)
    }
  }

  const queueEntries = toQueueEntries(queue)
  const canReplay = status.phase === 'PLAYING'
  const canFinish = canReplay || status.phase === 'TIEBREAKER'
  const tooManyLines = announcement.trim().split('\n').length > 6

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
              disabled={busy || !canFinish}
              onClick={() => endRound(false)}
            >
              <FlagCheckered size={18} weight="bold" aria-hidden="true" />
              Terminer la manche
            </button>
            <button
              type="button"
              className={styles['btn']}
              disabled={busy || !canReplay}
              onClick={() => endRound(true)}
            >
              <ArrowClockwise size={18} weight="bold" aria-hidden="true" />
              Revanche
            </button>
          </div>
        </div>
        <p className={styles['muted']}>
          <strong>Terminer</strong> enregistre les scores actuels et revient à l’attente.{' '}
          <strong>Revanche</strong> relance le même jeu à zéro avec les mêmes équipes.
        </p>
      </div>

      <form className={styles['subCard']} onSubmit={handleAnnounce}>
        <h3 className={styles['subCardTitle']}>Annonce sur le stream et /play</h3>
        <div className={styles['row']}>
          <label className={styles['field']}>
            <span className={styles['label']}>
              Message des organisateurs du jeu ({announcement.length}/200)
            </span>
            <textarea
              rows={3}
              aria-invalid={tooManyLines}
              className={styles['input']}
              value={announcement}
              onChange={(event) => setAnnouncement(event.target.value)}
              maxLength={200}
              placeholder="Ex. Prochaine manche dans 10 secondes !"
              disabled={busy}
            />
            {tooManyLines && (
              <span role="alert" className={styles['error']}>
                Six lignes maximum.
              </span>
            )}
          </label>
          <button
            type="submit"
            className={styles['btn']}
            disabled={busy || tooManyLines || announcement.trim().length === 0}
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
            <button
              type="submit"
              className={`${styles['btn']} ${styles['btnPrimary']}`}
              disabled={busy}
            >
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
