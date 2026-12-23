import { portrait, portraitCanvas } from './portraits';
import type { TeamId } from './types';

export const HYPER_ARCADE_THEME = {
  bg: '#0A1016',
  surface: '#112430',
  surfaceElevated: '#173040',
  text: '#FFFDF5',
  textMuted: '#9DB3C4',
  primary: '#C6FF00',
  teamA: '#00EFFF',
  teamB: '#FF29B8',
  brand: '#2D5BFF',
  score: '#FFE600',
  warning: '#FF7900',
  danger: '#FF405D',
  onBright: '#0A1016',
  onBrand: '#FFFFFF',
  borderArcade: '#05090D',
  fontDisplay: "'Titan One', sans-serif",
  fontBody: "'Outfit', sans-serif",
  fontMono: "ui-monospace, 'Cascadia Code', Consolas, monospace",
} as const;

export interface AvatarPlayer {
  platform?: string | null;
  pawn_id?: string;
  waiting?: boolean;
  avatar_seed?: string | null;
  username: string;
  avatar_url?: string | null | undefined;
  team?: TeamId | null | undefined;
  player_key?: string | undefined;
}

interface CachedAvatarImage {
  img: HTMLImageElement;
  status: 'loading' | 'loaded' | 'error';
}

const imageCache = new Map<string, CachedAvatarImage>();

export function playerPortrait(player: AvatarPlayer) {
  return portrait(
    player.avatar_seed || player.player_key || player.username,
    player.platform === 'bot',
  );
}

export function getTeamRingColor(team: TeamId | null | undefined): string | null {
  if (team === 'team_a') {
    return HYPER_ARCADE_THEME.teamA;
  }
  if (team === 'team_b') {
    return HYPER_ARCADE_THEME.teamB;
  }
  return null;
}

function loadAvatarImage(url: string): CachedAvatarImage {
  const existing = imageCache.get(url);
  if (existing) {
    return existing;
  }

  const img = new Image();
  img.referrerPolicy = 'no-referrer';
  img.crossOrigin = 'anonymous';
  const entry: CachedAvatarImage = { img, status: 'loading' };
  if (imageCache.size >= 640) imageCache.delete(imageCache.keys().next().value ?? '');
  imageCache.set(url, entry);

  img.addEventListener('load', () => {
    entry.status = img.naturalWidth > 0 ? 'loaded' : 'error';
  });
  img.addEventListener('error', () => {
    entry.status = 'error';
  });
  img.src = url;
  return entry;
}

export function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function drawPlayerAvatar(
  ctx: CanvasRenderingContext2D,
  player: AvatarPlayer,
  x: number,
  y: number,
  radius: number,
): void {
  const safeRadius = Math.max(4, radius);
  const teamRing = getTeamRingColor(player.team);

  ctx.save();

  // Clip circle for avatar body
  ctx.beginPath();
  ctx.arc(x, y, safeRadius, 0, Math.PI * 2);
  ctx.clip();

  const photo =
    player.avatar_url && player.platform !== 'bot' ? loadAvatarImage(player.avatar_url) : null;
  if (photo?.status === 'loaded') {
    const { naturalWidth, naturalHeight } = photo.img;
    const edge = Math.min(naturalWidth, naturalHeight);
    ctx.drawImage(
      photo.img,
      (naturalWidth - edge) / 2,
      (naturalHeight - edge) / 2,
      edge,
      edge,
      x - safeRadius,
      y - safeRadius,
      safeRadius * 2,
      safeRadius * 2,
    );
  } else {
    const face = portraitCanvas(playerPortrait(player));
    if (face) {
      ctx.drawImage(face, x - safeRadius, y - safeRadius, safeRadius * 2, safeRadius * 2);
    }
  }

  ctx.restore();

  // Outer arcade outline + optional team ring
  ctx.save();
  const outerBorder = Math.max(2, Math.round(safeRadius * 0.12));
  if (teamRing) {
    const ringWidth = Math.max(2.5, Math.round(safeRadius * 0.15));
    ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
    ctx.lineWidth = ringWidth + outerBorder * 1.4;
    ctx.beginPath();
    ctx.arc(x, y, safeRadius + ringWidth * 0.35, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = teamRing;
    ctx.lineWidth = ringWidth;
    ctx.beginPath();
    ctx.arc(x, y, safeRadius + ringWidth * 0.35, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.strokeStyle = HYPER_ARCADE_THEME.borderArcade;
    ctx.lineWidth = outerBorder;
    ctx.beginPath();
    ctx.arc(x, y, safeRadius, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (player.platform === 'bot') {
    // Match the robot marker on the roster, outside the face clip and over the team ring.
    ctx.translate(x + safeRadius * 0.79, y + safeRadius * 0.77);
    const scale = Math.max(0.55, safeRadius / 21);
    ctx.scale(scale, scale);
    ctx.fillStyle = HYPER_ARCADE_THEME.bg;
    ctx.beginPath();
    ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = teamRing ?? HYPER_ARCADE_THEME.text;
    ctx.fillRect(-1.1, -8, 2.2, 5);
    traceRoundedRect(ctx, -7.5, -5, 15, 12, 3);
    ctx.fill();
    ctx.fillStyle = HYPER_ARCADE_THEME.bg;
    ctx.fillRect(-5, -2, 3, 3);
    ctx.fillRect(2, -2, 3, 3);
    ctx.fillRect(-3, 3, 6, 1.8);
  }
  ctx.restore();
}
