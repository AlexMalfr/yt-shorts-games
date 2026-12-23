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

  box(
    c,
    24,
    y - 74,
    1032,
    148,
    25,
    i % 2 ? '#245458' : '#296567',
    selected ? T.score : ink,
    selected ? 8 : 5,
    5,
  );
  // Furrows and stepping stones separate the nursery from the incoming wave.
  for (let j = 0; j < 6; j++) {
    const x = 150 + j * 148;
    box(c, x, y - 62, 139, 124, 20, j < 3 ? '#143F46' : '#162E43', ink, 0, 0);
    for (let k = 0; k < 3; k++) {
      oval(c, x + 25 + k * 39, y + 36 - ((j + k) % 3) * 25, 6, 3, '#FFFFFF17', -0.4, 0);
    }
  }
  box(c, 42, y - 52, 92, 104, 23, selected ? T.score : T.text, ink, 4, 4);
  text(c, String(i + 1), 88, y + 2, 61, ink);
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

export const garden: GameClientDefinition<Garden, Personal> = {
  createRenderer: () => ({
    onPointerDown(x, y, { state, phase, me }, send) {
      if (
        phase !== 'PLAYING' ||
        state.revealed ||
        typeof me?.game_state?.choice === 'number' ||
        x < 24 ||
        x > 1056
      ) {
        return;
      }
      for (let i = 0; i < 4; i++) if (Math.abs(y - 284 - i * 166) < 74) send(String(i + 1));
    },
    render(c, { state: s, me, nowSec }) {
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
      for (let i = 0; i < 4; i++) lane(c, s, i, 284 + i * 166, t, choice === i);
      // Draw over the seams after all lanes, so the next row cannot clip a token.
      for (let i = 0; i < 4; i++) {
        const local = choice === i ? me?.game_state?.pawn : undefined;
        pawnRow(c, s.tokens?.[i] ?? [], 540, 205 + i * 166, 316, 22, t, local);
      }
      const b = s.battle;
      const hit = b ? s.breaches - b.previous : 0;
      text(
        c,
        b
          ? `PLANTE L${b.plant + 1}   /   HORDE L${b.attack + 1}`
          : typeof choice === 'number'
            ? `LIGNE ${choice + 1} ENREGISTRÉE`
            : 'CHOISIS UNE LIGNE  ·  1 À 4',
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
          : 'Potager +1 fleur     •     Horde +2 monstres',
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
  Controls({ state: s, me, onCommand }) {
    const choice = me?.game_state?.choice;
    const role = s.revealed
      ? 'Bilan de la vague'
      : me?.team === 'team_a'
        ? 'Plante une fleur'
        : me?.team === 'team_b'
          ? 'Envoie deux monstres'
          : 'Choisis une ligne';
    return (
      <div className="game-vote">
        <strong>
          {role} · {Math.ceil(s.remaining)} s
        </strong>
        {!me?.team && (
          <button type="button" onClick={() => onCommand('!ready')}>
            Rejoindre pour connaître mon camp
          </button>
        )}
        <div className="game-vote-grid">
          {s.flowers.map((row, i) => (
            <button
              type="button"
              key={['north', 'upper', 'lower', 'south'][i]}
              aria-pressed={choice === i}
              disabled={typeof choice === 'number' || s.revealed}
              onClick={() => onCommand(String(i + 1))}
            >
              <b>{i + 1}</b>
              {row.length} fleur{row.length !== 1 ? 's' : ''} · {s.incoming[i]} en approche
            </button>
          ))}
        </div>
        <output>
          {s.revealed
            ? `Horde · ${s.breaches}/${s.goal} intrusions`
            : typeof choice === 'number'
              ? `Vote enregistré pour la ligne ${choice + 1}`
              : 'Clique sur une ligne ou tape 1, 2, 3 ou 4.'}
        </output>
        <small>
          Chaque camp joue sa ligne la plus votée. Les fleurs de départ ont un tir, les nouvelles en
          ont deux. Une fleur tire une fois par vague. Un monstre qui survit à deux salves entre
          dans le potager.
        </small>
        <small>
          Le Potager compte les monstres éliminés. La Horde gagne à {s.goal} intrusions. Sinon, le
          Potager gagne après la 8ᵉ vague.
        </small>
      </div>
    );
  },
};
