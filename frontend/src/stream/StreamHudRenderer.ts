import {
  drawPlayerAvatar,
  HYPER_ARCADE_THEME,
  traceRoundedRect,
} from '../sdk/canvas';
import { getGameClient } from '../sdk/registry';
import {
  STAGE_SIZE,
  type FeedItem,
  type GameCanvasRenderer,
  type GameRenderFrame,
  type Platform,
  type StateUpdatePayload,
  type TeamId,
  type TeamsPayload,
  type TeamSnapshot,
} from '../sdk/types';

export const STREAM_WIDTH = 1080;
export const STREAM_HEIGHT = 1920;

const TOP_SAFE_ZONE = 80;
const TOP_HUD_HEIGHT = 280; // 80..360
const STAGE_TOP = TOP_SAFE_ZONE + TOP_HUD_HEIGHT; // 360
const BOTTOM_HUD_TOP = STAGE_TOP + STAGE_SIZE; // 1440
// 1440..1720 is Bottom HUD (280px); 1720..1920 is the 200px bottom mobile safe zone
const RIGHT_SAFE_MARGIN = 120;
const HUD_LEFT = 32;
const TOP_HUD_WIDTH = STREAM_WIDTH - HUD_LEFT * 2; // 1016px, centered at 540px with GameStage
const HUD_WIDTH = STREAM_WIDTH - HUD_LEFT - RIGHT_SAFE_MARGIN; // 928px (bottom HUD safe margin for YT/TikTok icons)

const CONFETTI_COLORS = [
  HYPER_ARCADE_THEME.primary,
  HYPER_ARCADE_THEME.teamA,
  HYPER_ARCADE_THEME.teamB,
  HYPER_ARCADE_THEME.score,
  HYPER_ARCADE_THEME.warning,
] as const;

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  vRot: number;
  color: string;
}

interface SoloAwardRow {
  playerKey: string;
  username: string;
  score: number;
  pointsAwarded: number;
  isWinner: boolean;
  team: TeamId | null;
}

function readString(obj: Record<string, unknown> | null | undefined, key: string): string | null {
  if (!obj) {
    return null;
  }
  const value = obj[key];
  return typeof value === 'string' ? value : null;
}

function readNumber(obj: Record<string, unknown> | null | undefined, key: string): number | null {
  if (!obj) {
    return null;
  }
  const value = obj[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readBoolean(obj: Record<string, unknown> | null | undefined, key: string): boolean {
  if (!obj) {
    return false;
  }
  return obj[key] === true;
}

function readRecord(
  obj: Record<string, unknown> | null | undefined,
  key: string,
): Record<string, unknown> | null {
  if (!obj) {
    return null;
  }
  const value = obj[key];
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function readStringArray(
  obj: Record<string, unknown> | null | undefined,
  key: string,
): string[] {
  if (!obj) {
    return [];
  }
  const value = obj[key];
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string');
}

function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) {
    end -= 1;
  }
  return `${text.slice(0, Math.max(1, end))}…`;
}

function drawArcadeBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  options: {
    fill: string;
    radius?: number;
    borderWidth?: number;
    borderColor?: string;
    shadowOffset?: number;
  },
): void {
  const radius = options.radius ?? 16;
  const borderWidth = options.borderWidth ?? 4;
  const borderColor = options.borderColor ?? HYPER_ARCADE_THEME.borderArcade;
  const shadowOffset = options.shadowOffset ?? 5;

  if (shadowOffset > 0) {
    ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
    traceRoundedRect(ctx, x + shadowOffset, y + shadowOffset, width, height, radius);
    ctx.fill();
  }

  ctx.fillStyle = options.fill;
  traceRoundedRect(ctx, x, y, width, height, radius);
  ctx.fill();

  if (borderWidth > 0) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = borderWidth;
    traceRoundedRect(ctx, x, y, width, height, radius);
    ctx.stroke();
  }
}

function drawPeopleIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  color: string,
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx - 5, cy - 5, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx - 5, cy + 8, 9, Math.PI, 0);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx + 7, cy - 6, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx + 7, cy + 8, 7, Math.PI, 0);
  ctx.fill();
  ctx.restore();
}

function getPlatformBadge(platform: Platform): { label: string; bg: string; fg: string } {
  switch (platform) {
    case 'youtube':
      return { label: 'YT', bg: HYPER_ARCADE_THEME.danger, fg: HYPER_ARCADE_THEME.onBrand };
    case 'tiktok':
      return { label: 'TT', bg: HYPER_ARCADE_THEME.teamB, fg: HYPER_ARCADE_THEME.onBright };
    case 'twitch':
      return { label: 'TW', bg: HYPER_ARCADE_THEME.brand, fg: HYPER_ARCADE_THEME.onBrand };
    case 'bot':
      return { label: 'BOT', bg: HYPER_ARCADE_THEME.textMuted, fg: HYPER_ARCADE_THEME.onBright };
    case 'web':
    default:
      return { label: 'PLAY', bg: HYPER_ARCADE_THEME.primary, fg: HYPER_ARCADE_THEME.onBright };
  }
}

function buildConfetti(): ConfettiPiece[] {
  const pieces: ConfettiPiece[] = [];
  for (let idx = 0; idx < 64; idx += 1) {
    pieces.push({
      x: ((idx * 173) % (STAGE_SIZE - 40)) + 20,
      y: ((idx * 251) % STAGE_SIZE) - STAGE_SIZE * 0.25,
      vx: ((idx % 5) - 2) * 28,
      vy: 140 + (idx % 6) * 38,
      size: 10 + (idx % 4) * 4,
      rotation: (idx * 0.7) % (Math.PI * 2),
      vRot: ((idx % 2 === 0 ? 1 : -1) * (2.2 + (idx % 3))),
      color: CONFETTI_COLORS[idx % CONFETTI_COLORS.length] ?? HYPER_ARCADE_THEME.score,
    });
  }
  return pieces;
}

export class StreamHudRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private state: StateUpdatePayload | null = null;
  private activeGameId: string | null = null;
  private activeRenderer: GameCanvasRenderer | null = null;
  private lastRenderMs = 0;
  private fontsReady = false;
  private confetti: ConfettiPiece[] = buildConfetti();
  private lastPhase: string | null = null;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = context;

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!this.disposed) {
          this.fontsReady = true;
        }
        return undefined;
      });
    }
  }

  public setState(nextState: StateUpdatePayload | null): void {
    this.state = nextState;
    if (!nextState) {
      return;
    }

    if (nextState.phase !== this.lastPhase) {
      if (nextState.phase === 'RESULTS') {
        this.confetti = buildConfetti();
      }
      this.lastPhase = nextState.phase;
    }

    const nextGame = nextState.game;
    if (!nextGame) {
      if (this.activeRenderer) {
        this.activeRenderer.dispose?.();
        this.activeRenderer = null;
        this.activeGameId = null;
      }
      return;
    }

    if (this.activeGameId !== nextGame.id) {
      this.activeRenderer?.dispose?.();
      this.activeRenderer = null;
      this.activeGameId = nextGame.id;

      const client = getGameClient(nextGame.id);
      if (client) {
        this.activeRenderer = client.createRenderer();
      }
    }

    if (this.activeRenderer?.onState) {
      this.activeRenderer.onState({
        state: nextGame.state,
        teams: nextState.teams,
        commands: nextGame.commands,
        timeLeft: nextState.time_left,
        phase: nextState.phase,
        isStreamView: true,
        nowSec: performance.now() / 1000,
      });
    }
  }

  public render(nowMs: number): void {
    if (this.disposed) {
      return;
    }
    const dt =
      this.lastRenderMs > 0
        ? Math.min(0.1, Math.max(0.001, (nowMs - this.lastRenderMs) / 1000))
        : 1 / 30;
    this.lastRenderMs = nowMs;
    const nowSec = nowMs / 1000;

    const ctx = this.ctx;
    ctx.save();

    // Base background across all 1080x1920
    this.drawBackdrop(ctx, nowSec);

    // Top HUD (y = 80..360)
    this.drawTopHud(ctx, nowSec);

    // Central GameStage (y = 360..1440, 1080x1080 clipped)
    ctx.save();
    ctx.translate(0, STAGE_TOP);
    ctx.beginPath();
    ctx.rect(0, 0, STAGE_SIZE, STAGE_SIZE);
    ctx.clip();
    this.drawGameStage(ctx, nowSec, dt);
    this.drawToasts(ctx);
    ctx.restore();

    // Stage frame dividers (subtle crisp arcade lines)
    ctx.fillStyle = HYPER_ARCADE_THEME.borderArcade;
    ctx.fillRect(0, STAGE_TOP - 3, STREAM_WIDTH, 6);
    ctx.fillRect(0, BOTTOM_HUD_TOP - 3, STREAM_WIDTH, 6);

    // Bottom HUD (y = 1440..1720)
    this.drawBottomHud(ctx);

    ctx.restore();
  }

  public dispose(): void {
    this.disposed = true;
    this.activeRenderer?.dispose?.();
    this.activeRenderer = null;
    this.activeGameId = null;
  }

  private displayFont(sizePx: number): string {
    const family = this.fontsReady ? HYPER_ARCADE_THEME.fontDisplay : 'sans-serif';
    return `400 ${sizePx}px ${family}`;
  }

  private bodyFont(weight: number, sizePx: number): string {
    const family = this.fontsReady ? HYPER_ARCADE_THEME.fontBody : 'sans-serif';
    return `${weight} ${sizePx}px ${family}`;
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D, nowSec: number): void {
    const phase = this.state?.phase ?? 'INTERMISSION';
    const primaryGlow =
      phase === 'TIEBREAKER'
        ? HYPER_ARCADE_THEME.warning
        : phase === 'RESULTS'
          ? HYPER_ARCADE_THEME.score
          : phase === 'INTERMISSION'
            ? HYPER_ARCADE_THEME.brand
            : HYPER_ARCADE_THEME.teamA;
    const secondaryGlow =
      phase === 'TIEBREAKER'
        ? HYPER_ARCADE_THEME.brand
        : phase === 'RESULTS'
          ? HYPER_ARCADE_THEME.primary
          : HYPER_ARCADE_THEME.teamB;

    // 1. Vivid Hyper Arcade electric gradient base
    const baseGrad = ctx.createLinearGradient(0, 0, STREAM_WIDTH, STREAM_HEIGHT);
    baseGrad.addColorStop(0, '#1F3DFF');
    baseGrad.addColorStop(0.28, '#6A1BFF');
    baseGrad.addColorStop(0.7, '#9D176E');
    baseGrad.addColorStop(1, '#1256A6');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, STREAM_WIDTH, STREAM_HEIGHT);

    // 2. Orbiting radial neon blooms in Top & Bottom HUD zones
    const topOrbX = STREAM_WIDTH * 0.5 + Math.sin(nowSec * 0.55) * 280;
    const topOrbY = 180 + Math.cos(nowSec * 0.4) * 70;
    const topBloom = ctx.createRadialGradient(topOrbX, topOrbY, 20, topOrbX, topOrbY, 460);
    topBloom.addColorStop(0, `${primaryGlow}AA`);
    topBloom.addColorStop(0.55, `${primaryGlow}44`);
    topBloom.addColorStop(1, 'rgba(31, 61, 255, 0)');
    ctx.fillStyle = topBloom;
    ctx.fillRect(0, 0, STREAM_WIDTH, STAGE_TOP + 40);

    const botOrbX = STREAM_WIDTH * 0.5 + Math.cos(nowSec * 0.48) * 260;
    const botOrbY = BOTTOM_HUD_TOP + 220 + Math.sin(nowSec * 0.6) * 65;
    const botBloom = ctx.createRadialGradient(botOrbX, botOrbY, 20, botOrbX, botOrbY, 480);
    botBloom.addColorStop(0, `${secondaryGlow}AA`);
    botBloom.addColorStop(0.55, `${secondaryGlow}44`);
    botBloom.addColorStop(1, 'rgba(18, 86, 166, 0)');
    ctx.fillStyle = botBloom;
    ctx.fillRect(0, BOTTOM_HUD_TOP - 40, STREAM_WIDTH, STREAM_HEIGHT - BOTTOM_HUD_TOP + 40);

    // 3. Scrolling diagonal pop-art stripes
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = primaryGlow;
    const stripePeriod = 140;
    const stripeOffset = (nowSec * 36) % stripePeriod;
    for (let x = -STREAM_HEIGHT; x < STREAM_WIDTH + STREAM_HEIGHT; x += stripePeriod) {
      ctx.beginPath();
      ctx.moveTo(x + stripeOffset, 0);
      ctx.lineTo(x + stripeOffset + 52, 0);
      ctx.lineTo(x + stripeOffset + 52 - 220, STREAM_HEIGHT);
      ctx.lineTo(x + stripeOffset - 220, STREAM_HEIGHT);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 4. Scrolling arcade neon grid
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 239, 255, 0.2)';
    ctx.lineWidth = 2;
    const step = 54;
    const shiftX = (nowSec * 14) % step;
    const shiftY = (nowSec * 22) % step;
    for (let x = shiftX; x <= STREAM_WIDTH; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, STREAM_HEIGHT);
      ctx.stroke();
    }
    for (let y = shiftY; y <= STREAM_HEIGHT; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(STREAM_WIDTH, y);
      ctx.stroke();
    }
    ctx.restore();

    // 5. Floating pop arcade shapes in top & bottom HUD bands
    const shapes = [
      { baseX: 110, y: 54, r: 16, speed: 42, color: HYPER_ARCADE_THEME.primary, kind: 'diamond' as const },
      { baseX: 410, y: 318, r: 13, speed: -34, color: HYPER_ARCADE_THEME.score, kind: 'circle' as const },
      { baseX: 780, y: 48, r: 18, speed: 30, color: HYPER_ARCADE_THEME.teamB, kind: 'circle' as const },
      { baseX: 980, y: 332, r: 14, speed: -46, color: HYPER_ARCADE_THEME.teamA, kind: 'diamond' as const },
      { baseX: 160, y: 1768, r: 17, speed: 38, color: HYPER_ARCADE_THEME.teamA, kind: 'diamond' as const },
      { baseX: 520, y: 1846, r: 15, speed: -32, color: HYPER_ARCADE_THEME.primary, kind: 'circle' as const },
      { baseX: 840, y: 1782, r: 18, speed: 28, color: HYPER_ARCADE_THEME.score, kind: 'diamond' as const },
    ];
    for (let i = 0; i < shapes.length; i += 1) {
      const sh = shapes[i];
      if (!sh) {
        continue;
      }
      const rawX = (sh.baseX + nowSec * sh.speed) % (STREAM_WIDTH + 80);
      const sx = rawX < -40 ? rawX + STREAM_WIDTH + 80 : rawX;
      const sy = sh.y + Math.sin(nowSec * 1.8 + i) * 10;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(nowSec * 0.9 + i);
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = sh.color;
      ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
      ctx.lineWidth = 3;
      if (sh.kind === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, sh.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -sh.r);
        ctx.lineTo(sh.r, 0);
        ctx.lineTo(0, sh.r);
        ctx.lineTo(-sh.r, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawTopHud(ctx: CanvasRenderingContext2D, nowSec: number): void {
    const st = this.state;
    const rowY = TOP_SAFE_ZONE + 12; // 92
    const rowH = 84;

    // 1. Game / Phase badge (left)
    const phaseKey = st ? st.phase : 'CONNECTING';
    const phaseLabel =
      phaseKey === 'PLAYING'
        ? 'EN JEU'
        : phaseKey === 'RESULTS'
          ? 'RÉSULTATS'
          : phaseKey === 'TIEBREAKER'
            ? 'DUEL'
            : phaseKey === 'CONNECTING'
              ? 'CONNEXION'
              : 'LOBBY';
    const titleText =
      st?.game?.name ??
      (phaseKey === 'INTERMISSION'
        ? 'PROCHAIN JEU'
        : phaseKey === 'RESULTS'
          ? 'FIN DE MANCHE'
          : phaseLabel);
    const titleW = 512;
    drawArcadeBox(ctx, HUD_LEFT, rowY, titleW, rowH, {
      fill: '#182D6E',
      radius: 16,
      borderWidth: 4,
      borderColor: HYPER_ARCADE_THEME.teamA,
      shadowOffset: 5,
    });

    // Accent pill inside title card
    const pillColor =
      phaseKey === 'TIEBREAKER'
        ? HYPER_ARCADE_THEME.warning
        : phaseKey === 'RESULTS'
          ? HYPER_ARCADE_THEME.score
          : phaseKey === 'INTERMISSION'
            ? HYPER_ARCADE_THEME.brand
            : HYPER_ARCADE_THEME.primary;
    const pillFg =
      phaseKey === 'INTERMISSION' ? HYPER_ARCADE_THEME.onBrand : HYPER_ARCADE_THEME.onBright;

    drawArcadeBox(ctx, HUD_LEFT + 12, rowY + 14, 128, 56, {
      fill: pillColor,
      radius: 12,
      borderWidth: 3,
      shadowOffset: 0,
    });
    ctx.fillStyle = pillFg;
    ctx.font = this.bodyFont(800, 18);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, phaseLabel, 114), HUD_LEFT + 76, rowY + 42);

    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    ctx.font = this.displayFont(28);
    ctx.textAlign = 'left';
    ctx.fillText(truncateText(ctx, titleText.toUpperCase(), titleW - 166), HUD_LEFT + 154, rowY + 44);

    // 2. Countdown timer (center)
    const timeLeft = st?.time_left ?? 0;
    const isUrgent = timeLeft > 0 && timeLeft < 15 && st?.phase !== 'INTERMISSION';
    const timerX = HUD_LEFT + titleW + 16;
    const timerW = 256;
    drawArcadeBox(ctx, timerX, rowY, timerW, rowH, {
      fill: '#233B92',
      radius: 16,
      borderWidth: 4,
      borderColor: isUrgent ? HYPER_ARCADE_THEME.warning : HYPER_ARCADE_THEME.score,
      shadowOffset: 5,
    });

    const pulseScale = isUrgent ? 1 + Math.sin(nowSec * 6) * 0.04 : 1;
    ctx.save();
    ctx.translate(timerX + timerW / 2, rowY + rowH / 2 + 2);
    ctx.scale(pulseScale, pulseScale);
    ctx.fillStyle = isUrgent ? HYPER_ARCADE_THEME.warning : HYPER_ARCADE_THEME.text;
    ctx.font = this.displayFont(42);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatCountdown(timeLeft), 0, 0);
    ctx.restore();

    // 3. Active players count (right, within TOP_HUD_WIDTH)
    const countX = timerX + timerW + 16;
    const countW = HUD_LEFT + TOP_HUD_WIDTH - countX; // 216px
    drawArcadeBox(ctx, countX, rowY, countW, rowH, {
      fill: '#182D6E',
      radius: 16,
      borderWidth: 4,
      borderColor: HYPER_ARCADE_THEME.primary,
      shadowOffset: 5,
    });
    drawPeopleIcon(ctx, countX + 42, rowY + 42, HYPER_ARCADE_THEME.primary);
    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    ctx.font = this.displayFont(34);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(st?.active_players_count ?? 0), countX + 70, rowY + 44);

    // 4. Second row: Team bar OR Solo/Status strip (y = 192..344, height = 152)
    const barY = rowY + rowH + 16; // 192
    const barH = 150;
    if (st?.teams) {
      this.drawTeamBar(ctx, st.teams, HUD_LEFT, barY, TOP_HUD_WIDTH, barH);
    } else {
      this.drawSoloStatusBar(ctx, st, HUD_LEFT, barY, TOP_HUD_WIDTH, barH);
    }
  }

  private drawTeamBar(
    ctx: CanvasRenderingContext2D,
    teams: TeamsPayload,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void {
    const halfW = (width - 16) / 2;
    this.drawTeamCard(ctx, teams.team_a, teams.strategy, x, y, halfW, height, true);
    this.drawTeamCard(ctx, teams.team_b, teams.strategy, x + halfW + 16, y, halfW, height, false);
  }

  private drawTeamCard(
    ctx: CanvasRenderingContext2D,
    team: TeamSnapshot,
    strategy: TeamsPayload['strategy'],
    x: number,
    y: number,
    width: number,
    height: number,
    isLeft: boolean,
  ): void {
    const teamColor = isLeft ? HYPER_ARCADE_THEME.teamA : HYPER_ARCADE_THEME.teamB;
    drawArcadeBox(ctx, x, y, width, height, {
      fill: isLeft ? '#103466' : '#3C165B',
      radius: 16,
      borderWidth: 4,
      borderColor: teamColor,
      shadowOffset: 5,
    });

    // Top color accent bar
    ctx.fillStyle = teamColor;
    traceRoundedRect(ctx, x + 4, y + 4, width - 8, 12, 8);
    ctx.fill();

    // Team name & count
    ctx.fillStyle = teamColor;
    ctx.font = this.displayFont(26);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, team.name.toUpperCase(), width - 110), x + 18, y + 42);

    drawArcadeBox(ctx, x + width - 88, y + 24, 72, 36, {
      fill: teamColor,
      radius: 10,
      borderWidth: 3,
      shadowOffset: 0,
    });
    ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
    ctx.font = this.bodyFont(800, 20);
    ctx.textAlign = 'center';
    ctx.fillText(String(team.count), x + width - 52, y + 42);

    // Strategy detail: ALPHA_SPLIT rule or LIST previews
    if (strategy === 'ALPHA_SPLIT' || team.members_preview.length === 0) {
      const ruleText = team.rule ? `PSEUDOS: ${team.rule}` : `${team.count} JOUEURS`;
      drawArcadeBox(ctx, x + 16, y + 76, width - 32, 54, {
        fill: HYPER_ARCADE_THEME.surfaceElevated,
        radius: 12,
        borderWidth: 2,
        shadowOffset: 0,
      });
      ctx.fillStyle = HYPER_ARCADE_THEME.text;
      ctx.font = this.bodyFont(700, 22);
      ctx.textAlign = 'center';
      ctx.fillText(truncateText(ctx, ruleText, width - 56), x + width / 2, y + 103);
      return;
    }

    // LIST strategy: show up to 4 member avatars + names
    const maxShow = Math.min(4, team.members_preview.length);
    const slotW = (width - 32) / maxShow;
    for (let idx = 0; idx < maxShow; idx += 1) {
      const member = team.members_preview[idx];
      if (!member) {
        continue;
      }
      const cx = x + 16 + slotW * idx + slotW / 2;
      drawPlayerAvatar(ctx, member, cx, y + 92, 20);
      ctx.fillStyle = HYPER_ARCADE_THEME.text;
      ctx.font = this.bodyFont(600, 14);
      ctx.textAlign = 'center';
      ctx.fillText(truncateText(ctx, member.username, slotW - 8), cx, y + 128);
    }
  }

  private drawSoloStatusBar(
    ctx: CanvasRenderingContext2D,
    st: StateUpdatePayload | null,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void {
    drawArcadeBox(ctx, x, y, width, height, {
      fill: '#1B3178',
      radius: 16,
      borderWidth: 4,
      borderColor: HYPER_ARCADE_THEME.teamA,
      shadowOffset: 5,
    });

    if (!st) {
      ctx.fillStyle = HYPER_ARCADE_THEME.textMuted;
      ctx.font = this.bodyFont(700, 26);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SYNCHRONISATION AVEC L’ARÈNE…', x + width / 2, y + height / 2);
      return;
    }

    if (st.phase === 'INTERMISSION') {
      const hype = Math.max(0, Math.min(100, readNumber(st.intermission, 'hype') ?? 0));
      const readyCount = readNumber(st.intermission, 'ready_count') ?? st.active_players_count;

      ctx.fillStyle = HYPER_ARCADE_THEME.text;
      ctx.font = this.displayFont(24);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('JAUGE DE HYPE', x + 24, y + 38);

      ctx.fillStyle = HYPER_ARCADE_THEME.score;
      ctx.font = this.displayFont(28);
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(hype)}%  ·  ${readyCount} PRÊTS`, x + width - 24, y + 38);

      // Hype bar track
      const trackX = x + 24;
      const trackY = y + 70;
      const trackW = width - 48;
      const trackH = 52;
      drawArcadeBox(ctx, trackX, trackY, trackW, trackH, {
        fill: HYPER_ARCADE_THEME.bg,
        radius: 14,
        borderWidth: 4,
        shadowOffset: 0,
      });

      const fillW = Math.max(0, Math.round(((trackW - 12) * hype) / 100));
      if (fillW > 8) {
        const grad = ctx.createLinearGradient(trackX, 0, trackX + trackW, 0);
        grad.addColorStop(0, HYPER_ARCADE_THEME.teamB);
        grad.addColorStop(0.5, HYPER_ARCADE_THEME.warning);
        grad.addColorStop(1, HYPER_ARCADE_THEME.score);
        ctx.fillStyle = grad;
        traceRoundedRect(ctx, trackX + 6, trackY + 6, fillW, trackH - 12, 10);
        ctx.fill();
      }
      return;
    }

    const modeBadge = st.game?.mode === 'solo' ? 'MODE SOLO' : 'ARÈNE LIVE';
    drawArcadeBox(ctx, x + 24, y + 46, 200, 58, {
      fill: HYPER_ARCADE_THEME.brand,
      radius: 14,
      borderWidth: 3,
      shadowOffset: 0,
    });
    ctx.fillStyle = HYPER_ARCADE_THEME.onBrand;
    ctx.font = this.bodyFont(800, 22);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(modeBadge, x + 124, y + 75);

    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    ctx.font = this.bodyFont(700, 22);
    ctx.textAlign = 'left';
    const subtitle =
      st.phase === 'TIEBREAKER'
        ? 'ÉGALITÉ ! SPAMMEZ LE CHAT POUR DÉPARTAGER !'
        : st.phase === 'RESULTS'
          ? 'MANCHE TERMINÉE — CLASSEMENT EN DIRECT'
          : 'CHAQUE MESSAGE COMPTE — JOUEZ AU CHAT !';
    ctx.fillText(truncateText(ctx, subtitle, width - 268), x + 244, y + 75);
  }

  private drawGameStage(
    ctx: CanvasRenderingContext2D,
    nowSec: number,
    dt: number,
  ): void {
    const st = this.state;
    if (!st) {
      this.drawConnectingStage(ctx, nowSec);
      return;
    }

    switch (st.phase) {
      case 'INTERMISSION':
        this.drawIntermissionStage(ctx, st, nowSec);
        break;
      case 'PLAYING':
        this.drawPlayingStage(ctx, st, nowSec, dt);
        break;
      case 'TIEBREAKER':
        this.drawTiebreakerStage(ctx, st, nowSec);
        break;
      case 'RESULTS':
        this.drawResultsStage(ctx, st, dt);
        break;
    }
  }

  private drawConnectingStage(ctx: CanvasRenderingContext2D, nowSec: number): void {
    const grad = ctx.createLinearGradient(0, 0, STAGE_SIZE, STAGE_SIZE);
    grad.addColorStop(0, HYPER_ARCADE_THEME.surface);
    grad.addColorStop(1, HYPER_ARCADE_THEME.brand);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

    const bob = Math.sin(nowSec * 3) * 8;
    ctx.fillStyle = HYPER_ARCADE_THEME.score;
    ctx.font = this.displayFont(64);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HYPER ARCADE', STAGE_SIZE / 2, STAGE_SIZE / 2 - 40 + bob);

    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    ctx.font = this.bodyFont(700, 30);
    ctx.fillText('CONNEXION AU SERVEUR DE JEU…', STAGE_SIZE / 2, STAGE_SIZE / 2 + 44);
  }

  private drawIntermissionStage(
    ctx: CanvasRenderingContext2D,
    st: StateUpdatePayload,
    nowSec: number,
  ): void {
    // Arena gradient background
    const bgGrad = ctx.createLinearGradient(0, 0, STAGE_SIZE, STAGE_SIZE);
    bgGrad.addColorStop(0, HYPER_ARCADE_THEME.surface);
    bgGrad.addColorStop(1, HYPER_ARCADE_THEME.brand);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

    // Diagonal speed stripes
    ctx.save();
    ctx.fillStyle = 'rgba(255, 253, 245, 0.05)';
    const offset = (nowSec * 60) % 120;
    for (let x = -STAGE_SIZE; x < STAGE_SIZE * 2; x += 120) {
      ctx.beginPath();
      ctx.moveTo(x + offset, 0);
      ctx.lineTo(x + 48 + offset, 0);
      ctx.lineTo(x - 240 + offset, STAGE_SIZE);
      ctx.lineTo(x - 288 + offset, STAGE_SIZE);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Central title card
    drawArcadeBox(ctx, 84, 120, STAGE_SIZE - 168, 220, {
      fill: HYPER_ARCADE_THEME.surface,
      radius: 28,
      borderWidth: 6,
      shadowOffset: 10,
    });

    ctx.fillStyle = HYPER_ARCADE_THEME.score;
    ctx.font = this.displayFont(68);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('INTERMISSION', STAGE_SIZE / 2, 200);

    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    ctx.font = this.bodyFont(700, 30);
    ctx.fillText('PROCHAINE MANCHE DANS UN INSTANT', STAGE_SIZE / 2, 282);

    // Hype gauge card
    const hype = Math.max(0, Math.min(100, readNumber(st.intermission, 'hype') ?? 0));
    const readyCount = readNumber(st.intermission, 'ready_count') ?? st.active_players_count;

    drawArcadeBox(ctx, 84, 390, STAGE_SIZE - 168, 230, {
      fill: HYPER_ARCADE_THEME.surfaceElevated,
      radius: 24,
      borderWidth: 5,
      shadowOffset: 8,
    });

    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    ctx.font = this.displayFont(34);
    ctx.textAlign = 'left';
    ctx.fillText('HYPE DU LOBBY', 124, 444);

    ctx.fillStyle = HYPER_ARCADE_THEME.score;
    ctx.font = this.displayFont(40);
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(hype)}%`, STAGE_SIZE - 124, 444);

    const barX = 124;
    const barY = 486;
    const barW = STAGE_SIZE - 248;
    const barH = 62;
    drawArcadeBox(ctx, barX, barY, barW, barH, {
      fill: HYPER_ARCADE_THEME.bg,
      radius: 16,
      borderWidth: 4,
      shadowOffset: 0,
    });

    const fillW = Math.max(0, Math.round(((barW - 14) * hype) / 100));
    if (fillW > 10) {
      const hypeGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      hypeGrad.addColorStop(0, '#FF29B8');
      hypeGrad.addColorStop(0.5, '#FF7900');
      hypeGrad.addColorStop(1, '#FFE600');
      ctx.fillStyle = hypeGrad;
      traceRoundedRect(ctx, barX + 7, barY + 7, fillW, barH - 14, 10);
      ctx.fill();
    }

    ctx.fillStyle = HYPER_ARCADE_THEME.textMuted;
    ctx.font = this.bodyFont(700, 24);
    ctx.textAlign = 'center';
    ctx.fillText(`${readyCount} JOUEUR${readyCount > 1 ? 'S' : ''} PRÊT${readyCount > 1 ? 'S' : ''}`, STAGE_SIZE / 2, 586);

    // Acid Lime READY CTA
    const ctaPulse = 1 + Math.sin(nowSec * 3.5) * 0.02;
    ctx.save();
    ctx.translate(STAGE_SIZE / 2, 728);
    ctx.scale(ctaPulse, ctaPulse);
    drawArcadeBox(ctx, -340, -58, 680, 116, {
      fill: HYPER_ARCADE_THEME.primary,
      radius: 24,
      borderWidth: 6,
      shadowOffset: 8,
    });
    ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
    ctx.font = this.displayFont(42);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TAPE !READY OU REJOINS /PLAY', 0, 2);
    ctx.restore();

    // Recent ready players strip from recent_feed
    const recent = st.recent_feed.slice(-6);
    if (recent.length > 0) {
      const spacing = 136;
      const startX = STAGE_SIZE / 2 - ((recent.length - 1) * spacing) / 2;
      for (let idx = 0; idx < recent.length; idx += 1) {
        const item = recent[idx];
        if (!item) {
          continue;
        }
        const cx = startX + idx * spacing;
        drawPlayerAvatar(ctx, item, cx, 904, 34);
        ctx.fillStyle = HYPER_ARCADE_THEME.text;
        ctx.font = this.bodyFont(700, 18);
        ctx.textAlign = 'center';
        ctx.fillText(truncateText(ctx, item.username, 116), cx, 962);
      }
    }
  }

  private drawPlayingStage(
    ctx: CanvasRenderingContext2D,
    st: StateUpdatePayload,
    nowSec: number,
    dt: number,
  ): void {
    const game = st.game;
    if (game && this.activeRenderer) {
      const frame: GameRenderFrame = {
        state: game.state,
        teams: st.teams,
        commands: game.commands,
        timeLeft: st.time_left,
        phase: st.phase,
        isStreamView: true,
        nowSec,
        dt,
      };
      this.activeRenderer.render(ctx, frame);
      return;
    }

    // Fallback when no GameCanvasRenderer is registered for the active game
    ctx.fillStyle = HYPER_ARCADE_THEME.surface;
    ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);
    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    ctx.font = this.displayFont(48);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(game?.name.toUpperCase() ?? 'EN COURS', STAGE_SIZE / 2, STAGE_SIZE / 2 - 20);
    ctx.fillStyle = HYPER_ARCADE_THEME.textMuted;
    ctx.font = this.bodyFont(600, 26);
    ctx.fillText('RENDU DU MINI-JEU EN ATTENTE', STAGE_SIZE / 2, STAGE_SIZE / 2 + 36);
  }

  private drawTiebreakerStage(
    ctx: CanvasRenderingContext2D,
    st: StateUpdatePayload,
    nowSec: number,
  ): void {
    // Urgent orange/cobalt duel without dangerous strobe (gentle smooth pulse only)
    const bgGrad = ctx.createLinearGradient(0, 0, STAGE_SIZE, STAGE_SIZE);
    bgGrad.addColorStop(0, HYPER_ARCADE_THEME.brand);
    bgGrad.addColorStop(1, '#1A1128');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

    const glowAlpha = 0.14 + Math.sin(nowSec * 3) * 0.05;
    ctx.fillStyle = `rgba(255, 121, 0, ${glowAlpha.toFixed(3)})`;
    ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

    drawArcadeBox(ctx, 84, 96, STAGE_SIZE - 168, 180, {
      fill: HYPER_ARCADE_THEME.warning,
      radius: 26,
      borderWidth: 6,
      shadowOffset: 10,
    });
    ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
    ctx.font = this.displayFont(64);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TIE-BREAKER !', STAGE_SIZE / 2, 162);
    ctx.font = this.bodyFont(800, 28);
    ctx.fillText('HYPE RUSH — SPAMMEZ LE CHAT POUR GAGNER', STAGE_SIZE / 2, 232);

    const tb = st.tiebreaker;
    const mode = readString(tb, 'mode') ?? st.game?.mode ?? 'team';
    const counts = readRecord(tb, 'counts');
    const contenders = readStringArray(tb, 'contenders');

    if (mode === 'team') {
      const countA = readNumber(counts, 'team_a') ?? 0;
      const countB = readNumber(counts, 'team_b') ?? 0;
      const total = Math.max(1, countA + countB);
      const ratioA = countA / total;

      const nameA = st.teams?.team_a.name ?? 'ÉQUIPE A';
      const nameB = st.teams?.team_b.name ?? 'ÉQUIPE B';

      // Duel cards
      drawArcadeBox(ctx, 84, 340, 420, 240, {
        fill: HYPER_ARCADE_THEME.surface,
        radius: 22,
        borderWidth: 5,
        shadowOffset: 8,
      });
      ctx.fillStyle = HYPER_ARCADE_THEME.teamA;
      ctx.font = this.displayFont(34);
      ctx.fillText(truncateText(ctx, nameA.toUpperCase(), 380), 294, 404);
      ctx.font = this.displayFont(84);
      ctx.fillText(String(countA), 294, 496);

      drawArcadeBox(ctx, STAGE_SIZE - 504, 340, 420, 240, {
        fill: HYPER_ARCADE_THEME.surface,
        radius: 22,
        borderWidth: 5,
        shadowOffset: 8,
      });
      ctx.fillStyle = HYPER_ARCADE_THEME.teamB;
      ctx.font = this.displayFont(34);
      ctx.fillText(truncateText(ctx, nameB.toUpperCase(), 380), STAGE_SIZE - 294, 404);
      ctx.font = this.displayFont(84);
      ctx.fillText(String(countB), STAGE_SIZE - 294, 496);

      // Tug bar
      const barX = 84;
      const barY = 640;
      const barW = STAGE_SIZE - 168;
      const barH = 74;
      drawArcadeBox(ctx, barX, barY, barW, barH, {
        fill: HYPER_ARCADE_THEME.bg,
        radius: 18,
        borderWidth: 5,
        shadowOffset: 6,
      });
      const splitW = Math.round((barW - 12) * ratioA);
      ctx.fillStyle = HYPER_ARCADE_THEME.teamA;
      traceRoundedRect(ctx, barX + 6, barY + 6, Math.max(18, splitW), barH - 12, 12);
      ctx.fill();
      ctx.fillStyle = HYPER_ARCADE_THEME.teamB;
      traceRoundedRect(
        ctx,
        barX + 6 + Math.max(18, splitW),
        barY + 6,
        Math.max(18, barW - 12 - Math.max(18, splitW)),
        barH - 12,
        12,
      );
      ctx.fill();
    } else {
      const topList = contenders.slice(0, 5);
      const maxCount = Math.max(
        1,
        ...topList.map((key) => readNumber(counts, key) ?? 0),
      );
      for (let idx = 0; idx < topList.length; idx += 1) {
        const key = topList[idx];
        if (!key) {
          continue;
        }
        const val = readNumber(counts, key) ?? 0;
        const y = 340 + idx * 112;
        drawArcadeBox(ctx, 84, y, STAGE_SIZE - 168, 90, {
          fill: HYPER_ARCADE_THEME.surface,
          radius: 18,
          borderWidth: 4,
          shadowOffset: 6,
        });
        const fillW = Math.max(24, Math.round(((STAGE_SIZE - 200) * val) / maxCount));
        ctx.fillStyle = HYPER_ARCADE_THEME.warning;
        traceRoundedRect(ctx, 100, y + 12, fillW, 66, 12);
        ctx.fill();

        ctx.fillStyle = HYPER_ARCADE_THEME.text;
        ctx.font = this.bodyFont(800, 28);
        ctx.textAlign = 'left';
        ctx.fillText(truncateText(ctx, key.replace(/^[^:]+:/, ''), 600), 124, y + 46);
        ctx.textAlign = 'right';
        ctx.fillText(`${val} ACT`, STAGE_SIZE - 116, y + 46);
      }
    }

    // Bottom instruction pill
    drawArcadeBox(ctx, 160, 860, STAGE_SIZE - 320, 96, {
      fill: HYPER_ARCADE_THEME.score,
      radius: 20,
      borderWidth: 5,
      shadowOffset: 6,
    });
    ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
    ctx.font = this.displayFont(34);
    ctx.textAlign = 'center';
    ctx.fillText('ENVOYEZ N’IMPORTE QUEL MESSAGE !', STAGE_SIZE / 2, 910);
  }

  private drawResultsStage(
    ctx: CanvasRenderingContext2D,
    st: StateUpdatePayload,
    dt: number,
  ): void {
    // Dark cobalt backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, STAGE_SIZE);
    bgGrad.addColorStop(0, HYPER_ARCADE_THEME.surface);
    bgGrad.addColorStop(1, HYPER_ARCADE_THEME.brand);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

    const results = st.results;
    const mode = readString(results, 'mode') ?? st.game?.mode ?? 'team';
    const winnerLabel = readString(results, 'winner_label') ?? 'draw';
    const unranked = readBoolean(results, 'unranked');
    const hadTiebreaker = readBoolean(results, 'had_tiebreaker');
    const awardsMap = readRecord(results, 'awards');

    // Header
    ctx.fillStyle = HYPER_ARCADE_THEME.score;
    ctx.font = this.displayFont(68);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('RÉSULTATS !', STAGE_SIZE / 2, 120);

    if (unranked || hadTiebreaker) {
      const sub = [
        hadTiebreaker ? 'APRÈS TIE-BREAKER' : null,
        unranked ? 'PARTIE NON CLASSÉE' : null,
      ]
        .filter((part): part is string => part !== null)
        .join(' · ');
      ctx.fillStyle = HYPER_ARCADE_THEME.text;
      ctx.font = this.bodyFont(700, 22);
      ctx.fillText(sub, STAGE_SIZE / 2, 182);
    }

    if (mode === 'team') {
      const isTeamA = winnerLabel === 'team_a';
      const isTeamB = winnerLabel === 'team_b';
      const bannerColor = isTeamA
        ? HYPER_ARCADE_THEME.teamA
        : isTeamB
          ? HYPER_ARCADE_THEME.teamB
          : HYPER_ARCADE_THEME.score;
      const teamTitle = isTeamA
        ? (st.teams?.team_a.name ?? 'ÉQUIPE A').toUpperCase()
        : isTeamB
          ? (st.teams?.team_b.name ?? 'ÉQUIPE B').toUpperCase()
          : 'ÉGALITÉ PARFAITE';

      drawArcadeBox(ctx, 100, 250, STAGE_SIZE - 200, 250, {
        fill: HYPER_ARCADE_THEME.score,
        radius: 28,
        borderWidth: 6,
        shadowOffset: 10,
      });
      ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
      ctx.font = this.bodyFont(800, 28);
      ctx.fillText(isTeamA || isTeamB ? 'VICTOIRE DE L’ÉQUIPE' : 'MATCH NUL', STAGE_SIZE / 2, 314);
      ctx.font = this.displayFont(60);
      ctx.fillText(truncateText(ctx, teamTitle, STAGE_SIZE - 260), STAGE_SIZE / 2, 396);

      drawArcadeBox(ctx, STAGE_SIZE / 2 - 140, 446, 280, 34, {
        fill: bannerColor,
        radius: 10,
        borderWidth: 3,
        shadowOffset: 0,
      });
    }

    // Extract sorted solo/top awards for podium
    const rows = this.extractSortedAwards(awardsMap);
    const podium = rows.slice(0, 3);
    const podiumYBase = mode === 'team' ? 560 : 270;

    if (podium.length > 0) {
      // Visual podium order: 2nd (left), 1st (center), 3rd (right)
      const colW = 264;
      const gap = 24;
      const startX = (STAGE_SIZE - (colW * 3 + gap * 2)) / 2;
      const slots: Array<{ row: SoloAwardRow | undefined; x: number; h: number; rank: string }> = [
        { row: podium[1], x: startX, h: 270, rank: '#2' },
        { row: podium[0], x: startX + colW + gap, h: 340, rank: '#1' },
        { row: podium[2], x: startX + (colW + gap) * 2, h: 230, rank: '#3' },
      ];
      const bottomY = podiumYBase + 380;

      for (const slot of slots) {
        if (!slot.row) {
          continue;
        }
        const topY = bottomY - slot.h;
        drawArcadeBox(ctx, slot.x, topY, colW, slot.h, {
          fill: slot.rank === '#1' ? HYPER_ARCADE_THEME.score : HYPER_ARCADE_THEME.surface,
          radius: 22,
          borderWidth: 5,
          shadowOffset: 8,
        });
        const fg =
          slot.rank === '#1' ? HYPER_ARCADE_THEME.onBright : HYPER_ARCADE_THEME.text;

        ctx.fillStyle = fg;
        ctx.font = this.displayFont(46);
        ctx.textAlign = 'center';
        ctx.fillText(slot.rank, slot.x + colW / 2, topY + 46);

        ctx.font = this.bodyFont(800, 26);
        ctx.fillText(
          truncateText(ctx, slot.row.username, colW - 36),
          slot.x + colW / 2,
          topY + 100,
        );

        ctx.font = this.displayFont(32);
        ctx.fillText(`${slot.row.score} PTS`, slot.x + colW / 2, topY + 148);

        if (slot.row.pointsAwarded > 0) {
          ctx.fillStyle =
            slot.rank === '#1' ? HYPER_ARCADE_THEME.onBright : HYPER_ARCADE_THEME.primary;
          ctx.font = this.bodyFont(800, 22);
          ctx.fillText(`+${slot.row.pointsAwarded} GLOBAL`, slot.x + colW / 2, topY + 190);
        }
      }
    }

    // Update & draw confetti particles
    this.updateAndDrawConfetti(ctx, dt);
  }

  private extractSortedAwards(awardsMap: Record<string, unknown> | null): SoloAwardRow[] {
    if (!awardsMap) {
      return [];
    }
    const rows: SoloAwardRow[] = [];
    for (const [playerKey, raw] of Object.entries(awardsMap)) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        continue;
      }
      const entry = raw as Record<string, unknown>;
      const username = readString(entry, 'username') ?? playerKey;
      const score = readNumber(entry, 'game_score') ?? 0;
      const pointsAwarded = readNumber(entry, 'points_awarded') ?? 0;
      const isWinner = readBoolean(entry, 'is_winner');
      const rawTeam = readString(entry, 'team');
      const team: TeamId | null =
        rawTeam === 'team_a' || rawTeam === 'team_b' ? rawTeam : null;
      rows.push({
        playerKey,
        username,
        score,
        pointsAwarded,
        isWinner,
        team,
      });
    }
    rows.sort((a, b) => {
      if (a.isWinner !== b.isWinner) {
        return a.isWinner ? -1 : 1;
      }
      if (a.score !== b.score) {
        return b.score - a.score;
      }
      return b.pointsAwarded - a.pointsAwarded;
    });
    return rows;
  }

  private updateAndDrawConfetti(ctx: CanvasRenderingContext2D, dt: number): void {
    for (const piece of this.confetti) {
      piece.x += piece.vx * dt;
      piece.y += piece.vy * dt;
      piece.rotation += piece.vRot * dt;
      if (piece.y > STAGE_SIZE + 24) {
        piece.y = -24;
      }
      if (piece.x < -20) {
        piece.x = STAGE_SIZE + 16;
      } else if (piece.x > STAGE_SIZE + 20) {
        piece.x = -16;
      }

      ctx.save();
      ctx.translate(piece.x, piece.y);
      ctx.rotate(piece.rotation);
      ctx.fillStyle = piece.color;
      ctx.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2);
      ctx.restore();
    }
  }

  private drawToasts(ctx: CanvasRenderingContext2D): void {
    const toasts = this.state?.toasts;
    if (!toasts || toasts.length === 0) {
      return;
    }
    const latest = toasts[toasts.length - 1];
    if (!latest) {
      return;
    }
    const message = readString(latest, 'message');
    if (!message) {
      return;
    }
    const kind = readString(latest, 'kind') ?? 'info';
    const rawTeam = readString(latest, 'team');

    const bg =
      kind === 'announcement'
        ? HYPER_ARCADE_THEME.score
        : rawTeam === 'team_a'
          ? HYPER_ARCADE_THEME.teamA
          : rawTeam === 'team_b'
            ? HYPER_ARCADE_THEME.teamB
            : HYPER_ARCADE_THEME.primary;

    const bannerW = STAGE_SIZE - 160;
    drawArcadeBox(ctx, 80, 22, bannerW, 74, {
      fill: bg,
      radius: 18,
      borderWidth: 4,
      shadowOffset: 6,
    });
    ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
    ctx.font = this.bodyFont(800, 26);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, message, bannerW - 48), STAGE_SIZE / 2, 59);
  }

  private drawBottomHud(ctx: CanvasRenderingContext2D): void {
    const st = this.state;
    const topY = BOTTOM_HUD_TOP + 16; // 1456
    const feedBoxW = HUD_WIDTH; // 928px (keeps 120px right safe margin)

    // 1. Commands help strip (y = 1456..1510)
    this.drawCommandsStrip(ctx, st, HUD_LEFT, topY, feedBoxW, 54);

    // 2. Recent feed box (y = 1522..1704)
    this.drawRecentFeed(ctx, st?.recent_feed ?? [], HUD_LEFT, topY + 66, feedBoxW, 182);
  }

  private drawCommandsStrip(
    ctx: CanvasRenderingContext2D,
    st: StateUpdatePayload | null,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void {
    drawArcadeBox(ctx, x, y, width, height, {
      fill: '#233C8E',
      radius: 14,
      borderWidth: 3,
      borderColor: HYPER_ARCADE_THEME.primary,
      shadowOffset: 4,
    });

    const commands = st?.game?.commands ?? [];
    ctx.textBaseline = 'middle';

    if (commands.length === 0) {
      const hint =
        st?.phase === 'INTERMISSION'
          ? 'COMMANDES: !ready · /play pour rejoindre en 1 clic'
          : 'CHAT: envoyez vos commandes ou jouez sur /play';
      ctx.fillStyle = HYPER_ARCADE_THEME.primary;
      ctx.font = this.bodyFont(700, 20);
      ctx.textAlign = 'left';
      ctx.fillText(truncateText(ctx, hint, width - 32), x + 16, y + height / 2);
      return;
    }

    let cursorX = x + 12;
    const maxPills = Math.min(3, commands.length);
    for (let idx = 0; idx < maxPills; idx += 1) {
      const cmd = commands[idx];
      if (!cmd) {
        continue;
      }
      const label = cmd.usage || `${cmd.prefix}${cmd.name}`;
      ctx.font = this.bodyFont(800, 18);
      const pillW = Math.min(200, Math.ceil(ctx.measureText(label).width) + 26);
      if (cursorX + pillW > x + width - 12) {
        break;
      }
      const pillBg =
        cmd.team === 'team_a'
          ? HYPER_ARCADE_THEME.teamA
          : cmd.team === 'team_b'
            ? HYPER_ARCADE_THEME.teamB
            : HYPER_ARCADE_THEME.primary;

      drawArcadeBox(ctx, cursorX, y + 9, pillW, height - 18, {
        fill: pillBg,
        radius: 10,
        borderWidth: 2,
        shadowOffset: 0,
      });
      ctx.fillStyle = HYPER_ARCADE_THEME.onBright;
      ctx.textAlign = 'center';
      ctx.fillText(truncateText(ctx, label, pillW - 14), cursorX + pillW / 2, y + height / 2);
      cursorX += pillW + 10;
    }
  }

  private drawRecentFeed(
    ctx: CanvasRenderingContext2D,
    feed: readonly FeedItem[],
    x: number,
    y: number,
    width: number,
    height: number,
  ): void {
    drawArcadeBox(ctx, x, y, width, height, {
      fill: '#1B3178',
      radius: 16,
      borderWidth: 4,
      borderColor: HYPER_ARCADE_THEME.teamA,
      shadowOffset: 5,
    });

    const visible = feed.slice(-3);
    if (visible.length === 0) {
      ctx.fillStyle = HYPER_ARCADE_THEME.textMuted;
      ctx.font = this.bodyFont(600, 22);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('EN ATTENTE DE MESSAGES DU CHAT…', x + width / 2, y + height / 2);
      return;
    }

    const rowH = 52;
    for (let idx = 0; idx < visible.length; idx += 1) {
      const item = visible[idx];
      if (!item) {
        continue;
      }
      const rowY = y + 14 + idx * rowH;
      const badge = getPlatformBadge(item.platform);

      drawPlayerAvatar(ctx, item, x + 36, rowY + 24, 18);

      drawArcadeBox(ctx, x + 64, rowY + 10, 52, 28, {
        fill: badge.bg,
        radius: 8,
        borderWidth: 2,
        shadowOffset: 0,
      });
      ctx.fillStyle = badge.fg;
      ctx.font = this.bodyFont(800, 14);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge.label, x + 90, rowY + 24);

      ctx.fillStyle = HYPER_ARCADE_THEME.score;
      ctx.font = this.bodyFont(700, 20);
      ctx.textAlign = 'left';
      const userLabel = truncateText(ctx, item.username, 170);
      ctx.fillText(userLabel, x + 126, rowY + 24);

      const userW = Math.min(176, ctx.measureText(userLabel).width + 12);
      ctx.fillStyle = HYPER_ARCADE_THEME.text;
      ctx.font = this.bodyFont(500, 20);
      const textStart = x + 126 + userW;
      const remainingW = x + width - 18 - textStart;
      if (remainingW > 40) {
        ctx.fillText(truncateText(ctx, item.text, remainingW), textStart, rowY + 24);
      }
    }
  }
}
