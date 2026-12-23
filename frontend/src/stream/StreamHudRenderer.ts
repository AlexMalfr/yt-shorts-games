import { HYPER_ARCADE_THEME, traceRoundedRect } from '../sdk/canvas';
import { drawLineup, raceRecap } from '../games/lineup';
import QRCode from 'qrcode';
import { drawPawn } from '../sdk/pawns';
import { getGameClient } from '../sdk/registry';
import {
  STAGE_SIZE,
  type GameCanvasRenderer,
  type GameRenderFrame,
  type StateUpdatePayload,
  type TeamId,
  type TeamSnapshot,
} from '../sdk/types';

export const STREAM_WIDTH = 1080;
export const STREAM_HEIGHT = 1920;

const TOP_SAFE_ZONE = 80;
const TOP_HUD_HEIGHT = 280; // 80..360
const STAGE_TOP = TOP_SAFE_ZONE + TOP_HUD_HEIGHT; // 360
const BOTTOM_HUD_TOP = STAGE_TOP + STAGE_SIZE; // 1440
// Only the invitation and credits extend into the platform overlay.
const ROSTER_HEIGHT = 104;
const CREDITS_Y = STREAM_HEIGHT - 30;
// Mirror the space reserved for platform actions so both HUDs share the board's axis.
const HUD_CENTER = STREAM_WIDTH / 2;
const HUD_MARGIN = 120;
const HUD_WIDTH = STREAM_WIDTH - 2 * HUD_MARGIN;

const PLAY_HINTS: Record<string, string> = {
  garden: 'Touche ta ligne sur',
  quiz: 'Réponds en un clic sur',
  maze: 'Joue au clavier sur',
  maze_shared: 'Vote avec les flèches sur',
};
const PROMPT_SECONDS = 5;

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
  platform: string | null;
  avatar_url: string | null;
  avatar_seed: string | null;
  playerKey: string;
  pawnId: string | null;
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

function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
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
      vRot: (idx % 2 === 0 ? 1 : -1) * (2.2 + (idx % 3)),
      color: CONFETTI_COLORS[idx % CONFETTI_COLORS.length] ?? HYPER_ARCADE_THEME.score,
    });
  }
  return pieces;
}

// Sample one exact scanline first. Scaling directly out of the main canvas can
// interpolate the backdrop into the sample, creating a dark join above the game.
function createEdgeBlend() {
  const edge = document.createElement('canvas');
  edge.width = STREAM_WIDTH;
  edge.height = 1;
  const source = edge.getContext('2d');
  const strip = document.createElement('canvas');
  strip.width = STREAM_WIDTH;
  strip.height = 64;
  const layer = strip.getContext('2d');
  if (!source || !layer) return null;
  const fade = layer.createLinearGradient(0, 0, 0, strip.height);
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    fade.addColorStop(t, `rgba(255,255,255,${1 - t * t * (3 - 2 * t)})`);
  }
  return (ctx: CanvasRenderingContext2D, row: number, start: number, height: number) => {
    source.globalCompositeOperation = 'copy';
    source.drawImage(ctx.canvas, 0, row, STREAM_WIDTH, 1, 0, 0, STREAM_WIDTH, 1);
    layer.globalCompositeOperation = 'copy';
    layer.imageSmoothingEnabled = false;
    layer.drawImage(edge, 0, 0, strip.width, strip.height);
    layer.globalCompositeOperation = 'destination-in';
    layer.fillStyle = fade;
    layer.fillRect(0, 0, strip.width, strip.height);
    ctx.save();
    ctx.translate(0, start);
    ctx.scale(1, Math.sign(height));
    ctx.drawImage(strip, 0, 0, STREAM_WIDTH, Math.abs(height));
    ctx.restore();
  };
}

const DOMAIN = 'bimz.top';
const PROMPT_CENTER = HUD_CENTER + 126;

// Only adjacent colours mix. Even their per-channel minima stay above 7:1
// against the opaque navy quiet zone, independently of the animated backdrop.
const QR_INK = ['#ff89ce', '#ff995c', '#ffe600', '#c6ff00', '#00efff', '#7bbfff', '#c69bff'];
const QR_BG = '#070c21';
const RAINBOW_SPEED = 52;

function createSiteQr() {
  const { modules } = QRCode.create(`https://${DOMAIN}`, { errorCorrectionLevel: 'Q' });
  const unit = 8;
  const margin = 4 * unit;
  const side = modules.size * unit + 2 * margin;
  const shape = new Path2D();
  const on = (r: number, c: number) =>
    r >= 0 && c >= 0 && r < modules.size && c < modules.size && modules.get(r, c);
  const last = modules.size - 7;
  for (const [row, col] of [
    [0, 0],
    [0, last],
    [last, 0],
  ] as const) {
    // Concentric finder rings keep the 1:1:3:1:1 cross-section.
    for (let inset = 0; inset <= 2; inset++) {
      const width = (7 - 2 * inset) * unit;
      shape.roundRect(
        margin + (col + inset) * unit,
        margin + (row + inset) * unit,
        width,
        width,
        (1.8 - inset * 0.55) * unit,
      );
    }
  }
  for (let r = 0; r < modules.size; r++) {
    for (let c = 0; c < modules.size; c++) {
      if (!on(r, c) || (r < 7 && (c < 7 || c >= last)) || (r >= last && c < 7)) continue;
      const up = on(r - 1, c),
        down = on(r + 1, c),
        left = on(r, c - 1),
        right = on(r, c + 1);
      const radius = unit * 0.36;
      // Only soften exposed corners so connected cells never acquire gaps.
      shape.roundRect(margin + c * unit, margin + r * unit, unit, unit, [
        up || left ? 0 : radius,
        up || right ? 0 : radius,
        down || right ? 0 : radius,
        down || left ? 0 : radius,
      ]);
    }
  }
  return (ctx: CanvasRenderingContext2D, centerY: number, nowSec: number) => {
    ctx.save();
    ctx.translate(HUD_MARGIN, Math.round(centerY - side / 2));
    ctx.fillStyle = QR_BG;
    ctx.beginPath();
    ctx.roundRect(0, 0, side, side, 5 * unit);
    ctx.fill();

    // Move the ink, never the grid. Two colour intervals span the diagonal.
    const phase = (nowSec * RAINBOW_SPEED * QR_INK.length) / 360;
    const index = Math.floor(phase);
    const start = (-(phase - index) * side) / 2;
    const end = start + side * 1.5;
    const gradient = ctx.createLinearGradient(start, start, end, end);
    for (let i = 0; i < 4; i++) {
      gradient.addColorStop(i / 3, QR_INK[(index + i) % QR_INK.length] ?? '#00efff');
    }
    ctx.fillStyle = gradient;
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- Canvas path.
    ctx.fill(shape, 'evenodd');
    ctx.restore();
  };
}

export class StreamHudRenderer {
  private readonly blendEdge = createEdgeBlend();
  private readonly drawSiteQr = createSiteQr();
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

    const nextGame = nextState.phase === 'PLAYING' ? nextState.game : null;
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

    // Central GameStage (y = 360..1440, 1080x1080 clipped)
    ctx.save();
    ctx.translate(0, STAGE_TOP);
    ctx.beginPath();
    ctx.rect(0, 0, STAGE_SIZE, STAGE_SIZE);
    ctx.clip();
    this.drawGameStage(ctx, nowSec, dt);
    this.drawToasts(ctx);
    ctx.restore();

    // Extend the current board behind both HUDs, leaving their text crisp.
    this.blendEdge?.(ctx, STAGE_TOP, STAGE_TOP, -270);
    this.blendEdge?.(ctx, BOTTOM_HUD_TOP - 1, BOTTOM_HUD_TOP, 240);
    this.drawTopHud(ctx);
    this.drawBottomHud(ctx, nowSec);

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
    const accentA =
      phase === 'TIEBREAKER'
        ? HYPER_ARCADE_THEME.warning
        : phase === 'RESULTS'
          ? HYPER_ARCADE_THEME.score
          : phase === 'INTERMISSION'
            ? HYPER_ARCADE_THEME.brand
            : HYPER_ARCADE_THEME.teamA;
    const accentB =
      phase === 'TIEBREAKER'
        ? HYPER_ARCADE_THEME.teamB
        : phase === 'RESULTS'
          ? HYPER_ARCADE_THEME.primary
          : HYPER_ARCADE_THEME.teamB;

    // 1. Clean rich gradient base
    const baseGrad = ctx.createLinearGradient(0, 0, STREAM_WIDTH, STREAM_HEIGHT);
    baseGrad.addColorStop(0, '#16296B');
    baseGrad.addColorStop(0.5, '#2A1863');
    baseGrad.addColorStop(1, '#102B5C');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, STREAM_WIDTH, STREAM_HEIGHT);

    // 2. Massive 100%-opaque pop-arcade geometric shapes (~5x larger)
    const bigShapes = [
      {
        cx: 120,
        cy: 110,
        ampX: 220,
        ampY: 80,
        fx: 0.24,
        fy: 0.19,
        rotSpeed: 0.12,
        size: 1150,
        color: accentA,
        kind: 'circle' as const,
      },
      {
        cx: 960,
        cy: 140,
        ampX: 200,
        ampY: 90,
        fx: 0.2,
        fy: 0.27,
        rotSpeed: -0.15,
        size: 1280,
        color: accentB,
        kind: 'roundedSquare' as const,
      },
      {
        cx: 540,
        cy: 260,
        ampX: 280,
        ampY: 70,
        fx: 0.17,
        fy: 0.22,
        rotSpeed: 0.14,
        size: 980,
        color: HYPER_ARCADE_THEME.score,
        kind: 'triangle' as const,
      },
      {
        cx: 180,
        cy: 1680,
        ampX: 240,
        ampY: 90,
        fx: 0.21,
        fy: 0.16,
        rotSpeed: -0.13,
        size: 1400,
        color: HYPER_ARCADE_THEME.primary,
        kind: 'pill' as const,
      },
      {
        cx: 900,
        cy: 1740,
        ampX: 220,
        ampY: 100,
        fx: 0.23,
        fy: 0.2,
        rotSpeed: 0.11,
        size: 1450,
        color: accentB,
        kind: 'circle' as const,
      },
      {
        cx: 520,
        cy: 1860,
        ampX: 300,
        ampY: 75,
        fx: 0.18,
        fy: 0.25,
        rotSpeed: -0.16,
        size: 1100,
        color: accentA,
        kind: 'roundedSquare' as const,
      },
      {
        cx: 980,
        cy: 1490,
        ampX: 180,
        ampY: 85,
        fx: 0.28,
        fy: 0.18,
        rotSpeed: 0.18,
        size: 920,
        color: HYPER_ARCADE_THEME.warning,
        kind: 'triangle' as const,
      },
    ];

    for (let i = 0; i < bigShapes.length; i += 1) {
      const sh = bigShapes[i];
      if (!sh) {
        continue;
      }
      const x = sh.cx + Math.sin(nowSec * sh.fx + i * 1.4) * sh.ampX;
      const y = sh.cy + Math.cos(nowSec * sh.fy + i * 0.9) * sh.ampY;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(nowSec * sh.rotSpeed + i);
      ctx.globalAlpha = 1;
      ctx.fillStyle = sh.color;

      const half = sh.size / 2;
      if (sh.kind === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, half, 0, Math.PI * 2);
        ctx.fill();
      } else if (sh.kind === 'roundedSquare') {
        traceRoundedRect(ctx, -half, -half, sh.size, sh.size, sh.size * 0.26);
        ctx.fill();
      } else if (sh.kind === 'pill') {
        const h = sh.size * 0.56;
        traceRoundedRect(ctx, -half, -h / 2, sh.size, h, h / 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -half);
        ctx.lineTo(half * 0.92, half * 0.78);
        ctx.lineTo(-half * 0.92, half * 0.78);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Shade the moving shapes only behind HUD text. Keep both outer edges vivid.
    const topShade = ctx.createLinearGradient(0, 0, 0, STAGE_TOP);
    topShade.addColorStop(0, '#080E2008');
    topShade.addColorStop(0.12, '#080E2040');
    topShade.addColorStop(0.26, '#080E209E');
    topShade.addColorStop(0.41, '#080E20C6');
    topShade.addColorStop(0.65, '#080E20DA');
    topShade.addColorStop(1, '#080E20E0');
    ctx.fillStyle = topShade;
    ctx.fillRect(0, 0, STREAM_WIDTH, STAGE_TOP);

    const bottomShade = ctx.createLinearGradient(0, BOTTOM_HUD_TOP, 0, STREAM_HEIGHT);
    bottomShade.addColorStop(0, '#080E20EB');
    bottomShade.addColorStop(0.25, '#080E20DB');
    bottomShade.addColorStop(0.45, '#080E20BF');
    bottomShade.addColorStop(0.6, '#080E208F');
    bottomShade.addColorStop(0.8, '#080E203F');
    bottomShade.addColorStop(0.93, '#080E200B');
    bottomShade.addColorStop(1, '#080E2000');
    ctx.fillStyle = bottomShade;
    ctx.fillRect(0, BOTTOM_HUD_TOP, STREAM_WIDTH, STREAM_HEIGHT - BOTTOM_HUD_TOP);
  }

  private drawTopHud(ctx: CanvasRenderingContext2D): void {
    const st = this.state;
    const t = HYPER_ARCADE_THEME;
    const title = st?.game?.name ?? (st?.phase === 'RESULTS' ? 'Fin de manche' : 'BIMZ');
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = t.text;
    ctx.font = this.displayFont(48);
    const prefix = st?.phase === 'PLAYING' && st.tiebreaker ? 'REVANCHE   ' : '';
    ctx.fillText(prefix + title.toUpperCase(), HUD_CENTER, 125, HUD_WIDTH - 360);

    const elapsed = st?.phase === 'PLAYING' ? readNumber(st.game?.state, 'elapsed') : null;
    const time = elapsed ?? st?.time_left ?? 0;
    ctx.textAlign = 'left';
    ctx.font = this.displayFont(46);
    ctx.fillStyle = elapsed === null && time > 0 && time <= 10 ? t.warning : t.score;
    ctx.fillText(formatCountdown(time), HUD_MARGIN, 125, 154);
    const count = String(st?.active_players_count ?? 0);
    ctx.font = this.displayFont(40);
    ctx.save();
    ctx.translate(STREAM_WIDTH - HUD_MARGIN - Math.min(ctx.measureText(count).width, 88) - 40, 124);
    ctx.scale(1.7, 1.7);
    drawPeopleIcon(ctx, 0, 0, t.primary);
    ctx.restore();
    ctx.textAlign = 'right';
    ctx.fillStyle = t.text;
    ctx.fillText(count, STREAM_WIDTH - HUD_MARGIN, 125, 88);

    if (st?.phase === 'TIEBREAKER') {
      ctx.textAlign = 'center';
      ctx.fillStyle = t.score;
      ctx.font = this.displayFont(68);
      ctx.fillText('REVANCHE', HUD_CENTER, 248);
    } else if (st && st.phase !== 'RESULTS') {
      this.drawChatKeys(ctx, st);
      if (st.phase === 'INTERMISSION') {
        const hype = Math.max(0, Math.min(100, readNumber(st.intermission, 'hype') ?? 0));
        ctx.fillStyle = '#FFFFFF25';
        ctx.fillRect(HUD_MARGIN, 330, HUD_WIDTH, 10);
        const grad = ctx.createLinearGradient(HUD_MARGIN, 0, STREAM_WIDTH - HUD_MARGIN, 0);
        grad.addColorStop(0, t.teamB);
        grad.addColorStop(0.55, t.warning);
        grad.addColorStop(1, t.score);
        ctx.fillStyle = grad;
        ctx.fillRect(HUD_MARGIN, 330, (HUD_WIDTH * hype) / 100, 10);
      }
    } else {
      ctx.textAlign = 'center';
      ctx.fillStyle = t.primary;
      ctx.font = this.displayFont(48);
      ctx.fillText(st ? 'PROCHAINE MANCHE' : 'CONNEXION…', HUD_CENTER, 255);
    }
    ctx.restore();
  }

  // Keep the entire prompt above the square and left of the platform action rail.
  private drawChatKeys(ctx: CanvasRenderingContext2D, st: StateUpdatePayload) {
    const t = HYPER_ARCADE_THEME;
    const game = st.phase === 'PLAYING' ? st.game : null;
    const keys = game && getGameClient(game.id)?.chatKeys;
    const closed = game?.state['revealed'] === true;
    const y = 266;
    ctx.fillStyle = closed ? t.score : t.text;
    ctx.textAlign = 'center';
    ctx.font = this.bodyFont(800, 36);
    ctx.fillText(closed ? 'VOTE TERMINÉ' : 'ÉCRIS DANS LE CHAT', HUD_CENTER, 190, HUD_WIDTH);
    if (!keys?.length) {
      const command =
        st.phase === 'INTERMISSION'
          ? 'READY'
          : (game?.commands.map((cmd) => cmd.usage || cmd.name).join('   ') ?? '');
      ctx.font = this.displayFont(85);
      ctx.fillStyle = t.primary;
      ctx.fillText(command, HUD_CENTER, y, HUD_WIDTH);
      return;
    }
    const step = HUD_WIDTH / keys.length;
    keys.forEach(({ key, color, arrow }, i) => {
      const x = HUD_MARGIN + (i + 0.5) * step;
      ctx.font = this.displayFont(arrow ? 68 : 86);
      ctx.fillStyle = closed ? t.textMuted : (color ?? t.primary);
      ctx.fillText(key, x - (arrow ? 32 : 0), y, step / 2);
      if (arrow) {
        // Use the same silhouette in all four directions, independent of font fallback.
        ctx.save();
        ctx.translate(x + 25, y);
        ctx.rotate(Math.atan2(arrow.dy, arrow.dx));
        ctx.fillStyle = t.text;
        ctx.beginPath();
        ctx.moveTo(-22, -8);
        ctx.lineTo(0, -8);
        ctx.lineTo(0, -22);
        ctx.lineTo(24, 0);
        ctx.lineTo(0, 22);
        ctx.lineTo(0, 8);
        ctx.lineTo(-22, 8);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    });
  }

  private drawRoster(
    ctx: CanvasRenderingContext2D,
    team: TeamSnapshot,
    left: number,
    color: string,
    time: number,
  ) {
    const w = HUD_WIDTH / 2 - 16;
    const y = BOTTOM_HUD_TOP + 44;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    const members = team.members_preview.slice(0, 4);
    if (!members.length || team.rule) {
      ctx.font = this.bodyFont(800, 29);
      ctx.fillText(`${team.name.toUpperCase()}   ${team.count}`, left + w / 2, y, w - 24);
      if (team.rule) {
        ctx.fillStyle = HYPER_ARCADE_THEME.text;
        ctx.font = this.bodyFont(700, 24);
        ctx.fillText(`Pseudos ${team.rule}`, left + w / 2, y + 40, w - 24);
      }
      return;
    }
    const extra = team.count - members.length;
    const step = w / (members.length + (extra > 0 ? 1 : 0));
    if (extra > 0) {
      ctx.font = this.bodyFont(800, 34);
      ctx.fillText(`+${extra}`, left + w - step / 2, y, step - 8);
    }
    members.forEach((member, index) => {
      const x = left + (index + 0.5) * step;
      drawPawn(ctx, member, x, y, 29, time);
      ctx.fillStyle = HYPER_ARCADE_THEME.text;
      ctx.font = this.bodyFont(700, 22);
      ctx.fillText(truncateText(ctx, member.username, step - 10), x, y + 54);
    });
  }

  private drawGameStage(ctx: CanvasRenderingContext2D, nowSec: number, dt: number): void {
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
        this.drawIntermissionStage(ctx, st, nowSec);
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
    ctx.fillText('BIMZ', STAGE_SIZE / 2, STAGE_SIZE / 2 - 40 + bob);

    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    ctx.font = this.bodyFont(700, 30);
    ctx.fillText('CONNEXION AU SERVEUR DE JEU…', STAGE_SIZE / 2, STAGE_SIZE / 2 + 44);
  }

  private drawIntermissionStage(
    ctx: CanvasRenderingContext2D,
    st: StateUpdatePayload,
    nowSec: number,
  ): void {
    if (st.teams) {
      drawLineup(ctx, st, nowSec, true);
      return;
    }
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
    const next = st.intermission?.['next_game'] as { name?: string; usage?: string } | undefined;
    ctx.fillText(next?.name ?? 'PROCHAINE MANCHE', STAGE_SIZE / 2, 282, 890);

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
    ctx.fillText(
      `${readyCount} JOUEUR${readyCount > 1 ? 'S' : ''} PRÊT${readyCount > 1 ? 'S' : ''}`,
      STAGE_SIZE / 2,
      586,
    );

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
    ctx.fillText('REJOINS LA PARTIE', 0, 2);
    ctx.restore();

    // Recent ready players strip from recent_feed
    const recent = st.recent_feed.filter((item) => item.is_join).slice(-6);
    if (recent.length > 0) {
      const spacing = 136;
      const startX = STAGE_SIZE / 2 - ((recent.length - 1) * spacing) / 2;
      for (let idx = 0; idx < recent.length; idx += 1) {
        const item = recent[idx];
        if (!item) {
          continue;
        }
        const cx = startX + idx * spacing;
        drawPawn(ctx, item, cx, 904, 34, nowSec);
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
      const sub = [hadTiebreaker ? 'APRÈS REVANCHE' : null, unranked ? 'PARTIE NON CLASSÉE' : null]
        .filter((part): part is string => part !== null)
        .join('   ');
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

      ctx.fillStyle = HYPER_ARCADE_THEME.text;
      ctx.font = this.bodyFont(800, 28);
      ctx.fillText(isTeamA || isTeamB ? 'VICTOIRE DE L’ÉQUIPE' : 'MATCH NUL', STAGE_SIZE / 2, 314);
      ctx.fillStyle = bannerColor;
      ctx.font = this.displayFont(82);
      ctx.fillText(teamTitle, STAGE_SIZE / 2, 396, 930);
      const recap = raceRecap(st.results);
      if (recap) {
        ctx.fillStyle = HYPER_ARCADE_THEME.text;
        ctx.font = this.bodyFont(800, 38);
        ctx.fillText(recap, STAGE_SIZE / 2, 477, 980);
      }
    }

    // Extract sorted solo/top awards for podium
    const rows = this.extractSortedAwards(awardsMap);
    const finishOrder = readRecord(results, 'summary')?.['podium'];
    const podium =
      results?.['game_id'] === 'maze' && Array.isArray(finishOrder)
        ? finishOrder.slice(0, 3).map((id) => rows.find((row) => row.pawnId === id))
        : rows.slice(0, 3);
    const podiumYBase = mode === 'team' ? 560 : 270;

    if (podium.length > 0) {
      // Visual podium order: 2nd (left), 1st (center), 3rd (right)
      const colW = 264;
      const gap = 0;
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
        drawPawn(ctx, slot.row, slot.x + colW / 2, topY - 47, 32, performance.now() / 1000);
        ctx.fillStyle = slot.rank === '#1' ? HYPER_ARCADE_THEME.score : HYPER_ARCADE_THEME.surface;
        ctx.fillRect(slot.x, topY, colW, slot.h);
        const fg = slot.rank === '#1' ? HYPER_ARCADE_THEME.onBright : HYPER_ARCADE_THEME.text;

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
      const team: TeamId | null = rawTeam === 'team_a' || rawTeam === 'team_b' ? rawTeam : null;
      rows.push({
        playerKey,
        pawnId: readString(entry, 'pawn_id'),
        platform: readString(entry, 'platform'),
        username,
        avatar_url: readString(entry, 'avatar_url') ?? null,
        avatar_seed: readString(entry, 'avatar_seed') ?? null,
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
    if (!latest || toasts.some((toast) => toast['kind'] === 'announcement')) return;
    const message = readString(latest, 'message');
    if (!message) return;
    const rawTeam = readString(latest, 'team');
    const bg =
      rawTeam === 'team_a'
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

  private drawPlayPrompt(ctx: CanvasRenderingContext2D, nowSec: number, centerY: number) {
    const game = this.state?.game;
    const hint = game && this.state?.phase === 'PLAYING' ? PLAY_HINTS[game.id] : undefined;
    const messages = [
      'Joue sans décalage sur',
      'Consulte le classement sur',
      hint ?? 'Joue sans inscription sur',
      'Retrouve tes stats sur',
    ];
    const step = Math.floor(nowSec / PROMPT_SECONDS);
    const age = nowSec % PROMPT_SECONDS;
    const visibility = Math.min(1, age / 0.24, (PROMPT_SECONDS - age) / 0.24);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = this.bodyFont(800, 42);
    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    ctx.globalAlpha *= visibility;
    const y = centerY - 55 + (age < 1 ? 1 : -1) * (1 - visibility) * 9;
    ctx.fillText(messages[step % messages.length] ?? '', PROMPT_CENTER, y, HUD_WIDTH - 285);
    ctx.restore();
  }

  private tiltFrom = 0;
  private tiltTo = 0;
  private tiltSince = -2;

  private drawDomain(ctx: CanvasRenderingContext2D, nowSec: number, centerY: number) {
    // Smoothly interpolate random targets instead of jittering on every frame.
    if (nowSec - this.tiltSince >= 1.8) {
      this.tiltFrom = this.tiltTo;
      this.tiltTo = (Math.random() - 0.5) * 0.09;
      this.tiltSince = nowSec;
    }
    const progress = (nowSec - this.tiltSince) / 1.8;
    const ease = progress * progress * (3 - 2 * progress);
    const scale = 1 + 0.045 * Math.sin(nowSec * 3);
    ctx.save();
    ctx.translate(PROMPT_CENTER, centerY + 27);
    ctx.rotate(this.tiltFrom + (this.tiltTo - this.tiltFrom) * ease);
    ctx.scale(scale, scale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = this.displayFont(78);
    const domain = DOMAIN;
    const half = ctx.measureText(domain).width / 2;
    const rainbow = ctx.createLinearGradient(-half, 0, half, 0);
    for (let i = 0; i <= 8; i++) {
      rainbow.addColorStop(i / 8, `hsl(${(nowSec * RAINBOW_SPEED + i * 32) % 360} 100% 68%)`);
    }
    ctx.lineJoin = 'round';
    ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
    ctx.lineWidth = 15;
    ctx.strokeText(domain, 0, 5);
    ctx.fillStyle = rainbow;
    ctx.fillText(domain, 0, 0);
    ctx.restore();
  }

  private announcementLayout?: {
    message: string;
    height: number;
    ready: boolean;
    size: number;
    lines: string[];
  };

  private wrapAnnouncement(
    ctx: CanvasRenderingContext2D,
    message: string,
    width: number,
    height: number,
  ) {
    let lines: string[] = [];
    let size = 42;
    for (; size >= 22; size -= 2) {
      ctx.font = this.bodyFont(800, size);
      lines = [];
      for (const paragraph of message.split('\n')) {
        let line = '';
        for (const word of paragraph.split(/\s+/)) {
          if (line && ctx.measureText(`${line} ${word}`).width > width) {
            lines.push(line);
            line = '';
          }
          if (line) line += ' ';
          if (ctx.measureText(word).width <= width) {
            line += word;
            continue;
          }
          for (const char of word) {
            if (ctx.measureText(line + char).width > width) {
              lines.push(line);
              line = '';
            }
            line += char;
          }
        }
        lines.push(line);
      }
      if (lines.length * size * 1.16 <= height || size === 22) break;
    }
    return { message, height, ready: this.fontsReady, size, lines };
  }

  // Use the footer so the announcement never obscures the game or its commands.
  private drawAnnouncement(ctx: CanvasRenderingContext2D, message: string, bottom: number) {
    const top = BOTTOM_HUD_TOP + 10;
    const width = HUD_WIDTH - 18;
    const height = bottom - top - 92;
    ctx.save();
    ctx.fillStyle = '#080e20f2';
    ctx.fillRect(0, top, STREAM_WIDTH, bottom - top);
    ctx.textAlign = 'center';
    if (
      !this.announcementLayout ||
      this.announcementLayout.message !== message ||
      this.announcementLayout.height !== height ||
      this.announcementLayout.ready !== this.fontsReady
    ) {
      this.announcementLayout = this.wrapAnnouncement(ctx, message, width, height);
    }
    const { size, lines } = this.announcementLayout;
    const dy = Math.min(height / lines.length, size * 1.18);
    const headingY = top + 36 + (height - dy * lines.length) * 0.32;
    ctx.font = this.displayFont(39);
    ctx.fillStyle = HYPER_ARCADE_THEME.score;
    ctx.fillText('MESSAGE DES ORGANISATEURS DU JEU', HUD_CENTER, headingY, width);
    ctx.font = this.bodyFont(800, size);
    ctx.fillStyle = HYPER_ARCADE_THEME.text;
    lines.forEach((line, i) =>
      ctx.fillText(line, HUD_CENTER, headingY + 45 + (i + 0.5) * dy, width),
    );
    ctx.restore();
  }

  private drawBottomHud(ctx: CanvasRenderingContext2D, nowSec: number): void {
    const st = this.state;
    const t = HYPER_ARCADE_THEME;
    ctx.save();
    ctx.textBaseline = 'middle';
    const credits = st?.game && getGameClient(st.game.id)?.credits;
    const bottom = credits ? CREDITS_Y - 15 : STREAM_HEIGHT;
    const announcement = st?.toasts?.find((toast) => toast['kind'] === 'announcement');
    const message = readString(announcement, 'message');
    ctx.textAlign = 'center';
    if (message) {
      this.drawAnnouncement(ctx, message, bottom);
    } else {
      const teams = st?.phase === 'INTERMISSION' ? null : st?.teams;
      if (teams) {
        this.drawRoster(ctx, teams.team_a, HUD_MARGIN, t.teamA, nowSec);
        this.drawRoster(ctx, teams.team_b, HUD_CENTER + 16, t.teamB, nowSec);
      }
      const top = BOTTOM_HUD_TOP + (teams ? ROSTER_HEIGHT : 0);
      const centerY = (top + bottom) / 2;
      this.drawSiteQr(ctx, centerY, nowSec);
      this.drawPlayPrompt(ctx, nowSec, centerY);
      this.drawDomain(ctx, nowSec, centerY);
    }
    if (credits) {
      const label = [credits.source, credits.author, credits.license].join('     ');
      ctx.font = this.bodyFont(600, 25);
      ctx.fillStyle = '#fff';
      ctx.shadowColor = '#080E20BB';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 2;
      ctx.fillText(label, HUD_CENTER, CREDITS_Y, HUD_WIDTH);
    }
    ctx.restore();
  }
}
