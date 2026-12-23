import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarBlank,
  Crown,
  Fire,
  GameController,
  Medal,
  Prohibit,
  Sparkle,
  Star,
  Trophy,
} from '@phosphor-icons/react'
import {
  CompanionApiError,
  computeWinRate,
  fetchPlayerProfile,
  formatDateTime,
  formatGameName,
  formatLongDate,
  formatPlatformLabel,
  formatWinnerLabel,
  type PlayerProfile,
} from '../api/companionClient'
import { PlayerAvatar } from '../components/sdk/PlayerAvatar'
import styles from './ProfilePage.module.css'

interface ProfileState {
  key: string
  profile: PlayerProfile | null
  notFound: boolean
  error: string
}

function renderBadgeIcon(badgeId: string) {
  switch (badgeId) {
    case 'first_win':
      return <Trophy size={22} weight="fill" aria-hidden="true" />
    case 'veteran_10':
      return <Medal size={22} weight="fill" aria-hidden="true" />
    case 'top_10':
      return <Crown size={22} weight="fill" aria-hidden="true" />
    case 'centurion':
      return <Star size={22} weight="fill" aria-hidden="true" />
    case 'win_streak_3':
      return <Fire size={22} weight="fill" aria-hidden="true" />
    default:
      return <Sparkle size={22} weight="fill" aria-hidden="true" />
  }
}

export function ProfilePage() {
  const { id } = useParams()
  const [reloadTick, setReloadTick] = useState(0)
  const [profileState, setProfileState] = useState<ProfileState | null>(null)

  const requestKey = id ? `${id}:${reloadTick}` : ''

  useEffect(() => {
    if (!id) {
      return undefined
    }

    const controller = new AbortController()
    const key = `${id}:${reloadTick}`
    const targetId = id

    async function loadProfile() {
      try {
        const data = await fetchPlayerProfile(targetId, controller.signal)
        if (!controller.signal.aborted) {
          setProfileState({ key, profile: data, notFound: false, error: '' })
        }
      } catch (failure: unknown) {
        if (controller.signal.aborted) {
          return
        }
        if (
          failure instanceof CompanionApiError &&
          (failure.status === 404 || failure.status === 422)
        ) {
          setProfileState({ key, profile: null, notFound: true, error: '' })
          return
        }
        setProfileState({
          key,
          profile: null,
          notFound: false,
          error:
            failure instanceof Error
              ? failure.message
              : 'Impossible de charger ce profil.',
        })
      }
    }

    void loadProfile()
    return () => {
      controller.abort()
    }
  }, [id, reloadTick])

  const loading = Boolean(id) && (profileState === null || profileState.key !== requestKey)
  const currentState = profileState?.key === requestKey ? profileState : null
  const profile = currentState?.profile ?? null
  const notFound = !id || (currentState?.notFound ?? false)
  const error = currentState?.error ?? ''

  if (loading) {
    return (
      <main className={styles['page']}>
        <Link to="/leaderboard" className={styles['backLink']}>
          <ArrowLeft size={16} weight="bold" aria-hidden="true" />
          <span>Retour au classement</span>
        </Link>
        <section className={styles['stateCard']} aria-busy="true">
          <p className={styles['mutedText']}>Chargement du profil joueur…</p>
        </section>
      </main>
    )
  }

  if (notFound || !profile) {
    return (
      <main className={styles['page']}>
        <Link to="/leaderboard" className={styles['backLink']}>
          <ArrowLeft size={16} weight="bold" aria-hidden="true" />
          <span>Retour au classement</span>
        </Link>
        <section className={styles['stateCard']}>
          <h1 className={styles['stateTitle']}>
            {error ? 'ERREUR DE CHARGEMENT' : 'JOUEUR INTROUVABLE'}
          </h1>
          <p className={styles['mutedText']}>
            {error || 'Ce profil n’existe pas ou n’est pas disponible dans le classement.'}
          </p>
          <div className={styles['stateActions']}>
            {error ? (
              <button
                type="button"
                data-cta
                className={styles['primaryBtn']}
                onClick={() => setReloadTick((prev) => prev + 1)}
              >
                Réessayer
              </button>
            ) : null}
            <Link to="/leaderboard" className={styles['secondaryBtn']}>
              Voir le classement
            </Link>
          </div>
        </section>
      </main>
    )
  }

  const winRate = computeWinRate(profile.games_won, profile.games_played)

  return (
    <main className={styles['page']}>
      <Link to="/leaderboard" className={styles['backLink']}>
        <ArrowLeft size={16} weight="bold" aria-hidden="true" />
        <span>Retour au classement</span>
      </Link>

      <section className={styles['heroCard']} aria-label="Identité du joueur">
        <PlayerAvatar
          player={{
            username: profile.username,
            avatar_url: profile.avatar_url,
            avatar_seed: profile.avatar_seed,
            platform: profile.platform,
            team: null,
          }}
          size={84}
          showTeamRing={false}
        />

        <div className={styles['heroInfo']}>
          <div className={styles['heroTop']}>
            <h1 className={styles['username']}>{profile.username}</h1>
            <span className={styles['platformPill']}>
              {formatPlatformLabel(profile.platform)}
            </span>
            {profile.rank !== null && <span className={styles['rankPill']}>Rang #{profile.rank}</span>}
            {profile.is_banned ? (
              <span className={styles['bannedPill']}>
                <Prohibit size={14} weight="bold" aria-hidden="true" />
                <span>Banni</span>
              </span>
            ) : null}
          </div>

          <div className={styles['heroDates']}>
            <span className={styles['dateItem']}>
              <CalendarBlank size={15} weight="bold" aria-hidden="true" />
              Inscrit le {formatLongDate(profile.created_at)}
            </span>
            <span className={styles['dateItem']}>
              Dernière activité : {formatDateTime(profile.last_seen_at)}
            </span>
          </div>
        </div>
      </section>

      <section className={styles['statsGrid']} aria-label="Statistiques globales">
        <div className={styles['statCard']}>
          <span className={styles['statLabel']}>Classement</span>
          <span className={[styles['statValue'], styles['statScore']].join(' ')}>
            {profile.rank === null ? 'Hors classement' : `#${profile.rank}`}
          </span>
        </div>
        <div className={styles['statCard']}>
          <span className={styles['statLabel']}>Points totaux</span>
          <span className={[styles['statValue'], styles['statScore']].join(' ')}>
            {profile.total_points}
          </span>
        </div>
        <div className={styles['statCard']}>
          <span className={styles['statLabel']}>Victoires</span>
          <span className={[styles['statValue'], styles['statPrimary']].join(' ')}>
            {profile.games_won}
            <span className={styles['statHint']}> ({winRate}%)</span>
          </span>
        </div>
        <div className={styles['statCard']}>
          <span className={styles['statLabel']}>Parties jouées</span>
          <span className={styles['statValue']}>{profile.games_played}</span>
        </div>
      </section>

      <div className={styles['sectionsGrid']}>
        <section className={styles['card']} aria-label="Badges obtenus">
          <div className={styles['cardHeader']}>
            <Medal size={22} weight="duotone" color="var(--score)" aria-hidden="true" />
            <h2 className={styles['sectionTitle']}>BADGES</h2>
          </div>

          {profile.badges.length === 0 ? (
            <p className={styles['mutedText']}>
              Aucun badge débloqué pour le moment.
            </p>
          ) : (
            <ul className={styles['badgeList']}>
              {profile.badges.map((badge) => (
                <li key={badge.id} className={styles['badgeItem']}>
                  <span className={styles['badgeIcon']}>
                    {renderBadgeIcon(badge.id)}
                  </span>
                  <div className={styles['badgeText']}>
                    <span className={styles['badgeName']}>{badge.name}</span>
                    <span className={styles['badgeDesc']}>{badge.description}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={styles['card']} aria-label="Manches récentes">
          <div className={styles['cardHeader']}>
            <GameController
              size={22}
              weight="duotone"
              color="var(--team-a)"
              aria-hidden="true"
            />
            <h2 className={styles['sectionTitle']}>DERNIÈRES MANCHES</h2>
          </div>

          {profile.recent_matches.length === 0 ? (
            <p className={styles['mutedText']}>
              Aucune manche enregistrée pour ce joueur.
            </p>
          ) : (
            <ul className={styles['matchList']}>
              {profile.recent_matches.map((match) => (
                <li key={match.match_id} className={styles['matchRow']}>
                  <div className={styles['matchMain']}>
                    <div className={styles['matchTop']}>
                      <span className={styles['matchGame']}>
                        {formatGameName(match.game_id)}
                      </span>
                      <span
                        className={[
                          styles['outcomePill'],
                          match.is_winner
                            ? styles['outcomeWin']
                            : styles['outcomeLoss'],
                        ].join(' ')}
                      >
                        {match.is_winner ? 'Victoire' : 'Participation'}
                      </span>
                      {match.team === 'team_a' ? (
                        <span className={[styles['teamPill'], styles['teamA']].join(' ')}>
                          Équipe A
                        </span>
                      ) : match.team === 'team_b' ? (
                        <span className={[styles['teamPill'], styles['teamB']].join(' ')}>
                          Équipe B
                        </span>
                      ) : null}
                      {match.unranked ? (
                        <span className={styles['unrankedPill']}>Non classée</span>
                      ) : null}
                    </div>

                    <div className={styles['matchSub']}>
                      <span>
                        Vainqueur :{' '}
                        {formatWinnerLabel(
                          match.winner_label,
                          undefined,
                          match.winner_username,
                        )}
                      </span>
                      <span>{formatDateTime(match.ended_at)}</span>
                    </div>
                  </div>

                  <div className={styles['matchScores']}>
                    <span className={styles['pointsAwarded']}>
                      +{match.points_awarded} pts
                    </span>
                    <span className={styles['gameScore']}>
                      Score : {match.game_score}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  )
}
