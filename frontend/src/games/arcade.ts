import { pawnRow } from '../sdk/pawns';
import { HYPER_ARCADE_THEME as T, type AvatarPlayer } from '../sdk/canvas';
import type { TeamId } from '../sdk/types';

export type Ctx = CanvasRenderingContext2D;
export interface Vote {
  turn: number;
  total: number;
  revealed: boolean;
  remaining: number;
  voting: number;
  avatars: Record<TeamId, AvatarPlayer[]>;
  count: number;
  tokens: AvatarPlayer[][];
}
export interface Personal {
  pawn?: AvatarPlayer;
  choice: number | null;
  score: number;
}
export const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
export const ink = T.borderArcade;
export const colors = [T.teamA, T.teamB] as const;

export function box(
  c: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  edge: string = ink,
  line = 5,
  shadow = 7,
) {
  function shape(offset: number, color: string) {
    c.beginPath();
    c.roundRect(x, y + offset, w, h, r);
    c.fillStyle = color;
    c.fill();
  }
  if (shadow) shape(shadow, ink);
  shape(0, fill);
  if (line) {
    c.lineWidth = line;
    c.strokeStyle = edge;
    c.stroke();
  }
}

export function text(
  c: Ctx,
  label: string,
  x: number,
  y: number,
  size: number,
  color: string = T.text,
  width = 1000,
  display = true,
) {
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = display ? `400 ${size}px ${T.fontDisplay}` : `800 ${size}px ${T.fontBody}`;
  c.fillText(label, x, y, width);
}

export function wrap(
  c: Ctx,
  label: string,
  x: number,
  y: number,
  width: number,
  height: number,
  maxSize: number,
  color: string,
) {
  let size = maxSize;
  let lines: string[];
  do {
    c.font = `800 ${size}px ${T.fontBody}`;
    lines = [];
    let line = '';
    for (const word of label.split(' ')) {
      if (line && c.measureText(`${line} ${word}`).width > width) {
        lines.push(line);
        line = '';
      }
      line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
    if (lines.length * size * 1.08 <= height) break;
    size -= 2;
  } while (size > 26);
  lines.forEach((s, i) =>
    text(c, s, x, y + (i - (lines.length - 1) / 2) * size * 1.08, size, color, width, false),
  );
}

export function board(
  c: Ctx,
  s: Vote,
  title: string,
  labels: [string, string],
  scores: [string, string],
  time: number,
  local?: AvatarPlayer,
) {
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const blue = c.createLinearGradient(0, 0, 500, 1080);
  blue.addColorStop(0, '#152552');
  blue.addColorStop(0.52, '#101e3d');
  blue.addColorStop(1, '#101d29');
  c.fillStyle = blue;
  c.fillRect(0, 0, 1080, 1080);
  // Team light at the edges keeps the middle free for the clock and question.
  (['team_a', 'team_b'] as const).forEach((side, i) => {
    const color = colors[i] ?? T.teamA;
    const edge = i === 0 ? 0 : 1080;
    const glow = c.createRadialGradient(edge, 0, 0, edge, 0, 410);
    glow.addColorStop(0, `${color}34`);
    glow.addColorStop(1, `${color}00`);
    c.fillStyle = glow;
    c.fillRect(i * 540, 0, 540, 410);
    const x = i === 0 ? 144 : 936;
    text(c, labels[i] ?? '', x, 39, 37, color, 236);
    text(c, scores[i] ?? '', i === 0 ? 334 : 746, 81, 68, T.text, 128);
    const players = s.avatars[side];
    if (!players.length) text(c, 'EN ATTENTE', x, 104, 22, T.textMuted, 210, false);
    pawnRow(c, players, x, 108, 264, 30, time, local?.team === side ? local : undefined);
  });
  text(c, `${title} ${s.turn}/${s.total}`, 540, 46, 28, T.textMuted, 250, false);
  const urgent = s.remaining <= 4 && !s.revealed;
  text(
    c,
    s.revealed ? 'BILAN' : `${Math.ceil(s.remaining)} s`,
    540,
    101,
    56,
    urgent ? T.warning : T.score,
    250,
  );
  c.fillStyle = '#ffffff24';
  c.fillRect(0, 156, 1080, 9);
  c.fillStyle = urgent ? T.warning : T.primary;
  c.fillRect(0, 156, 1080 * (s.revealed ? 1 : s.remaining / s.voting), 9);
}
