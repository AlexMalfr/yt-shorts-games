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
  const blue = c.createLinearGradient(0, 0, 1080, 1080);
  blue.addColorStop(0, '#192C63');
  blue.addColorStop(1, T.surface);
  c.fillStyle = blue;
  c.fillRect(0, 0, 1080, 1080);
  c.fillStyle = '#FFFFFF0C';
  for (let x = 0; x < 1080; x += 38) {
    for (let y = 0; y < 1080; y += 38) c.fillRect(x, y, 5, 5);
  }
  (['team_a', 'team_b'] as const).forEach((side) => {
    const x = side === 'team_b' ? 699 : 21;
    const idx = side === 'team_a' ? 0 : 1;
    const color = colors[idx];
    box(c, x, 20, 360, 115, 25, color);
    text(c, labels[idx], x + 112, 55, 33, ink, 207);
    text(c, scores[idx], x + 282, 80, 57, ink, 124);
    const players = s.avatars[side];
    if (!players.length) text(c, 'EN ATTENTE', x + 111, 100, 23, ink, 205, false);
    pawnRow(c, players, x + 112, 98, 203, 19, time, local?.team === side ? local : undefined);
  });
  text(c, `${title} ${s.turn}/${s.total}`, 540, 47, 31, T.text, 285);
  const urgent = s.remaining <= 4 && !s.revealed;
  text(
    c,
    s.revealed ? 'BILAN' : `${Math.ceil(s.remaining)} s`,
    540,
    103,
    56,
    urgent ? T.warning : T.score,
    274,
  );
  box(c, 24, 155, 1032, 13, 7, ink, ink, 0, 0);
  box(
    c,
    24,
    155,
    1032 * (s.revealed ? 1 : s.remaining / s.voting),
    13,
    7,
    urgent ? T.warning : T.primary,
    ink,
    0,
    0,
  );
}
