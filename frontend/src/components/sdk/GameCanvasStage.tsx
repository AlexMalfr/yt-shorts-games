import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { drawLineup } from '../../games/lineup';
import { HYPER_ARCADE_THEME } from '../../sdk/canvas';
import { getGameClient } from '../../sdk/registry';
import {
  STAGE_SIZE,
  type GameCanvasRenderer,
  type GameRenderFrame,
  type StateUpdatePayload,
} from '../../sdk/types';
import styles from './GameCanvasStage.module.css';

const MAX_DT_SECONDS = 0.1;

export interface GameCanvasStageProps {
  state: StateUpdatePayload | null;
  onCommand?: ((rawCommand: string) => void) | undefined;
  isStreamView?: boolean | undefined;
  className?: string | undefined;
}

function buildStateFrame(
  payload: StateUpdatePayload,
  isStreamView: boolean,
  nowSec: number,
): Omit<GameRenderFrame, 'dt'> {
  const game = payload.game;
  return {
    state: game ? game.state : {},
    teams: payload.teams,
    commands: game ? game.commands : [],
    timeLeft: payload.time_left,
    phase: payload.phase,
    isStreamView,
    me: payload.me,
    nowSec,
  };
}

function drawStandbyFrame(
  ctx: CanvasRenderingContext2D,
  payload: StateUpdatePayload | null,
  nowSec: number,
): void {
  if (payload?.teams && (payload.phase === 'INTERMISSION' || payload.phase === 'RESULTS')) {
    drawLineup(ctx, payload, nowSec);
    return;
  }
  ctx.fillStyle = HYPER_ARCADE_THEME.bg;
  ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 253, 245, 0.04)';
  ctx.lineWidth = 24;
  const drift = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 0
    : (nowSec * 28) % 96;
  for (let offset = -STAGE_SIZE; offset < STAGE_SIZE * 2; offset += 96) {
    ctx.beginPath();
    ctx.moveTo(offset + drift, 0);
    ctx.lineTo(offset + drift - 320, STAGE_SIZE);
    ctx.stroke();
  }
  ctx.restore();

  const next = payload?.intermission?.['next_game'] as
    { name?: string; usage?: string } | undefined;
  const winner = payload?.results?.['winner_label'];
  const final = winner === 'team_a' || winner === 'team_b' ? payload?.teams?.[winner].name : null;
  let title = 'BIMZ';
  let subtitle = 'Connexion au serveur…';
  if (payload?.phase === 'RESULTS') {
    title = final ? final : 'Match nul';
    subtitle = payload.results?.['unranked'] ? 'Partie non classée' : 'Résultats de la manche';
  } else if (payload?.phase === 'INTERMISSION') {
    title = next?.name ?? 'Prochaine manche';
    subtitle = `Début dans ${Math.ceil(payload.time_left)} s`;
  } else if (payload?.game) {
    title = payload.game.name;
    subtitle = 'Initialisation du rendu…';
  }

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = HYPER_ARCADE_THEME.score;
  ctx.font = `400 52px ${HYPER_ARCADE_THEME.fontDisplay}`;
  ctx.fillText(title, STAGE_SIZE / 2, STAGE_SIZE / 2 - 28, STAGE_SIZE - 120);

  ctx.fillStyle = HYPER_ARCADE_THEME.textMuted;
  ctx.font = `600 26px ${HYPER_ARCADE_THEME.fontBody}`;
  ctx.fillText(subtitle, STAGE_SIZE / 2, STAGE_SIZE / 2 + 34, STAGE_SIZE - 120);
  ctx.restore();
}

export function GameCanvasStage({
  state,
  onCommand,
  isStreamView,
  className,
}: GameCanvasStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<GameCanvasRenderer | null>(null);
  const latestStateRef = useRef<StateUpdatePayload | null>(state);
  const onCommandRef = useRef<((rawCommand: string) => void) | undefined>(onCommand);

  const resolvedIsStreamView = isStreamView ?? (state?.me === undefined && onCommand === undefined);
  const isStreamViewRef = useRef<boolean>(resolvedIsStreamView);

  const gameId = state?.phase === 'PLAYING' ? state.game?.id : null;

  useEffect(() => {
    onCommandRef.current = onCommand;
    isStreamViewRef.current = resolvedIsStreamView;
  }, [onCommand, resolvedIsStreamView]);

  useEffect(() => {
    if (!gameId) {
      rendererRef.current = null;
      return undefined;
    }

    const client = getGameClient(gameId);
    if (!client) {
      rendererRef.current = null;
      return undefined;
    }

    const renderer = client.createRenderer();
    rendererRef.current = renderer;

    return () => {
      renderer.dispose?.();
      if (rendererRef.current === renderer) {
        rendererRef.current = null;
      }
    };
  }, [gameId]);

  useEffect(() => {
    latestStateRef.current = state;
    if (!state?.game) {
      return;
    }
    const renderer = rendererRef.current;
    if (!renderer?.onState) {
      return;
    }
    renderer.onState(buildStateFrame(state, isStreamViewRef.current, performance.now() / 1000));
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return undefined;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return undefined;
    }

    let rafId = 0;
    let lastMs = performance.now();

    const tick = (nowMs: number) => {
      const dt = Math.min(MAX_DT_SECONDS, Math.max(0, (nowMs - lastMs) / 1000));
      lastMs = nowMs;
      const nowSec = nowMs / 1000;

      const currentState = latestStateRef.current;
      const renderer = rendererRef.current;

      ctx.save();
      if (currentState?.phase === 'TIEBREAKER' && currentState.teams) {
        drawLineup(ctx, currentState, nowSec);
      } else if (renderer && currentState?.game) {
        const frame: GameRenderFrame = {
          ...buildStateFrame(currentState, isStreamViewRef.current, nowSec),
          dt,
        };
        renderer.render(ctx, frame);
      } else {
        drawStandbyFrame(ctx, currentState, nowSec);
      }
      ctx.restore();

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const commandHandler = onCommandRef.current;
    const renderer = rendererRef.current;
    const currentState = latestStateRef.current;
    const canvas = canvasRef.current;

    if (!commandHandler || !renderer?.onPointerDown || !currentState?.game || currentState.phase !== 'PLAYING' || !canvas) {
      return;
    }

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const rawX = ((event.clientX - rect.left) / rect.width) * STAGE_SIZE;
    const rawY = ((event.clientY - rect.top) / rect.height) * STAGE_SIZE;
    const x = Math.max(0, Math.min(STAGE_SIZE, rawX));
    const y = Math.max(0, Math.min(STAGE_SIZE, rawY));

    const frame: GameRenderFrame = {
      ...buildStateFrame(currentState, isStreamViewRef.current, performance.now() / 1000),
      dt: 0,
    };

    renderer.onPointerDown(x, y, frame, commandHandler);
  };

  const stageClasses = [styles['stage'], className].filter(Boolean).join(' ');
  const BoardControls = gameId ? getGameClient(gameId)?.BoardControls : undefined;
  const interactive = onCommand && !resolvedIsStreamView && state?.phase === 'PLAYING';
  const canvasClasses = [
    styles['canvas'],
    interactive && !BoardControls ? styles['interactive'] : undefined,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={stageClasses}>
      <canvas
        ref={canvasRef}
        width={STAGE_SIZE}
        height={STAGE_SIZE}
        className={canvasClasses}
        onPointerDown={interactive && !BoardControls ? handlePointerDown : undefined}
        aria-label={state?.game ? state.game.name : 'Scène de jeu'}
      />
      {interactive && BoardControls && state?.game && onCommand && (
        <BoardControls
          state={state.game.state}
          teams={state.teams}
          commands={state.game.commands}
          timeLeft={state.time_left}
          phase={state.phase}
          me={state.me}
          onCommand={onCommand}
        />
      )}
    </div>
  );
}
