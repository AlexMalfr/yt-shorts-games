import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Clock,
  Fire,
  HandWaving,
  PencilSimple,
  Trophy,
  Users,
} from '@phosphor-icons/react';
import { CommandBar } from '../components/play/CommandBar';
import { IdentityModal } from '../components/play/IdentityModal';
import { GameCanvasStage } from '../components/sdk/GameCanvasStage';
import { PlayerAvatar } from '../components/sdk/PlayerAvatar';
import { useGameSocket } from '../hooks/useGameSocket';
import { usePlayerIdentity } from '../hooks/usePlayerIdentity';
import { getGameClient } from '../sdk/registry';
import type { Phase, TeamsPayload } from '../sdk/types';
import styles from './PlayPage.module.css';

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function formatTimeLeft(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  if (mins > 0) {
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }
  return `${secs}s`;
}

function getPhaseLabel(phase: Phase): string {
  switch (phase) {
    case 'INTERMISSION':
      return 'Intermission';
    case 'PLAYING':
      return 'En jeu';
    case 'TIEBREAKER':
      return 'Tie-breaker';
    case 'RESULTS':
      return 'Résultats';
  }
}

function getPhaseClass(phase: Phase): string {
  switch (phase) {
    case 'INTERMISSION':
      return styles['phaseIntermission'] ?? '';
    case 'PLAYING':
      return styles['phasePlaying'] ?? '';
    case 'TIEBREAKER':
      return styles['phaseTiebreaker'] ?? '';
    case 'RESULTS':
      return styles['phaseResults'] ?? '';
  }
}

function resolveWinnerLabel(
  winnerLabel: string | null,
  teams: TeamsPayload | null,
  awardsMap: Record<string, unknown> | null,
): string {
  if (!winnerLabel) {
    return 'Manche terminée !';
  }
  if (winnerLabel === 'draw') {
    return 'Égalité parfaite !';
  }
  if (winnerLabel === 'team_a') {
    return `Victoire : ${teams?.team_a.name ?? 'Équipe A'}`;
  }
  if (winnerLabel === 'team_b') {
    return `Victoire : ${teams?.team_b.name ?? 'Équipe B'}`;
  }
  const winnerAward = asRecord(awardsMap?.[winnerLabel]);
  const winnerUsername = asString(winnerAward?.['username']);
  return `Vainqueur : ${winnerUsername ?? winnerLabel}`;
}

export function PlayPage() {
  const { identity, updateIdentity } = usePlayerIdentity();
  const { state, connected, lastFeedback, sendChat, sendReady, sendProfileUpdate } =
    useGameSocket('play', identity);
  const [modalOpen, setModalOpen] = useState(false);

  const phase: Phase = state?.phase ?? 'INTERMISSION';
  const me = state?.me;
  const game = state?.game ?? null;
  const teams = state?.teams ?? null;
  const gameClient = game ? getGameClient(game.id) : null;
  const GameControls = gameClient?.Controls;

  const intermission = asRecord(state?.intermission);
  const next = asRecord(intermission?.['next_game']);
  const hype = Math.max(0, Math.min(100, asNumber(intermission?.['hype'], 0)));
  const readyCount = asNumber(
    intermission?.['ready_count'],
    state?.active_players_count ?? 0,
  );

  const results = asRecord(state?.results);
  const winnerLabel = asString(results?.['winner_label']);
  const awardsMap = asRecord(results?.['awards']);
  const myAward = me ? asRecord(awardsMap?.[me.player_key]) : null;
  const pointsAwarded = asNumber(myAward?.['points_awarded'], 0);

  const myTeam = me?.team ?? null;
  const teamLabel =
    myTeam === 'team_a'
      ? (teams?.team_a.name ?? 'Équipe A')
      : myTeam === 'team_b'
        ? (teams?.team_b.name ?? 'Équipe B')
        : game?.mode === 'solo'
          ? 'Solo'
          : null;

  const teamBadgeClass =
    myTeam === 'team_a'
      ? styles['teamA']
      : myTeam === 'team_b'
        ? styles['teamB']
        : styles['teamSolo'];

  const isUrgentTimer = state !== null && state.time_left <= 10 && phase !== 'RESULTS';
  const recentFeed = (state?.recent_feed ?? []).slice(-8);

  return (
    <div className={styles['page']}>
      <header className={styles['header']}>
        <div className={styles['headerLeft']}>
          <span
            className={[
              styles['statusDot'],
              connected ? styles['statusOnline'] : styles['statusOffline'],
            ].join(' ')}
            title={connected ? 'Connecté en temps réel' : 'Reconnexion en cours...'}
            aria-label={connected ? 'Connecté' : 'Déconnecté'}
          />
          <span className={[styles['phaseBadge'], getPhaseClass(phase)].join(' ')}>
            {getPhaseLabel(phase)}
          </span>
          <h1 className={styles['gameTitle']}>{game?.name ?? 'Arène Arcade'}</h1>
          <span
            className={[
              styles['timerChip'],
              isUrgentTimer ? styles['timerUrgent'] : undefined,
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <Clock size={16} weight="bold" />
            <span>{formatTimeLeft(state?.time_left ?? 0)}</span>
          </span>
        </div>

        <div className={styles['headerRight']}>
          {teamLabel ? (
            <span className={[styles['teamBadge'], teamBadgeClass].join(' ')}>
              {teamLabel}
            </span>
          ) : null}

          <div className={styles['scoreGroup']}>
            <span className={styles['scorePill']} title="Score de la manche">
              Manche{' '}
              <strong className={styles['scoreValue']}>
                {me?.score_in_match ?? 0}
              </strong>
            </span>
            <span className={styles['scorePill']} title="Score global cumulé">
              Global{' '}
              <strong className={styles['scoreValue']}>
                {me?.global_score ?? 0}
              </strong>
            </span>
          </div>

          <button
            type="button"
            className={styles['identityBtn']}
            onClick={() => setModalOpen(true)}
            title="Modifier ton pseudo et ton avatar"
          >
            <PlayerAvatar
              player={{
                username: identity.username,
                player_key: identity.avatarSeed,
                team: myTeam,
              }}
              size={30}
            />
            <span className={styles['identityName']}>{identity.username}</span>
            <PencilSimple size={14} weight="bold" />
          </button>
        </div>
      </header>

      <main className={styles['main']}>
        <section className={styles['stageCard']} aria-label="Plateau de jeu">
          <GameCanvasStage
            state={state}
            onCommand={sendChat}
            isStreamView={false}
            className={styles['stageFrame']}
          />
        </section>

        <aside className={styles['sidebar']}>
          {phase === 'INTERMISSION' ? (
            <section className={[styles['card'], styles['intermissionCard']].join(' ')}>
              <h2 className={styles['sectionTitle']}>
                {asString(next?.['name']) ?? 'Prépare-toi !'}
              </h2>
              <p className={styles['mutedText']}>
                {teamLabel ? `Ton équipe · ${teamLabel}` : 'Clique sur Prêt pour rejoindre la manche.'}{' '}
                {asString(next?.['usage'])}
              </p>

              <button
                type="button"
                className={styles['readyBtn']}
                disabled={!connected || Boolean(myTeam)}
                onClick={sendReady}
              >
                <HandWaving size={24} weight="fill" />
                <span>{myTeam ? 'PRÊT !' : 'JE SUIS PRÊT !'}</span>
              </button>

              <div className={styles['hypeBox']}>
                <div className={styles['hypeHeader']}>
                  <span>
                    <Fire size={15} weight="fill" /> Jauge de Hype
                  </span>
                  <span>
                    {Math.round(hype)}% · {readyCount} <Users size={14} weight="bold" />
                  </span>
                </div>
                <progress
                  className={styles['hypeTrack']}
                  value={Math.round(hype)}
                  max={100}
                  aria-label="Jauge de Hype"
                />
              </div>
            </section>
          ) : null}

          {phase === 'TIEBREAKER' ? (
            <section className={[styles['card'], styles['tiebreakerCard']].join(' ')}>
              <h2 className={styles['sectionTitle']}>TIE-BREAKER — HYPE RUSH !</h2>
              <p className={styles['mutedText']}>
                Égalité ! Envoie un maximum d’actions pour départager la manche.
              </p>
              <button
                type="button"
                className={styles['tiebreakerBtn']}
                disabled={!connected}
                onClick={() => sendChat('!hype')}
              >
                <Fire size={22} weight="fill" />
                <span>ENVOYER HYPE !</span>
              </button>
            </section>
          ) : null}

          {phase === 'PLAYING' && game && GameControls ? (
            <section className={styles['card']} aria-label="Contrôles du jeu">
              <GameControls
                state={game.state}
                teams={teams}
                commands={game.commands}
                timeLeft={state?.time_left ?? 0}
                phase={phase}
                me={me}
                onCommand={sendChat}
              />
            </section>
          ) : null}

          {phase === 'RESULTS' ? (
            <section className={[styles['card'], styles['resultsCard']].join(' ')}>
              <div className={styles['winnerBanner']}>
                {resolveWinnerLabel(winnerLabel, teams, awardsMap)}
              </div>
              <div className={styles['statsGrid']}>
                <div className={styles['statTile']}>
                  <span className={styles['statLabel']}>Manche</span>
                  <span className={styles['statVal']}>{me?.score_in_match ?? 0}</span>
                </div>
                <div className={styles['statTile']}>
                  <span className={styles['statLabel']}>Gagnés</span>
                  <span className={styles['statVal']}>+{pointsAwarded}</span>
                </div>
                <div className={styles['statTile']}>
                  <span className={styles['statLabel']}>Global</span>
                  <span className={styles['statVal']}>{me?.global_score ?? 0}</span>
                </div>
              </div>
              <Link to="/leaderboard" className={styles['leaderboardLink']}>
                <Trophy size={20} weight="fill" />
                <span>Voir le classement</span>
              </Link>
            </section>
          ) : null}

          <section className={styles['card']} aria-label="Commandes et chat">
            <CommandBar
              commands={game?.commands ?? []}
              me={me}
              connected={connected}
              lastFeedback={lastFeedback}
              onSendChat={sendChat}
            />
          </section>

          <section className={[styles['card'], styles['feedCard']].join(' ')}>
            <h3 className={styles['feedTitle']}>Activité en direct</h3>
            {recentFeed.length === 0 ? (
              <p className={styles['mutedText']}>Aucun message récent.</p>
            ) : (
              <ul className={styles['feedList']}>
                {recentFeed.map((item, idx) => (
                  <li
                    key={`${item.platform}-${item.username}-${item.text}-${String(idx)}`}
                    className={styles['feedItem']}
                  >
                    <PlayerAvatar
                      player={{
                        username: item.username,
                        avatar_url: item.avatar_url,
                        team: null,
                      }}
                      size={22}
                      showTeamRing={false}
                    />
                    <span className={styles['feedUser']}>{item.username}</span>
                    <span className={styles['feedText']}>{item.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </main>

      <IdentityModal
        isOpen={modalOpen}
        initialUsername={identity.username}
        initialAvatarSeed={identity.avatarSeed}
        team={myTeam}
        onSave={(nextUsername, nextSeed) => {
          updateIdentity(nextUsername, nextSeed);
          sendProfileUpdate(nextUsername, nextSeed);
        }}
        onClose={() => setModalOpen(false)}
      />
    </div>
  );
}
