import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowSquareOut,
  Clock,
  Fire,
  HandWaving,
  PencilSimple,
  Trophy,
} from '@phosphor-icons/react';
import { PlayerRoster } from '../components/play/PlayerRoster';
import { LiveChat } from '../components/play/LiveChat';
import { IdentityModal } from '../components/play/IdentityModal';
import { GameCanvasStage } from '../components/sdk/GameCanvasStage';
import { PlayerAvatar } from '../components/sdk/PlayerAvatar';
import { useGameSocket } from '../hooks/useGameSocket';
import { usePlayerIdentity } from '../hooks/usePlayerIdentity';
import { getGameClient } from '../sdk/registry';
import type { Phase } from '../sdk/types';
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
      return 'Revanche';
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

export function PlayPage() {
  const { identity, updateIdentity } = usePlayerIdentity();
  const {
    state,
    connected,
    lastFeedback,
    sendChat: play,
    sendReady,
    sendProfileUpdate,
  } = useGameSocket('play', identity);
  const [modalOpen, setModalOpen] = useState(false);

  const phase: Phase = state?.phase ?? 'INTERMISSION';
  const me = state?.me;
  const game = state?.game ?? null;
  const teams = state?.teams ?? null;
  const gameClient = game ? getGameClient(game.id) : null;
  const GameControls = gameClient?.Controls;
  const credits = gameClient?.credits;

  const intermission = asRecord(state?.intermission);
  const hype = Math.max(0, Math.min(100, asNumber(intermission?.['hype'], 0)));
  const results = asRecord(state?.results);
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

  const elapsed = phase === 'PLAYING' ? game?.state['elapsed'] : undefined;
  const announcement = state?.toasts?.find((toast) => toast['kind'] === 'announcement')?.[
    'message'
  ];
  const isUrgentTimer =
    typeof elapsed !== 'number' && state !== null && state.time_left <= 10 && phase !== 'RESULTS';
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
          <span
            className={[
              styles['phaseLabel'],
              getPhaseClass(state?.tiebreaker ? 'TIEBREAKER' : phase),
            ].join(' ')}
          >
            {state?.tiebreaker ? 'Revanche' : getPhaseLabel(phase)}
          </span>
          <h1 className={styles['gameTitle']}>{game?.name ?? 'BIMZ'}</h1>
          <span
            className={[styles['timer'], isUrgentTimer ? styles['timerUrgent'] : undefined]
              .filter(Boolean)
              .join(' ')}
          >
            <Clock size={16} weight="bold" />
            <span>
              {formatTimeLeft(typeof elapsed === 'number' ? elapsed : (state?.time_left ?? 0))}
            </span>
          </span>
        </div>

        <div className={styles['headerRight']}>
          {teamLabel ? (
            <span className={[styles['teamLabel'], teamBadgeClass].join(' ')}>{teamLabel}</span>
          ) : null}

          <div className={styles['scoreGroup']}>
            <span className={styles['score']} title="Score de la manche">
              Manche <strong className={styles['scoreValue']}>{me?.score_in_match ?? 0}</strong>
            </span>
            <span className={styles['score']} title="Score global cumulé">
              Global <strong className={styles['scoreValue']}>{me?.global_score ?? 0}</strong>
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

      {connected && typeof announcement === 'string' && (
        <output className={styles['announcement']}>
          <strong>Message des organisateurs du jeu</strong>
          <span>{announcement}</span>
        </output>
      )}
      <main className={styles['main']}>
        <section className={styles['stage']} aria-label="Plateau de jeu">
          <GameCanvasStage
            state={state}
            onCommand={connected && !modalOpen ? play : undefined}
            isStreamView={false}
          />
          {credits && (
            <small className={styles['credits']}>
              <a href={credits.url} target="_blank" rel="noreferrer">
                {credits.source}
              </a>
              <span>{credits.author}</span>
              <a href={credits.licenseUrl} target="_blank" rel="noreferrer">
                {credits.license}
              </a>
            </small>
          )}
        </section>

        <aside className={styles['sidebar']}>
          {teams && <PlayerRoster teams={teams} me={me} />}
          {phase === 'INTERMISSION' ? (
            <section className={styles['controls']}>
              <button
                type="button"
                data-cta
                className={styles['readyBtn']}
                disabled={!connected || Boolean(myTeam)}
                onClick={sendReady}
              >
                <HandWaving size={24} weight="fill" />
                <span>{myTeam ? 'PRÊT !' : 'JE SUIS PRÊT !'}</span>
              </button>

              <div className={styles['hype']}>
                <div className={styles['hypeHeader']}>
                  <span>
                    <Fire size={15} weight="fill" /> Hype
                  </span>
                  <span>{Math.round(hype)}%</span>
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

          {phase === 'PLAYING' && game && GameControls ? (
            <fieldset
              disabled={!connected || modalOpen}
              className={styles['controls']}
              aria-label="Contrôles du jeu"
            >
              <GameControls
                state={game.state}
                teams={teams}
                commands={game.commands}
                timeLeft={state?.time_left ?? 0}
                phase={phase}
                me={me}
                onCommand={play}
              />
            </fieldset>
          ) : null}

          {phase === 'RESULTS' ? (
            <section className={styles['controls']}>
              <div className={styles['reward']}>
                <Trophy size={30} weight="fill" />+{pointsAwarded} pts
              </div>
              <Link
                to="/leaderboard"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Voir le classement (nouvel onglet)"
                data-cta
                className={styles['leaderboardLink']}
              >
                <span>Voir le classement</span>
                <ArrowSquareOut size={21} weight="bold" aria-hidden />
              </Link>
            </section>
          ) : null}

          {lastFeedback && !lastFeedback.accepted && (
            <p className={styles['error']} role="alert">
              {lastFeedback.reason === 'rate_limited'
                ? 'Un instant…'
                : lastFeedback.reason === 'vote_closed'
                  ? 'Vote terminé'
                  : lastFeedback.reason === 'already_voted'
                    ? 'Déjà voté'
                    : 'Action refusée'}
            </p>
          )}
          <LiveChat feed={state?.recent_feed ?? []} />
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
