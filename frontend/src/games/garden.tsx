import { CheckCircle, HandTap, HourglassMedium } from '@phosphor-icons/react';
import { BoardButton } from './BoardButton';
import { pawnRow } from '../sdk/pawns';
import { HYPER_ARCADE_THEME as T } from '../sdk/canvas';
import type { GameClientDefinition } from '../sdk/types';
import { board, box, ink, reduced, text, type Ctx, type Personal, type Vote } from './arcade';

interface Garden extends Vote {
  flowers: number[][];
  incoming: number[];
  breaches: number;
  stopped: number;
  goal: number;
  battle: null | {
    plant: number;
    attack: number;
    before: number[];
    batteries: number[][];
    previous: number;
    final?: { before: number[]; batteries: number[][]; attack: null };
  };
}

function oval(
  c: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  angle = 0,
  line = 5,
) {
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, Math.PI * 2);
  c.fillStyle = color;
  c.fill();
  if (line) {
    c.lineWidth = line;
    c.strokeStyle = ink;
    c.stroke();
  }
}

function bloom(c: Ctx, x: number, y: number, hp: number, t: number) {
  c.save();
  c.translate(x, y);
  oval(c, 0, 46, 46, 9, '#06172566', 0, 0);
  oval(c, -17, 27, 27, 13, T.primary, 0.55);
  oval(c, 17, 27, 27, 13, T.primary, -0.55);
  c.translate(0, -10 + 4 * Math.sin(t * 4));
  c.rotate(0.08 * Math.sin(t * 3));
  for (let i = 0; i < 8; i++) {
    c.rotate(Math.PI / 4);
    oval(c, 0, -29, 16, 19, T.teamA, 0, 4);
  }
  oval(c, 0, 0, 30, 30, T.score);
  oval(c, -7, 0, 4, 8, ink, 0, 0);
  oval(c, 15, 0, 4, 8, ink, 0, 0);
  c.beginPath();
  c.arc(5, 7, 7, 0.25, Math.PI - 0.25);
  c.lineWidth = 4;
  c.stroke();
  c.restore();
  for (let k = 0; k < hp; k++) oval(c, x + (k - (hp - 1) / 2) * 21, y + 56, 8, 8, T.teamA, 0, 3);
}

function critter(c: Ctx, x: number, y: number, t: number) {
  c.save();
  c.translate(x, y);
  oval(c, 0, 45, 46, 10, '#06172566', 0, 0);
  const step = Math.sin(t * 7);
  oval(c, -20, 35 + 5 * step, 15, 11, T.warning);
  oval(c, 20, 35 - 5 * step, 15, 11, T.warning);
  c.translate(0, -5 - Math.abs(step) * 6);
  oval(c, -24, -31, 10, 26, T.teamB, -0.5);
  oval(c, 22, -31, 10, 26, T.teamB, 0.5);
  box(c, -44, -34, 88, 72, 29, T.teamB, ink, 5, 0);
  oval(c, -8, -4, 30, 23, T.text);
  oval(c, -16, -4, 13, 16, ink, 0, 0);
  oval(c, -20, -10, 5, 5, T.text, 0, 0);
  box(c, -13, 23, 13, 13, 4, T.text, ink, 3, 0);
  c.restore();
}

function lane(c: Ctx, s: Garden, i: number, y: number, t: number, selected: boolean) {
  const b = s.battle;
  const elapsed = b ? (reduced.matches ? 4 : 4 - s.remaining) : 0;
  // Compress the two salvos of the final wave into the same four-second recap.
  const second = b?.final && elapsed >= 2;
  const salvo = second ? b?.final : b;
  const age = b?.final ? (elapsed - (second ? 2 : 0)) * 1.3 : elapsed;
  const fighting = salvo && age < 2.6;

  // The paths run continuously from the meadow to the horde's side.
  const path = c.createLinearGradient(0, 0, 1080, 0);
  path.addColorStop(0, '#164858');
  path.addColorStop(0.28, '#186356');
  path.addColorStop(0.55, '#15434B');
  path.addColorStop(1, '#38254B');
  c.fillStyle = path;
  c.fillRect(0, y - 83, 1080, 166);
  if (i % 2) {
    c.fillStyle = '#060b2233';
    c.fillRect(0, y - 83, 1080, 166);
  }
  c.fillStyle = '#FFFFFF29';
  c.fillRect(0, y - 83, 1080, 2);
  // Grass tufts and stones replace the old grid of individual slots.
  for (let j = 0; j < 13; j++) {
    const x = 132 + j * 72 + (i % 2) * 23;
    const py = y + ((j * 41 + i * 19) % 114) - 57;
    if (x < 590) {
      c.strokeStyle = '#9BFFE334';
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(x - 9, py - 6);
      c.lineTo(x, py + 5);
      c.lineTo(x + 7, py - 10);
      c.stroke();
    } else {
      oval(c, x, py, 12, 5, '#ADC2EF26', -0.25, 0);
      oval(c, x + 17, py + 8, 5, 3, '#ADC2EF26', -0.25, 0);
    }
  }
  if (selected) {
    c.fillStyle = '#FFE60024';
    c.fillRect(0, y - 83, 1080, 166);
    c.fillStyle = T.score;
    c.fillRect(0, y - 83, 12, 166);
    c.fillRect(0, y + 77, 1080, 6);
  }
  text(c, String(i + 1), 73, y + 2, 66, selected ? T.score : T.text);
  const flowers = (fighting ? salvo.batteries : s.flowers)[i] ?? [];
  const near = (fighting ? salvo.before : s.incoming)[i] ?? 0;
  const far = fighting && salvo.attack === i ? 2 : 0;
  const shots = Math.min(flowers.length, near + far);
  if (!flowers.length) {
    oval(c, 221, y + 17, 42, 16, '#0C2535', 0, 3);
    text(c, '+', 221, y - 5, 49, T.teamA);
  }
  flowers.slice(0, 3).forEach((hp, j) => bloom(c, 218 + 148 * j, y, hp, t + j + i));
  if (flowers.length > 3) text(c, `+${flowers.length - 3}`, 558, y - 42, 30, T.score);
  const travel = fighting ? Math.max(0, Math.min(1, age - 1.6)) : 0;
  for (let j = 0; j < near + far; j++) {
    const close = j < near;
    const start = close ? 670 + j * 113 : 885 + (j - near) * 99;
    const destination = close ? 170 : 670 + (j - Math.max(near, shots)) * 113;
    const x = start + (destination - start) * travel;
    if (fighting && j < shots) {
      if (age < 1.6) {
        const from = 218 + 148 * Math.min(j, 2);
        oval(c, from + (start - from) * Math.max(0, (age - 0.4) / 1.2), y, 14, 14, T.primary);
      } else {
        for (let k = 0; k < 8; k++) {
          oval(
            c,
            start + Math.cos(k * 0.785) * travel * 75,
            y + Math.sin(k * 0.785) * travel * 60,
            10 * (1 - travel),
            10 * (1 - travel),
            T.score,
            0,
            0,
          );
        }
        continue;
      }
    }
    critter(c, x, y, t + j + i);
  }
  if (!near && !far) {
    text(c, '‹  ‹  ‹', 807, y, 65, '#487087');
  }
}

const countLabel = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const laneY = (index: number) => 284 + index * 166;

// Use the actual pieces so the player recognises their move on the board.
function drawPieces(team: 'team_a' | 'team_b' | null) {
  return (canvas: HTMLCanvasElement | null) => {
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 260, 150);
    if (team !== 'team_b') bloom(ctx, team ? 130 : 68, 78, 0, 0);
    if (team !== 'team_a') critter(ctx, 192, 78, 0);
    if (team === 'team_b') critter(ctx, 68, 78, 0.3);
  };
}
const pieces = {
  team_a: drawPieces('team_a'),
  team_b: drawPieces('team_b'),
  both: drawPieces(null),
};

export const garden: GameClientDefinition<Garden, Personal> = {
  createRenderer: () => ({
    render(c, { state: s, me, nowSec, isStreamView }) {
      const t = reduced.matches ? 0 : nowSec;
      const choice = me?.game_state?.choice;
      board(
        c,
        s,
        'VAGUE',
        ['POTAGER', 'HORDE'],
        [String(s.stopped), `${s.breaches}/${s.goal}`],
        t,
        me?.game_state?.pawn,
      );
      for (let i = 0; i < 4; i++) lane(c, s, i, laneY(i), t, choice === i);
      // Draw over the seams after all lanes, so the next row cannot clip a token.
      for (let i = 0; i < 4; i++) {
        const local = choice === i ? me?.game_state?.pawn : undefined;
        pawnRow(c, s.tokens?.[i] ?? [], 540, laneY(i) - 79, 316, 22, t, local);
      }
      const b = s.battle;
      const hit = b ? s.breaches - b.previous : 0;
      text(
        c,
        b
          ? `PLANTE L${b.plant + 1}   /   HORDE L${b.attack + 1}`
          : typeof choice === 'number'
            ? `LIGNE ${choice + 1} ENREGISTRÉE`
            : isStreamView
              ? 'CHOISIS UNE LIGNE  ·  1 À 4'
              : me?.team === 'team_a'
                ? 'PLANTE UNE FLEUR'
                : me?.team === 'team_b'
                  ? 'ENVOIE DEUX MONSTRES'
                  : 'CHOISIS UNE LIGNE',
        540,
        915,
        48,
        T.primary,
        1010,
      );
      text(
        c,
        b
          ? hit
            ? `+${hit} intrusion${hit > 1 ? 's' : ''}`
            : 'Aucune intrusion'
          : isStreamView
            ? 'Potager +1 fleur     •     Horde +2 monstres'
            : 'Chaque camp joue sa ligne la plus votée',
        540,
        977,
        39,
        hit ? T.warning : T.text,
        1002,
        false,
      );
      text(
        c,
        `La Horde gagne à ${s.goal} intrusions   •   ${s.count} vote${s.count > 1 ? 's' : ''}`,
        540,
        1033,
        32,
        T.text,
        998,
        false,
      );
    },
  }),
  BoardControls({ state: s, me, onCommand }) {
    const choice = me?.game_state?.choice;
    return (
      <>
        {s.flowers.map((row, i) => (
          <BoardButton
            key={laneY(i)}
            x={0}
            y={laneY(i) - 83}
            width={1080}
            height={166}
            label={`Ligne ${i + 1} · ${countLabel(row.length, 'fleur')} · ${countLabel(s.incoming[i] ?? 0, 'monstre')} en approche`}
            command={String(i + 1)}
            onCommand={onCommand}
            selected={choice === i}
            disabled={s.revealed || typeof choice === 'number'}
          />
        ))}
      </>
    );
  },
  Controls({ state: s, me, onCommand }) {
    const choice = me?.game_state?.choice;
    const team = me?.team;
    const locked = typeof choice === 'number';
    const Icon = s.revealed ? HourglassMedium : locked ? CheckCircle : HandTap;
    return (
      <div className="garden-guide" data-team={team}>
        <canvas aria-hidden ref={pieces[team ?? 'both']} width={260} height={150} />
        {team ? (
          <output>
            <Icon weight="fill" size={28} aria-hidden />
            {s.revealed ? 'Combat en cours' : locked ? 'Vote validé' : 'Touche une ligne'}
          </output>
        ) : (
          <button type="button" onClick={() => onCommand('ready')}>
            Rejoindre une équipe
          </button>
        )}
      </div>
    );
  },
};
