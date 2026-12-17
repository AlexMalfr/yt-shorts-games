import {
  drawPlayerAvatar,
  HYPER_ARCADE_THEME,
  traceRoundedRect,
} from '../../sdk/canvas';
import {
  STAGE_SIZE,
  type GameCanvasRenderer,
  type GameClientDefinition,
  type TeamSnapshot,
} from '../../sdk/types';
import {
  TugOfWarControls,
  type TugPlayerState,
  type TugState,
} from './TugOfWarControls';

export type { TugPlayerState, TugState };

interface PullSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
  radius: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function drawTeamCard(
  ctx: CanvasRenderingContext2D,
  team: TeamSnapshot | undefined,
  fallbackName: string,
  fallbackColor: string,
  x: number,
  y: number,
  width: number,
  height: number,
  alignRight: boolean,
): void {
  const accent = team?.color_hex || fallbackColor;
  const name = team?.name || fallbackName;
  const count = team?.count ?? 0;
  const rule = team?.rule ?? null;
  const members = team?.members_preview ?? [];

  ctx.save();
  ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
  traceRoundedRect(ctx, x + 6, y + 6, width, height, 20);
  ctx.fill();

  ctx.fillStyle = HYPER_ARCADE_THEME.surface;
  traceRoundedRect(ctx, x, y, width, height, 20);
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
  ctx.stroke();

  ctx.save();
  traceRoundedRect(ctx, x, y, width, height, 20);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(x, y, width, 14);
  ctx.restore();

  const pad = 22;
  const textX = alignRight ? x + width - pad : x + pad;
  ctx.textAlign = alignRight ? 'right' : 'left';
  ctx.textBaseline = 'top';

  ctx.fillStyle = accent;
  ctx.font = `400 32px ${HYPER_ARCADE_THEME.fontDisplay}`;
  ctx.fillText(name.toUpperCase(), textX, y + 26, width - pad * 2);

  ctx.fillStyle = HYPER_ARCADE_THEME.text;
  ctx.font = `700 22px ${HYPER_ARCADE_THEME.fontBody}`;
  const countLabel = `${count} ${count === 1 ? 'joueur' : 'joueurs'}`;
  const subtitle = rule ? `${countLabel} · ${rule}` : countLabel;
  ctx.fillText(subtitle, textX, y + 68, width - pad * 2);

  const maxAvatars = 5;
  const shown = members.slice(0, maxAvatars);
  const avatarRadius = 17;
  const gap = 42;
  for (let idx = 0; idx < shown.length; idx += 1) {
    const member = shown[idx];
    if (!member) {
      continue;
    }
    const cx = alignRight
      ? x + width - pad - avatarRadius - idx * gap
      : x + pad + avatarRadius + idx * gap;
    drawPlayerAvatar(ctx, member, cx, y + 122, avatarRadius);
  }

  ctx.restore();
}

function createTugOfWarRenderer(): GameCanvasRenderer<TugState, TugPlayerState> {
  let displayPos = 0;
  let lastTargetPos = 0;
  let pulse = 0;
  const sparks: PullSpark[] = [];

  return {
    onState(frame) {
      const targetPos = clamp(
        typeof frame.state.position === 'number' ? frame.state.position : 0,
        -100,
        100,
      );
      const delta = targetPos - lastTargetPos;
      if (Math.abs(delta) > 0.05) {
        pulse = 1;
        const teamARatio = clamp((100 - targetPos) / 200, 0, 1);
        const markerX = 90 + (STAGE_SIZE - 180) * teamARatio;
        const sparkColor =
          delta < 0
            ? frame.teams?.team_a.color_hex || HYPER_ARCADE_THEME.teamA
            : frame.teams?.team_b.color_hex || HYPER_ARCADE_THEME.teamB;

        for (let idx = 0; idx < 8; idx += 1) {
          const angle = (Math.PI * 2 * idx) / 8 + (delta < 0 ? 0 : Math.PI);
          const speed = 130 + (idx % 3) * 65;
          sparks.push({
            x: markerX,
            y: 440,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 30,
            color: sparkColor,
            life: 0.45,
            maxLife: 0.45,
            radius: 7 + (idx % 2) * 3,
          });
        }
      }
      lastTargetPos = targetPos;
    },

    render(ctx, frame) {
      const rawPos = typeof frame.state.position === 'number' ? frame.state.position : 0;
      const targetPos = clamp(rawPos, -100, 100);
      const lerpAlpha = 1 - Math.exp(-14 * frame.dt);
      displayPos += (targetPos - displayPos) * lerpAlpha;
      pulse = Math.max(0, pulse - frame.dt * 2.8);

      const teamAColor = frame.teams?.team_a.color_hex || HYPER_ARCADE_THEME.teamA;
      const teamBColor = frame.teams?.team_b.color_hex || HYPER_ARCADE_THEME.teamB;
      const teamAName = frame.teams?.team_a.name || 'Bleus';
      const teamBName = frame.teams?.team_b.name || 'Rouges';

      const arenaGrad = ctx.createLinearGradient(0, 0, STAGE_SIZE, STAGE_SIZE);
      arenaGrad.addColorStop(0, '#094074');
      arenaGrad.addColorStop(0.5, '#2A1D6E');
      arenaGrad.addColorStop(1, '#6E145D');
      ctx.fillStyle = arenaGrad;
      ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

      ctx.save();
      ctx.strokeStyle = 'rgba(0, 239, 255, 0.1)';
      ctx.lineWidth = 28;
      for (let offset = -STAGE_SIZE; offset < STAGE_SIZE * 2; offset += 96) {
        ctx.beginPath();
        ctx.moveTo(offset, 0);
        ctx.lineTo(offset - 360, STAGE_SIZE);
        ctx.stroke();
      }
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = teamAColor;
      ctx.fillRect(0, 240, 104, 560);
      ctx.fillStyle = teamBColor;
      ctx.fillRect(STAGE_SIZE - 104, 240, 104, 560);
      ctx.restore();

      drawTeamCard(
        ctx,
        frame.teams?.team_a,
        'Bleus',
        HYPER_ARCADE_THEME.teamA,
        44,
        42,
        438,
        162,
        false,
      );
      drawTeamCard(
        ctx,
        frame.teams?.team_b,
        'Rouges',
        HYPER_ARCADE_THEME.teamB,
        STAGE_SIZE - 44 - 438,
        42,
        438,
        162,
        true,
      );

      ctx.save();
      ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.beginPath();
      ctx.arc(STAGE_SIZE / 2 + 4, 126 + 4, 38, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = HYPER_ARCADE_THEME.score;
      ctx.beginPath();
      ctx.arc(STAGE_SIZE / 2, 126, 38, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.stroke();

      ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
      ctx.font = `400 28px ${HYPER_ARCADE_THEME.fontDisplay}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('VS', STAGE_SIZE / 2, 128);
      ctx.restore();

      const arenaX = 44;
      const arenaY = 238;
      const arenaW = STAGE_SIZE - 88;
      const arenaH = 544;

      ctx.save();
      ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
      traceRoundedRect(ctx, arenaX + 8, arenaY + 8, arenaW, arenaH, 28);
      ctx.fill();

      ctx.fillStyle = HYPER_ARCADE_THEME.surface;
      traceRoundedRect(ctx, arenaX, arenaY, arenaW, arenaH, 28);
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = HYPER_ARCADE_THEME.textMuted;
      ctx.font = `800 22px ${HYPER_ARCADE_THEME.fontBody}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('TIR À LA CORDE · PREMIER À 100%', STAGE_SIZE / 2, 284);
      ctx.restore();

      const barX = 90;
      const barY = 468;
      const barW = STAGE_SIZE - 180;
      const barH = 82;
      const teamARatio = clamp((100 - displayPos) / 200, 0, 1);
      const markerX = barX + barW * teamARatio;

      const ropeY = 398;
      ctx.save();
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.lineWidth = 28;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(barX - 18, ropeY);
      ctx.lineTo(barX + barW + 18, ropeY);
      ctx.stroke();

      ctx.strokeStyle = '#EAB308';
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.moveTo(barX - 18, ropeY);
      ctx.lineTo(barX + barW + 18, ropeY);
      ctx.stroke();

      const ropeShift = -(displayPos / 100) * 180;
      ctx.strokeStyle = '#A16207';
      ctx.lineWidth = 5;
      for (let rx = barX; rx <= barX + barW; rx += 28) {
        const shiftedX = barX + ((((rx + ropeShift - barX) % barW) + barW) % barW);
        ctx.beginPath();
        ctx.moveTo(shiftedX - 6, ropeY - 8);
        ctx.lineTo(shiftedX + 6, ropeY + 8);
        ctx.stroke();
      }

      ctx.fillStyle = HYPER_ARCADE_THEME.score;
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(markerX, ropeY + 8);
      ctx.lineTo(markerX - 18, ropeY + 52);
      ctx.lineTo(markerX + 18, ropeY + 52);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
      traceRoundedRect(ctx, barX + 6, barY + 6, barW, barH, 18);
      ctx.fill();

      traceRoundedRect(ctx, barX, barY, barW, barH, 18);
      ctx.clip();

      ctx.fillStyle = teamAColor;
      ctx.fillRect(barX, barY, barW * teamARatio, barH);
      ctx.fillStyle = teamBColor;
      ctx.fillRect(barX + barW * teamARatio, barY, barW * (1 - teamARatio), barH);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.fillRect(barX, barY, barW, 18);

      ctx.strokeStyle = 'rgba(10, 16, 22, 0.45)';
      ctx.lineWidth = 3;
      for (let step = 1; step < 8; step += 1) {
        const tickX = barX + (barW * step) / 8;
        ctx.beginPath();
        ctx.moveTo(tickX, step === 4 ? barY : barY + 20);
        ctx.lineTo(tickX, step === 4 ? barY + barH : barY + barH - 20);
        ctx.stroke();
      }
      ctx.restore();

      ctx.save();
      ctx.lineWidth = 6;
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      traceRoundedRect(ctx, barX, barY, barW, barH, 18);
      ctx.stroke();
      ctx.restore();

      for (let idx = sparks.length - 1; idx >= 0; idx -= 1) {
        const spark = sparks[idx];
        if (!spark) {
          continue;
        }
        spark.life -= frame.dt;
        if (spark.life <= 0) {
          sparks.splice(idx, 1);
          continue;
        }
        spark.x += spark.vx * frame.dt;
        spark.y += spark.vy * frame.dt;
        spark.vy += 260 * frame.dt;

        ctx.save();
        ctx.globalAlpha = clamp(spark.life / spark.maxLife, 0, 1);
        ctx.fillStyle = spark.color;
        ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(spark.x, spark.y, spark.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      const markerRadius = 40 + pulse * 8;
      ctx.save();
      ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.beginPath();
      ctx.arc(markerX + 4, barY + barH / 2 + 4, markerRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = HYPER_ARCADE_THEME.score;
      ctx.beginPath();
      ctx.arc(markerX, barY + barH / 2, markerRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.stroke();

      ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
      ctx.font = `400 26px ${HYPER_ARCADE_THEME.fontDisplay}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.round(Math.abs(displayPos))), markerX, barY + barH / 2 + 2);
      ctx.restore();

      const leftPct = Math.round(clamp(50 - displayPos / 2, 0, 100));
      const rightPct = 100 - leftPct;

      ctx.save();
      ctx.font = `400 36px ${HYPER_ARCADE_THEME.fontDisplay}`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillStyle = teamAColor;
      ctx.fillText(`${leftPct}%`, barX, 580);

      ctx.textAlign = 'right';
      ctx.fillStyle = teamBColor;
      ctx.fillText(`${rightPct}%`, barX + barW, 580);
      ctx.restore();

      const statusText =
        Math.abs(displayPos) < 1
          ? 'ÉGALITÉ PARFAITE !'
          : displayPos < 0
            ? `${teamAName.toUpperCase()} MÈNENT !`
            : `${teamBName.toUpperCase()} MÈNENT !`;
      const statusColor =
        Math.abs(displayPos) < 1
          ? HYPER_ARCADE_THEME.score
          : displayPos < 0
            ? teamAColor
            : teamBColor;

      ctx.save();
      const pillW = 540;
      const pillH = 68;
      const pillX = (STAGE_SIZE - pillW) / 2;
      const pillY = 668;
      ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
      traceRoundedRect(ctx, pillX + 5, pillY + 5, pillW, pillH, 999);
      ctx.fill();

      ctx.fillStyle = statusColor;
      traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 999);
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.stroke();

      ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
      ctx.font = `400 30px ${HYPER_ARCADE_THEME.fontDisplay}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(statusText, STAGE_SIZE / 2, pillY + pillH / 2 + 2, pillW - 40);
      ctx.restore();

      ctx.save();
      const footX = 44;
      const footY = 826;
      const footW = STAGE_SIZE - 88;
      const footH = 198;
      ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
      traceRoundedRect(ctx, footX + 6, footY + 6, footW, footH, 24);
      ctx.fill();

      ctx.fillStyle = HYPER_ARCADE_THEME.surfaceElevated;
      traceRoundedRect(ctx, footX, footY, footW, footH, 24);
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.stroke();

      ctx.fillStyle = HYPER_ARCADE_THEME.primary;
      ctx.font = `400 34px ${HYPER_ARCADE_THEME.fontDisplay}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!pull 1   ·   !pull 2   ·   !pull 3', STAGE_SIZE / 2, footY + 72);

      ctx.fillStyle = HYPER_ARCADE_THEME.text;
      ctx.font = `600 24px ${HYPER_ARCADE_THEME.fontBody}`;
      const subHint = frame.isStreamView
        ? `Changer d'équipe : !bleu / !rouge · Cooldown 1.5s`
        : 'Touchez le plateau ou utilisez les boutons !';
      ctx.fillText(subHint, STAGE_SIZE / 2, footY + 136, footW - 48);
      ctx.restore();
    },

    onPointerDown(x, y, frame, onCommand) {
      if (frame.phase !== 'PLAYING') {
        return;
      }
      if (y >= 42 && y <= 204) {
        if (x < 500) {
          onCommand('!team1');
          return;
        }
        if (x > 580) {
          onCommand('!team2');
          return;
        }
      }
      const distFromCenter = Math.abs(x - STAGE_SIZE / 2);
      const power = distFromCenter > 300 ? 3 : distFromCenter > 150 ? 2 : 1;
      onCommand(`!pull ${power}`);
    },
  };
}

export const tugOfWarClient: GameClientDefinition<TugState, TugPlayerState> = {
  createRenderer: createTugOfWarRenderer,
  Controls: TugOfWarControls,
};
