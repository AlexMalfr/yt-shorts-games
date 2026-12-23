import { type FormEvent, useState } from 'react'
import { Play, Robot, Stop } from '@phosphor-icons/react'
import {
  type SimulatorConfigRequest,
  type AdminStatusResponse,
  putRotation,
  putSimulatorConfig,
} from '../../api/adminClient'
import styles from './AdminPanels.module.css'

export interface BotSimulatorPanelProps {
  token: string
  status: AdminStatusResponse
  onStatusRefresh: () => void
}

export function BotSimulatorPanel({ token, status, onStatusRefresh }: BotSimulatorPanelProps) {
  const { simulator } = status
  const [targetDraft, setTargetDraft] = useState<string | null>(null)
  const target = targetDraft ?? String(status.target_player_count)
  const simulated = status.active_players_count - status.human_count - status.filler_count
  const [draft, setDraft] = useState<SimulatorConfigRequest | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const enabled = draft?.enabled ?? simulator.enabled
  const count = draft?.count ?? simulator.count
  const ratePerSec = draft?.rate_per_sec ?? simulator.rate_per_sec
  const unranked = draft?.unranked ?? simulator.unranked

  function updateDraft(patch: Partial<SimulatorConfigRequest>) {
    setDraft({
      enabled,
      count,
      rate_per_sec: ratePerSec,
      unranked,
      ...patch,
    })
  }

  async function applyConfig(nextEnabled: boolean) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const clampedCount = Math.max(0, Math.min(200, Math.trunc(count)))
      const clampedRate = Math.max(0, Math.min(50, ratePerSec))
      await putSimulatorConfig(token, {
        enabled: nextEnabled,
        count: clampedCount,
        rate_per_sec: clampedRate,
        unranked,
      })
      setDraft(null)
      setNotice(nextEnabled ? 'Simulateur de bots mis à jour.' : 'Simulateur de bots arrêté.')
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur simulateur.')
    } finally {
      setBusy(false)
    }
  }

  async function saveTarget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await putRotation(token, { target_player_count: Number(target) })
      setTargetDraft(null)
      setNotice('Minimum enregistré.')
      onStatusRefresh()
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Erreur de remplissage.')
    } finally {
      setBusy(false)
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void applyConfig(enabled)
  }

  return (
    <section className={styles['panel']} aria-labelledby="bot-simulator-title">
      <header className={styles['panelHeader']}>
        <h2 id="bot-simulator-title" className={styles['panelTitle']}>
          <Robot size={22} weight="bold" aria-hidden="true" />
          Bots automatiques
        </h2>
      </header>

      <p className={styles['population']}>
        <strong>{status.human_count}</strong> joueur{status.human_count === 1 ? '' : 's'}
        <span aria-hidden> + </span>
        <strong>{status.filler_count}</strong> bot{status.filler_count === 1 ? '' : 's'}
        {simulated > 0 && <span> + {simulated} en simulation</span>}
      </p>
      <form className={styles['formGrid']} onSubmit={saveTarget}>
        <div className={styles['row']}>
          <label className={styles['field']}>
            <span className={styles['label']}>Minimum de participants</span>
            <input
              type="number"
              min={0}
              max={500}
              step={1}
              required
              className={styles['input']}
              value={target}
              onChange={(event) => {
                setNotice('')
                setTargetDraft(event.target.value)
              }}
              disabled={busy}
            />
          </label>
          <button
            type="submit"
            className={[styles['btn'], styles['btnPrimary']].join(' ')}
            disabled={busy || Number(target) === status.target_player_count}
          >
            Enregistrer
          </button>
        </div>
        <p className={styles['muted']}>
          Les bots complètent le groupe 4 s avant le départ et cèdent leur place aux joueurs. 0
          désactive le remplissage. Les manches jouées avec ces bots sont non classées.
        </p>
      </form>

      <details className={styles['simulation']}>
        <summary>Simulateur de chat {simulator.running ? '(actif)' : '(tests avancés)'}</summary>
        <p className={styles['muted']}>
          Messages émis depuis le démarrage :{' '}
          <strong className={styles['mono']}>{simulator.emitted_count}</strong>
        </p>

        <form className={styles['formGrid']} onSubmit={handleSubmit}>
          <label className={styles['checkRow']}>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => updateDraft({ enabled: event.target.checked })}
              disabled={busy}
            />
            Activer le simulateur de bots
          </label>

          <div className={styles['field']}>
            <label htmlFor="bot-count-range" className={styles['label']}>
              Nombre de bots (0–200)
            </label>
            <div className={styles['sliderRow']}>
              <input
                id="bot-count-range"
                type="range"
                className={styles['range']}
                min={0}
                max={200}
                value={count}
                onChange={(event) => updateDraft({ count: Number(event.target.value) })}
                disabled={busy}
              />
              <input
                type="number"
                className={`${styles['input']} ${styles['numberCompact']}`}
                min={0}
                max={200}
                aria-label="Nombre de bots exact"
                value={count}
                onChange={(event) => updateDraft({ count: Number(event.target.value) })}
                disabled={busy}
              />
            </div>
          </div>

          <label className={styles['field']}>
            <span className={styles['label']}>Débit (messages / seconde, 0–50)</span>
            <input
              type="number"
              className={styles['input']}
              min={0}
              max={50}
              step={0.5}
              value={ratePerSec}
              onChange={(event) => updateDraft({ rate_per_sec: Number(event.target.value) })}
              disabled={busy}
            />
          </label>

          <label className={styles['checkRow']}>
            <input
              type="checkbox"
              checked={unranked}
              onChange={(event) => updateDraft({ unranked: event.target.checked })}
              disabled={busy}
            />
            Manches non-classées (protège le leaderboard)
          </label>

          <div className={styles['btnGroup']}>
            <button
              type="submit"
              className={`${styles['btn']} ${styles['btnPrimary']}`}
              disabled={busy}
            >
              <Play size={16} weight="bold" aria-hidden="true" />
              Appliquer
            </button>
            {simulator.running && (
              <button
                type="button"
                className={`${styles['btn']} ${styles['btnDanger']}`}
                disabled={busy}
                onClick={() => void applyConfig(false)}
              >
                <Stop size={16} weight="bold" aria-hidden="true" />
                Arrêter
              </button>
            )}
          </div>
        </form>
      </details>

      {error && (
        <p className={styles['error']} role="alert">
          {error}
        </p>
      )}
      {notice && <output className={styles['notice']}>{notice}</output>}
    </section>
  )
}
