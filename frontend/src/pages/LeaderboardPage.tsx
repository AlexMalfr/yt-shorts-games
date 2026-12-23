import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowsClockwise,
  CaretLeft,
  CaretRight,
  Crown,
  Fire,
  GameController,
  MagnifyingGlass,
  Trophy,
  Users,
  X,
} from '@phosphor-icons/react'
import {
  computeWinRate,
  fetchLeaderboard,
  fetchRecentMatches,
  formatDateTime,
  formatGameName,
  formatPlatformLabel,
  formatWinnerLabel,
  type LeaderboardEntry,
  type LeaderboardPeriod,
  type MatchSummary,
} from '../api/companionClient'
import { PlayerAvatar } from '../components/sdk/PlayerAvatar'
import styles from './LeaderboardPage.module.css'

const PAGE_SIZE = 20
const SEARCH_DEBOUNCE_MS = 220

const PERIOD_OPTIONS: Array<{ id: LeaderboardPeriod; label: string }> = [
  { id: 'all', label: 'Tout temps' },
  { id: 'weekly', label: '7 jours' },
  { id: 'daily', label: '24 heures' },
]

interface BoardState {
  key: string
  entries: LeaderboardEntry[]
  total: number
  error: string
}

interface MatchesState {
  tick: number
  matches: MatchSummary[]
  error: string
}

function getRankTierClass(rank: number): string | undefined {
  if (rank === 1) {
    return styles['rankGold']
  }
  if (rank === 2) {
    return styles['rankSilver']
  }
  if (rank === 3) {
    return styles['rankBronze']
  }
  return undefined
}

export function LeaderboardPage() {
  const [period, setPeriod] = useState<LeaderboardPeriod>('all')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [reloadTick, setReloadTick] = useState(0)

  const [boardState, setBoardState] = useState<BoardState | null>(null)
  const [matchesState, setMatchesState] = useState<MatchesState | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim())
      setOffset(0)
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [searchInput])

  const boardRequestKey = `${period}:${offset}:${debouncedQuery}:${reloadTick}`

  useEffect(() => {
    const controller = new AbortController()
    const key = `${period}:${offset}:${debouncedQuery}:${reloadTick}`

    async function loadBoard() {
      try {
        const data = await fetchLeaderboard(
          {
            period,
            limit: PAGE_SIZE,
            offset,
            q: debouncedQuery,
          },
          controller.signal,
        )
        if (!controller.signal.aborted) {
          setBoardState({
            key,
            entries: data.items,
            total: data.total,
            error: '',
          })
        }
      } catch (failure: unknown) {
        if (!controller.signal.aborted) {
          setBoardState({
            key,
            entries: [],
            total: 0,
            error:
              failure instanceof Error
                ? failure.message
                : 'Impossible de charger le classement.',
          })
        }
      }
    }

    void loadBoard()
    return () => {
      controller.abort()
    }
  }, [period, offset, debouncedQuery, reloadTick])

  useEffect(() => {
    const controller = new AbortController()
    const tick = reloadTick

    async function loadMatches() {
      try {
        const data = await fetchRecentMatches(10, controller.signal)
        if (!controller.signal.aborted) {
          setMatchesState({ tick, matches: data, error: '' })
        }
      } catch (failure: unknown) {
        if (!controller.signal.aborted) {
          setMatchesState({
            tick,
            matches: [],
            error:
              failure instanceof Error
                ? failure.message
                : 'Impossible de charger les manches récentes.',
          })
        }
      }
    }

    void loadMatches()
    return () => {
      controller.abort()
    }
  }, [reloadTick])

  const loadingBoard = boardState === null || boardState.key !== boardRequestKey
  const entries = boardState?.entries ?? []
  const total = boardState?.total ?? 0
  const boardError =
    boardState !== null && boardState.key === boardRequestKey ? boardState.error : ''

  const loadingMatches = matchesState === null || matchesState.tick !== reloadTick
  const matches = matchesState?.matches ?? []
  const matchesError =
    matchesState !== null && matchesState.tick === reloadTick ? matchesState.error : ''

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const currentPage = Math.floor(offset / PAGE_SIZE) + 1
  const canGoPrev = offset > 0
  const canGoNext = offset + PAGE_SIZE < total

  const handlePeriodChange = (nextPeriod: LeaderboardPeriod) => {
    setPeriod(nextPeriod)
    setOffset(0)
  }

  return (
    <main className={styles['page']}>
      <header className={styles['hero']}>
        <div className={styles['heroTitleGroup']}>
          <span className={styles['heroIcon']} aria-hidden="true">
            <Trophy size={28} weight="fill" />
          </span>
          <div>
            <h1 className={styles['title']}>CLASSEMENT GÉNÉRAL</h1>
            <p className={styles['subtitle']}>
              Les meilleurs joueurs de l’arène YouTube, TikTok et Web en direct.
            </p>
          </div>
        </div>

        <button
          type="button"
          className={styles['refreshBtn']}
          onClick={() => setReloadTick((prev) => prev + 1)}
          aria-label="Actualiser le classement"
        >
          <ArrowsClockwise size={18} weight="bold" aria-hidden="true" />
          <span>Actualiser</span>
        </button>
      </header>

      <div className={styles['layout']}>
        <section className={styles['boardCard']} aria-label="Tableau des scores">
          <div className={styles['toolbar']}>
            <div className={styles['periodTabs']} role="tablist" aria-label="Période">
              {PERIOD_OPTIONS.map((option) => {
                const active = period === option.id
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={[
                      styles['periodTab'],
                      active ? styles['periodTabActive'] : undefined,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => handlePeriodChange(option.id)}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>

            <div className={styles['searchWrap']}>
              <MagnifyingGlass
                size={18}
                weight="bold"
                className={styles['searchIcon']}
                aria-hidden="true"
              />
              <input
                type="search"
                className={styles['searchInput']}
                value={searchInput}
                placeholder="Rechercher un pseudo..."
                aria-label="Rechercher un joueur"
                maxLength={80}
                onChange={(event) => setSearchInput(event.target.value)}
              />
              {searchInput.length > 0 ? (
                <button
                  type="button"
                  className={styles['clearSearchBtn']}
                  onClick={() => setSearchInput('')}
                  aria-label="Effacer la recherche"
                >
                  <X size={15} weight="bold" />
                </button>
              ) : null}
            </div>
          </div>

          <div className={styles['metaRow']}>
            <span className={styles['totalBadge']}>
              {total} {total > 1 ? 'joueurs classés' : 'joueur classé'}
            </span>
            {debouncedQuery.length > 0 ? (
              <span className={styles['filterHint']}>
                Filtre : « {debouncedQuery} »
              </span>
            ) : null}
          </div>

          {boardError ? (
            <div className={styles['stateBox']} role="alert">
              <p className={styles['errorText']}>{boardError}</p>
              <button
                type="button"
                data-cta
                className={styles['retryBtn']}
                onClick={() => setReloadTick((prev) => prev + 1)}
              >
                Réessayer
              </button>
            </div>
          ) : loadingBoard ? (
            <div className={styles['stateBox']} aria-busy="true">
              <p className={styles['mutedText']}>Chargement du classement…</p>
            </div>
          ) : entries.length === 0 ? (
            <div className={styles['stateBox']}>
              <p className={styles['mutedText']}>
                {debouncedQuery.length > 0
                  ? 'Aucun joueur ne correspond à cette recherche.'
                  : 'Aucun score enregistré sur cette période.'}
              </p>
            </div>
          ) : (
            <ul className={styles['list']}>
              {entries.map((entry) => {
                const winRate = computeWinRate(entry.games_won, entry.games_played)
                const rankTier = getRankTierClass(entry.rank)
                return (
                  <li key={entry.id}>
                    <Link to={`/profile/${entry.id}`} className={styles['row']}>
                      <span
                        className={[styles['rankBadge'], rankTier]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {entry.rank === 1 ? (
                          <Crown size={15} weight="fill" aria-hidden="true" />
                        ) : null}
                        <span>#{entry.rank}</span>
                      </span>

                      <PlayerAvatar
                        player={{
                          username: entry.username,
                          avatar_url: entry.avatar_url,
                          avatar_seed: entry.avatar_seed,
                          platform: entry.platform,
                          team: null,
                        }}
                        size={42}
                        showTeamRing={false}
                      />

                      <div className={styles['playerInfo']}>
                        <div className={styles['playerTop']}>
                          <span className={styles['username']}>{entry.username}</span>
                          <span className={styles['platformPill']}>
                            {formatPlatformLabel(entry.platform)}
                          </span>
                        </div>
                        <span className={styles['playerSub']}>
                          {entry.games_won}V / {entry.games_played}P ({winRate}%)
                        </span>
                      </div>

                      <div className={styles['pointsBox']}>
                        <span className={styles['pointsValue']}>{entry.total_points}</span>
                        <span className={styles['pointsUnit']}>PTS</span>
                      </div>
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}

          {total > PAGE_SIZE ? (
            <div className={styles['pagination']}>
              <button
                type="button"
                className={styles['pageBtn']}
                disabled={!canGoPrev || loadingBoard}
                onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
              >
                <CaretLeft size={16} weight="bold" aria-hidden="true" />
                <span>Précédent</span>
              </button>

              <span className={styles['pageStatus']}>
                Page {currentPage} / {totalPages}
              </span>

              <button
                type="button"
                className={styles['pageBtn']}
                disabled={!canGoNext || loadingBoard}
                onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
              >
                <span>Suivant</span>
                <CaretRight size={16} weight="bold" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </section>

        <aside className={styles['matchesCard']} aria-label="Manches récentes">
          <div className={styles['matchesHeader']}>
            <GameController size={22} weight="duotone" color="var(--team-a)" aria-hidden="true" />
            <h2 className={styles['sectionTitle']}>DERNIÈRES MANCHES</h2>
          </div>

          {matchesError ? (
            <p className={styles['errorText']} role="alert">
              {matchesError}
            </p>
          ) : loadingMatches ? (
            <p className={styles['mutedText']}>Chargement des manches…</p>
          ) : matches.length === 0 ? (
            <p className={styles['mutedText']}>Aucune manche enregistrée.</p>
          ) : (
            <ul className={styles['matchesList']}>
              {matches.map((match) => (
                <li key={match.id} className={styles['matchItem']}>
                  <div className={styles['matchTop']}>
                    <span className={styles['matchGame']}>
                      {formatGameName(match.game_id)}
                    </span>
                    <span className={styles['matchTime']}>
                      {formatDateTime(match.ended_at)}
                    </span>
                  </div>

                  <div className={styles['matchWinner']}>
                    <Trophy size={14} weight="fill" color="var(--score)" aria-hidden="true" />
                    <span>
                      {formatWinnerLabel(
                        match.winner_label,
                        match.summary_json,
                        match.winner_username,
                      )}
                    </span>
                  </div>

                  <div className={styles['matchMeta']}>
                    <span className={styles['metaChip']}>
                      <Users size={13} weight="bold" aria-hidden="true" />
                      {match.player_count}
                    </span>
                    {match.had_tiebreaker ? (
                      <span className={[styles['metaChip'], styles['tieChip']].join(' ')}>
                        <Fire size={13} weight="fill" aria-hidden="true" />
                        Revanche
                      </span>
                    ) : null}
                    {match.unranked ? (
                      <span className={[styles['metaChip'], styles['unrankedChip']].join(' ')}>
                        Non classée
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </main>
  )
}
