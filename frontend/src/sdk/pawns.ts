import { drawPlayerAvatar, HYPER_ARCADE_THEME as T, type AvatarPlayer } from './canvas';

const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
type Context = CanvasRenderingContext2D;

function phase(player: AvatarPlayer) {
  const name = player.pawn_id || player.player_key || player.username;
  let seed = 0;
  for (let i = 0; i < name.length; i++) seed = (seed * 31 + name.charCodeAt(i)) >>> 0;
  return (seed % 997) / 997;
}

/** Radius is the photo radius. Leave room for the ring, feet and jump arc. */
export function drawPawn(
  c: Context,
  player: AvatarPlayer,
  x: number,
  y: number,
  radius: number,
  time: number,
  mine = false,
) {
  const r = Math.max(8, radius);
  const seed = phase(player);
  const moving = !motion.matches;
  const t = time * (1.7 + seed * 0.65) + seed * 12;
  const pulse = moving ? Math.max(0, Math.sin(t * 1.5)) : 0;
  const jump = pulse ** 4;
  const drift = moving ? Math.sin(t) : 0;
  const high = r * (0.19 * jump + 0.065 * drift);
  const tilt = moving ? 0.1 * Math.sin(t * 1.25) + 0.09 * jump * drift : 0;
  const stretch = 0.055 * jump;
  c.save();
  c.translate(x, y);
  c.fillStyle = '#03071180';
  c.beginPath();
  c.ellipse(0, 1.22 * r, r * (0.92 - 0.22 * jump), r * 0.15, 0, 0, Math.PI * 2);
  c.fill();
  c.translate(0.04 * r * drift, -high);
  c.rotate(tilt);
  c.scale(1 - stretch, 1 + stretch);
  if (mine) {
    c.fillStyle = T.score;
    c.beginPath();
    c.arc(0, 0, r * 1.29 + 2, 0, Math.PI * 2);
    c.fill();
  }
  if (r >= 21) {
    for (const sign of [-1, 1]) {
      c.beginPath();
      c.ellipse(
        sign * r * 0.53,
        r * (1.02 + sign * drift * 0.09),
        r * 0.34,
        r * 0.2,
        sign * -0.18,
        0,
        Math.PI * 2,
      );
      c.fillStyle = mine ? T.score : T.text;
      c.fill();
      c.lineWidth = Math.max(2, r * 0.07);
      c.strokeStyle = T.borderArcade;
      c.stroke();
    }
  }
  if (player.waiting && !mine) c.globalAlpha *= 0.65;
  drawPlayerAvatar(c, player, 0, 0, r);
  c.restore();
}

// Keep the local pawn visible even if the server only sends a sample of the crowd.
export function pawnRow(
  c: Context,
  players: AvatarPlayer[],
  x: number,
  y: number,
  width: number,
  maxRadius: number,
  time: number,
  local?: AvatarPlayer,
  limit = 6,
) {
  // Keep the newest voter on screen. Cycle through larger crowds in groups.
  const others = local ? players.filter((p) => p.pawn_id !== local.pawn_id) : players;
  const slots = limit - Number(!!local);
  const row = others.slice(0, slots);
  if (others.length > slots && !motion.matches) {
    const start = (Math.floor(time / 2.5) * (slots - 1)) % (others.length - 1);
    const page = others.slice(start + 1, start + slots);
    row.splice(1, slots - 1, ...page, ...others.slice(1, slots - page.length));
  }
  // Draw the newest pawn and the highlighted local pawn on top of overlaps.
  // Paint right to left to keep the lower-right robot badges in front.
  row.reverse();
  if (local) row.push(local);
  const gaps = row.length - 1;
  const radius = Math.min(maxRadius, width / (2.8 + 1.4 * gaps));
  const pitch = Math.min(radius * 2.35, (width - 2.8 * radius) / Math.max(1, gaps));
  row.forEach((p, i) => drawPawn(c, p, x + (gaps / 2 - i) * pitch, y, radius, time, p === local));
}
