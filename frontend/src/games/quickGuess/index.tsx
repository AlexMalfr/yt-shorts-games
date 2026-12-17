import {
  drawPlayerAvatar,
  HYPER_ARCADE_THEME,
  traceRoundedRect,
} from '../../sdk/canvas';
import {
  STAGE_SIZE,
  type GameCanvasRenderer,
  type GameClientDefinition,
} from '../../sdk/types';
import {
  QuickGuessControls,
  type QuickGuessLeaderboardEntry,
  type QuickGuessPlayerState,
  type QuickGuessState,
} from './QuickGuessControls';

export type { QuickGuessLeaderboardEntry, QuickGuessPlayerState, QuickGuessState };

function wrapPromptLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.trim().split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) {
    return ['?'];
  }
  const lines: string[] = [];
  let current = words[0] ?? '';
  for (let idx = 1; idx < words.length; idx += 1) {
    const nextWord = words[idx] ?? '';
    const candidate = `${current} ${nextWord}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = nextWord;
    }
  }
  lines.push(current);
  return lines;
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  text: string,
  textColor: string,
  fontSize = 26,
): void {
  ctx.save();
  ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
  traceRoundedRect(ctx, x + 4, y + 4, width, height, 999);
  ctx.fill();

  ctx.fillStyle = fill;
  traceRoundedRect(ctx, x, y, width, height, 999);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.font = `400 ${fontSize}px ${HYPER_ARCADE_THEME.fontDisplay}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + width / 2, y + height / 2 + 2, width - 32);
  ctx.restore();
}

function createQuickGuessRenderer(): GameCanvasRenderer<
  QuickGuessState,
  QuickGuessPlayerState
> {
  let lastRound = 0;
  let roundFlash = 0;

  return {
    onState(frame) {
      const round = typeof frame.state.round === 'number' ? frame.state.round : 1;
      if (lastRound !== 0 && round > lastRound) {
        roundFlash = 1;
      }
      lastRound = round;
    },

    render(ctx, frame) {
      roundFlash = Math.max(0, roundFlash - frame.dt * 2.2);

      const round = typeof frame.state.round === 'number' ? frame.state.round : 1;
      const prompt = typeof frame.state.prompt === 'string' ? frame.state.prompt : '…';
      const answerLength =
        typeof frame.state.answer_length === 'number' ? frame.state.answer_length : 0;
      const lastWinner =
        typeof frame.state.last_winner === 'string' ? frame.state.last_winner : null;
      const leaderboard = Array.isArray(frame.state.leaderboard)
        ? frame.state.leaderboard
        : [];
      const personalHint = !frame.isStreamView ? frame.me?.game_state?.hint ?? null : null;

      const bgGrad = ctx.createLinearGradient(0, 0, STAGE_SIZE, STAGE_SIZE);
      bgGrad.addColorStop(0, '#1D39A8');
      bgGrad.addColorStop(0.55, '#5120A8');
      bgGrad.addColorStop(1, '#19307A');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

      const radial = ctx.createRadialGradient(
        STAGE_SIZE / 2,
        340,
        40,
        STAGE_SIZE / 2,
        340,
        540,
      );
      radial.addColorStop(0, 'rgba(0, 239, 255, 0.32)');
      radial.addColorStop(1, 'rgba(29, 57, 168, 0)');
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

      drawPill(
        ctx,
        64,
        46,
        290,
        66,
        HYPER_ARCADE_THEME.brand,
        `MANCHE #${round}`,
        HYPER_ARCADE_THEME.onBrand,
        28,
      );
      drawPill(
        ctx,
        STAGE_SIZE - 64 - 310,
        46,
        310,
        66,
        HYPER_ARCADE_THEME.score,
        'SOLO · +10 PTS',
        HYPER_ARCADE_THEME.onBright,
        26,
      );

      const cardX = 64;
      const cardY = 144;
      const cardW = STAGE_SIZE - 128;
      const cardH = 374;

      ctx.save();
      ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
      traceRoundedRect(ctx, cardX + 8, cardY + 8, cardW, cardH, 28);
      ctx.fill();

      ctx.fillStyle = '#182D6E';
      traceRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle =
        roundFlash > 0.1 ? HYPER_ARCADE_THEME.primary : HYPER_ARCADE_THEME.borderArcade;
      ctx.stroke();

      ctx.fillStyle = HYPER_ARCADE_THEME.teamA;
      ctx.font = `800 22px ${HYPER_ARCADE_THEME.fontBody}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('TROUVEZ LA RÉPONSE LE PLUS VITE POSSIBLE', STAGE_SIZE / 2, cardY + 26);

      const fontSize = prompt.length > 26 ? 52 : prompt.length > 16 ? 68 : 88;
      ctx.font = `400 ${fontSize}px ${HYPER_ARCADE_THEME.fontDisplay}`;
      const lines = wrapPromptLines(ctx, prompt, cardW - 88).slice(0, 2);
      const lineHeight = fontSize * 1.18;
      const startY = cardY + 150 - ((lines.length - 1) * lineHeight) / 2;

      ctx.fillStyle = HYPER_ARCADE_THEME.text;
      ctx.textBaseline = 'middle';
      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx];
        if (!line) {
          continue;
        }
        ctx.fillText(line, STAGE_SIZE / 2, startY + idx * lineHeight, cardW - 80);
      }

      if (answerLength > 0 && answerLength <= 10) {
        const tileSize = 46;
        const tileGap = 12;
        const totalW = answerLength * tileSize + (answerLength - 1) * tileGap;
        const startX = (STAGE_SIZE - totalW) / 2;
        const tileY = personalHint ? cardY + 244 : cardY + 278;

        for (let idx = 0; idx < answerLength; idx += 1) {
          const tx = startX + idx * (tileSize + tileGap);
          ctx.fillStyle = HYPER_ARCADE_THEME.bg;
          traceRoundedRect(ctx, tx, tileY, tileSize, tileSize, 10);
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = HYPER_ARCADE_THEME.teamA;
          ctx.stroke();

          ctx.fillStyle = HYPER_ARCADE_THEME.teamA;
          ctx.font = `800 26px ${HYPER_ARCADE_THEME.fontBody}`;
          ctx.fillText('_', tx + tileSize / 2, tileY + tileSize / 2 - 4);
        }
      } else if (answerLength > 10) {
        drawPill(
          ctx,
          STAGE_SIZE / 2 - 150,
          personalHint ? cardY + 244 : cardY + 278,
          300,
          48,
          HYPER_ARCADE_THEME.bg,
          `${answerLength} CARACTÈRES`,
          HYPER_ARCADE_THEME.teamA,
          20,
        );
      }

      if (personalHint) {
        drawPill(
          ctx,
          cardX + 48,
          cardY + 306,
          cardW - 96,
          48,
          HYPER_ARCADE_THEME.score,
          `INDICE : ${personalHint}`,
          HYPER_ARCADE_THEME.onBright,
          20,
        );
      }
      ctx.restore();

      if (lastWinner) {
        drawPill(
          ctx,
          120,
          542,
          STAGE_SIZE - 240,
          64,
          HYPER_ARCADE_THEME.primary,
          `POINT GAGNÉ PAR ${lastWinner.toUpperCase()} (+10)`,
          HYPER_ARCADE_THEME.onBright,
          24,
        );
      } else {
        drawPill(
          ctx,
          120,
          542,
          STAGE_SIZE - 240,
          64,
          HYPER_ARCADE_THEME.surfaceElevated,
          'PREMIER À RÉPONDRE = +10 POINTS !',
          HYPER_ARCADE_THEME.text,
          22,
        );
      }

      const lbX = 64;
      const lbY = 632;
      const lbW = STAGE_SIZE - 128;
      const lbH = 342;

      ctx.save();
      ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
      traceRoundedRect(ctx, lbX + 6, lbY + 6, lbW, lbH, 24);
      ctx.fill();

      ctx.fillStyle = HYPER_ARCADE_THEME.surface;
      traceRoundedRect(ctx, lbX, lbY, lbW, lbH, 24);
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.stroke();

      ctx.fillStyle = HYPER_ARCADE_THEME.score;
      ctx.font = `400 28px ${HYPER_ARCADE_THEME.fontDisplay}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('TOP 5 DE LA MANCHE', lbX + 28, lbY + 20);

      const topEntries = leaderboard.slice(0, 5);
      if (topEntries.length === 0) {
        ctx.fillStyle = HYPER_ARCADE_THEME.textMuted;
        ctx.font = `600 24px ${HYPER_ARCADE_THEME.fontBody}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          'En attente de la première bonne réponse…',
          STAGE_SIZE / 2,
          lbY + lbH / 2 + 20,
        );
      } else {
        const rankColors = [
          HYPER_ARCADE_THEME.score,
          HYPER_ARCADE_THEME.teamA,
          HYPER_ARCADE_THEME.teamB,
          HYPER_ARCADE_THEME.textMuted,
          HYPER_ARCADE_THEME.textMuted,
        ];
        for (let idx = 0; idx < topEntries.length; idx += 1) {
          const entry = topEntries[idx];
          if (!entry) {
            continue;
          }
          const rowY = lbY + 66 + idx * 52;
          const rowColor = rankColors[idx] ?? HYPER_ARCADE_THEME.textMuted;

          ctx.fillStyle = HYPER_ARCADE_THEME.surfaceElevated;
          traceRoundedRect(ctx, lbX + 24, rowY, lbW - 48, 44, 12);
          ctx.fill();

          ctx.fillStyle = rowColor;
          ctx.font = `400 24px ${HYPER_ARCADE_THEME.fontDisplay}`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(`#${idx + 1}`, lbX + 42, rowY + 23);

          drawPlayerAvatar(ctx, { username: entry.username }, lbX + 114, rowY + 22, 16);

          ctx.fillStyle = HYPER_ARCADE_THEME.text;
          ctx.font = `700 23px ${HYPER_ARCADE_THEME.fontBody}`;
          ctx.textAlign = 'left';
          ctx.fillText(entry.username, lbX + 146, rowY + 23, lbW - 340);

          ctx.fillStyle = rowColor;
          ctx.font = `400 24px ${HYPER_ARCADE_THEME.fontDisplay}`;
          ctx.textAlign = 'right';
          ctx.fillText(`${entry.score} pts`, lbX + lbW - 42, rowY + 23);
        }
      }
      ctx.restore();

      ctx.save();
      ctx.fillStyle = HYPER_ARCADE_THEME.textMuted;
      ctx.font = `600 23px ${HYPER_ARCADE_THEME.fontBody}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        'Écrivez votre réponse directement dans le chat · !hint pour un indice',
        STAGE_SIZE / 2,
        1026,
      );
      ctx.restore();
    },
  };
}

export const quickGuessClient: GameClientDefinition<
  QuickGuessState,
  QuickGuessPlayerState
> = {
  createRenderer: createQuickGuessRenderer,
  Controls: QuickGuessControls,
};
