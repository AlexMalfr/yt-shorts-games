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
  pawn_id?: string;
  waiting?: boolean;
  avatar_seed?: string | null;
  username: string;
  avatar_url?: string | null | undefined;
  team?: TeamId | null | undefined;
  player_key?: string | undefined;
}

interface AvatarPaletteEntry {
  bg: string;
  fg: string;
}

const AVATAR_PALETTE: readonly AvatarPaletteEntry[] = [
  { bg: '#2D5BFF', fg: '#FFFFFF' },
  { bg: '#00EFFF', fg: '#0A1016' },
  { bg: '#FF29B8', fg: '#0A1016' },
  { bg: '#C6FF00', fg: '#0A1016' },
  { bg: '#FFE600', fg: '#0A1016' },
  { bg: '#FF7900', fg: '#0A1016' },
  { bg: '#FF405D', fg: '#0A1016' },
];

interface CachedAvatarImage {
  img: HTMLImageElement;
  status: 'loading' | 'loaded' | 'error';
}

const imageCache = new Map<string, CachedAvatarImage>();

function hashString(input: string): number {
  let hash = 2166136261;
  for (let idx = 0; idx < input.length; idx += 1) {
    hash ^= input.charCodeAt(idx);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getAvatarColor(seed: string): AvatarPaletteEntry {
  const normalized = seed.trim().toLowerCase() || 'player';
  const index = hashString(normalized) % AVATAR_PALETTE.length;
  return AVATAR_PALETTE[index] ?? { bg: '#2D5BFF', fg: '#FFFFFF' };
}

export function getAvatarInitials(username: string): string {
  const cleaned = username.trim().replace(/^@+/, '');
  if (!cleaned) {
    return '?';
  }
  const parts = cleaned.split(/[\s_-]+/).filter((part) => part.length > 0);
  if (parts.length >= 2) {
    const first = parts[0]?.[0] ?? '';
    const second = parts[1]?.[0] ?? '';
    return `${first}${second}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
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
  const seed = player.avatar_seed || player.player_key || player.username;
  const palette = getAvatarColor(seed);
  const initials = getAvatarInitials(player.username);
  const teamRing = getTeamRingColor(player.team);

  ctx.save();

  // Clip circle for avatar body
  ctx.beginPath();
  ctx.arc(x, y, safeRadius, 0, Math.PI * 2);
  ctx.clip();

  const cached = player.avatar_url ? loadAvatarImage(player.avatar_url) : null;
  if (cached && cached.status === 'loaded' && cached.img.complete && cached.img.naturalWidth > 0) {
    const { naturalWidth, naturalHeight } = cached.img;
    const edge = Math.min(naturalWidth, naturalHeight);
    ctx.drawImage(
      cached.img,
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
    ctx.fillStyle = palette.bg;
    ctx.fillRect(x - safeRadius, y - safeRadius, safeRadius * 2, safeRadius * 2);

    // Subtle cartoon highlight arc at top
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.arc(x, y - safeRadius * 0.45, safeRadius * 0.88, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = palette.fg;
    ctx.font = `800 ${Math.max(10, Math.round(safeRadius * 0.82))}px ${HYPER_ARCADE_THEME.fontBody}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials, x, y + safeRadius * 0.04);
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
  ctx.restore();
}
