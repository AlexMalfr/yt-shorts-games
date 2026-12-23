import { useEffect, useRef } from 'react';
import {
  ArrowFatUp,
  ArrowFatDown,
  ArrowFatLeft,
  ArrowFatRight,
  Trophy,
} from '@phosphor-icons/react';
import { HYPER_ARCADE_THEME as T, type AvatarPlayer } from '../sdk/canvas';
import { drawPawn } from '../sdk/pawns';
import type { GameClientDefinition, GameControlsProps, TeamId } from '../sdk/types';
import { reduced, text, type Ctx } from './arcade';
import { BoardButton } from './BoardButton';
import './maze.css';

const directions = [
  { d: 'H', name: 'Haut', key: 'ArrowUp', Icon: ArrowFatUp, dx: 0, dy: -1, arrow: '↑' },
  { d: 'G', name: 'Gauche', key: 'ArrowLeft', Icon: ArrowFatLeft, dx: -1, dy: 0, arrow: '←' },
  { d: 'B', name: 'Bas', key: 'ArrowDown', Icon: ArrowFatDown, dx: 0, dy: 1, arrow: '↓' },
  { d: 'D', name: 'Droite', key: 'ArrowRight', Icon: ArrowFatRight, dx: 1, dy: 0, arrow: '→' },
] as const;
interface Runner extends AvatarPlayer {
  pawn_id: string;
  team: TeamId;
  cell: number;
  rank: number | null;
}
interface MazeState {
  width: number;
  shared: boolean;
  elapsed: number;
  paths: string[];
  exit: number;
  start: number;
  closed: boolean;
  remaining: number;
  finished: number;
  points: Record<TeamId, number>;
  votes: Record<TeamId, Record<string, number>>;
  vote_left: number | null;
  pawns: Runner[];
}
interface Mine {
  cell: number;
  choice: string | null;
  rank: number | null;
  score: number;
}

const teams = ['team_a', 'team_b'] as const;
const tint = { team_a: T.teamA, team_b: T.teamB };
const pitch = 104;
const left = 72;
const top = 130;

function center(s: MazeState, cell: number) {
  return {
    x: left + ((cell % s.width) + 0.5) * pitch,
    y: top + (Math.floor(cell / s.width) + 0.5) * pitch,
  };
}

function drawField(c: Ctx, s: MazeState, time: number) {
  const bg = c.createLinearGradient(0, 0, 1080, 1080);
  bg.addColorStop(0, '#112552');
  bg.addColorStop(0.55, '#0e122c');
  bg.addColorStop(1, '#371644');
  c.fillStyle = bg;
  c.fillRect(0, 0, 1080, 1080);
  const walls = new Path2D();
  const floor = new Path2D();
  s.paths.forEach((path, i) => {
    const x = left + (i % s.width) * pitch,
      y = top + Math.floor(i / s.width) * pitch;
    if (!path.includes('H')) {
      walls.moveTo(x, y);
      walls.lineTo(x + pitch, y);
    }
    if (!path.includes('G')) {
      walls.moveTo(x, y);
      walls.lineTo(x, y + pitch);
    }
    if (i % s.width === s.width - 1) {
      walls.moveTo(x + pitch, y);
      walls.lineTo(x + pitch, y + pitch);
    }
    if (i >= s.paths.length - s.width) {
      walls.moveTo(x, y + pitch);
      walls.lineTo(x + pitch, y + pitch);
    }
    floor.rect(x + pitch / 2 - 3, y + pitch / 2 - 3, 6, 6);
  });
  c.fillStyle = '#B9D2FF55';
  // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- Canvas path, not an array.
  c.fill(floor);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const neon = c.createLinearGradient(left, 0, 1008, 0);
  neon.addColorStop(0, '#36DCFF');
  neon.addColorStop(0.45, '#739EFF');
  neon.addColorStop(1, '#D887FF');
  c.save();
  c.translate(0, 6);
  c.lineWidth = 19;
  c.strokeStyle = '#04071c';
  c.stroke(walls);
  c.translate(0, -6);
  c.lineWidth = 15;
  c.strokeStyle = '#2e47af';
  c.stroke(walls);
  c.lineWidth = 7;
  c.strokeStyle = neon;
  c.stroke(walls);
  c.restore();

  // A chequered flag and a glow mark the destination even without colour.
  const goal = center(s, s.exit);
  c.save();
  c.translate(goal.x, goal.y);
  const halo = c.createRadialGradient(0, 0, 0, 0, 0, 61 + 6 * Math.sin(time * 3));
  halo.addColorStop(0, '#C6FF00AA');
  halo.addColorStop(1, '#C6FF0000');
  c.fillStyle = halo;
  c.fillRect(-70, -70, 140, 140);
  c.translate(0, Math.sin(time * 3) * 3);
  c.fillStyle = T.primary;
  c.fillRect(-29, -32, 7, 67);
  c.fillRect(-37, 29, 25, 6);
  for (let i = 0; i < 12; i++) {
    c.fillStyle = (i + Math.floor(i / 4)) % 2 ? T.primary : T.borderArcade;
    c.fillRect(-22 + (i % 4) * 13, -32 + Math.floor(i / 4) * 13, 13, 13);
  }
  c.restore();
  const start = center(s, s.start);
  text(c, '»', start.x, start.y, 64, '#8293D2', 65);
}

function drawHeader(c: Ctx, s: MazeState) {
  text(c, s.shared ? 'PION PARTAGÉ' : 'CHACUN SON PION', 540, 45, 46, T.text, 550);
  text(
    c,
    s.shared ? '1 pion par équipe · Votez ensemble' : '1 adversaire devancé = 1 point',
    540,
    91,
    31,
    T.primary,
    540,
    false,
  );
  teams.forEach((side, i) => {
    const x = i ? 937 : 143;
    text(c, i ? 'COMÈTES' : 'ÉCLAIRS', x, 35, 32, tint[side], 228);
    if (s.shared) {
      const votes = s.votes[side];
      const detail = directions
        .filter(({ d }) => votes[d])
        .map(({ arrow, d }) => arrow + String(votes[d]))
        .join('  ');
      text(c, detail || '—', x, 81, 35, T.text, 242, false);
    } else {
      text(c, String(s.points[side]), x, 83, 50, tint[side], 168);
    }
  });
  if (s.vote_left !== null) {
    c.fillStyle = T.primary;
    c.fillRect(left, 109, (s.vote_left / 3) * pitch * s.width, 6);
  }
}

function tokens(s: MazeState) {
  if (!s.shared) return s.pawns.filter((p) => !p.rank);
  // One moving token per side. Rotate the faces of the players piloting it.
  const out: Runner[] = [];
  for (const side of teams) {
    const members = s.pawns.filter((p) => p.team === side);
    if (!members.length) continue;
    const driver = members[Math.floor(s.elapsed / 3) % members.length];
    if (driver) out.push(driver);
  }
  return out;
}

interface Motion {
  from: number;
  to: number;
  changed: number;
}

export const maze: GameClientDefinition<MazeState, Mine> = {
  createRenderer() {
    const motion = new Map<string, Motion>();
    return {
      render(c, { state: s, me, nowSec, timeLeft, isStreamView }) {
        const t = reduced.matches ? 0 : nowSec;
        const mine = me?.game_state;
        const myId = s.shared ? me?.team : me?.pawn_id;
        const id = (p: Runner) => (s.shared ? p.team : p.pawn_id);
        c.save();
        drawField(c, s, t);
        drawHeader(c, s);
        if (mine && !mine.rank) {
          const { x, y } = center(s, mine.cell);
          for (const { d, arrow, dx, dy } of directions) {
            if (!s.paths[mine.cell]?.includes(d) || (mine.choice && mine.choice !== d)) continue;
            const ax = x + dx * pitch,
              ay = y + dy * pitch;
            if (ax === center(s, s.exit).x && ay === center(s, s.exit).y) continue;
            text(c, arrow, ax, ay, 49, mine.choice ? T.primary : '#FFE600A8', 64, false);
          }
        }
        const groups = new Map<number, Runner[]>();
        for (const p of tokens(s)) {
          const group = groups.get(p.cell) ?? [];
          group.push(p);
          groups.set(p.cell, group);
        }
        for (const [cell, group] of groups) {
          const local = group.find((p) => id(p) === myId);
          const visible = group.filter((p) => p !== local);
          const capacity = group.length > 4 ? 3 : 4;
          const slots = capacity - Number(!!local);
          const offset =
            visible.length > slots ? (Math.floor(s.elapsed / 2) * slots) % visible.length : 0;
          const show = visible.slice(offset).concat(visible.slice(0, offset)).slice(0, slots);
          if (local) show.push(local);
          const r = show.length === 1 ? 34 : show.length === 2 ? 21 : 17;
          show.forEach((p, index) => {
            const key = id(p);
            const prev = motion.get(key);
            const m = prev?.to === cell ? prev : { from: prev?.to ?? cell, to: cell, changed: t };
            motion.set(key, m);
            const orig = center(s, m.from),
              dest = center(s, cell);
            const jump =
              !reduced.matches && Math.abs(orig.x - dest.x) + Math.abs(orig.y - dest.y) === pitch;
            const alpha = jump ? Math.min(1, (t - m.changed) / 0.24) : 1;
            const x =
              orig.x + (dest.x - orig.x) * alpha + (show.length > 1 ? ((index % 2) - 0.5) * 46 : 0);
            const y =
              orig.y +
              (dest.y - orig.y) * alpha +
              (show.length > 2 ? (Math.floor(index / 2) - 0.5) * 44 : 0) -
              Math.sin(alpha * Math.PI) * 9;
            drawPawn(c, p, x, y, r, t, id(p) === myId);
          });
          if (group.length > 4) {
            const pos = center(s, cell);
            text(
              c,
              `+${group.length - show.length}`,
              pos.x + 22,
              pos.y + 24,
              22,
              T.text,
              43,
              false,
            );
          }
        }
        const warning = timeLeft <= 15;
        const first = s.pawns.find((p) => p.rank === 1);
        const status = warning
          ? `Inactivité · fin dans ${Math.ceil(timeLeft)} s`
          : s.shared
            ? `Prochain pas dans ${Math.ceil(s.vote_left ?? 0)} s`
            : first
              ? `1er · ${first.username}   /   ${s.remaining} en piste`
              : isStreamView
                ? 'Trouve la sortie pour ton équipe'
                : mine
                  ? 'Ton pion est entouré de jaune'
                  : 'Rejoins la course';
        text(c, status, 540, 1020, 42, warning ? T.warning : T.text, 1004, false);
        c.restore();
      },
    };
  },
  BoardControls({ state: s, me, onCommand }) {
    const mine = me?.game_state;
    if (!mine || mine.rank || mine.choice || me?.cooldowns_ms['__chat__']) return null;
    const { x, y } = center(s, mine.cell);
    return (
      <>
        {directions.map(
          ({ d, name, dx, dy }) =>
            s.paths[mine.cell]?.includes(d) && (
              <BoardButton
                key={d}
                label={name}
                command={d}
                onCommand={onCommand}
                x={x + dx * pitch - pitch / 2}
                y={y + dy * pitch - pitch / 2}
                width={pitch}
                height={pitch}
                disabled={false}
                mirrored
              />
            ),
        )}
      </>
    );
  },
  Controls: function MazeControls({ state: s, me, onCommand }: GameControlsProps<MazeState, Mine>) {
    const pad = useRef<HTMLFieldSetElement>(null);
    const mine = me?.game_state;
    useEffect(() => {
      function move(e: KeyboardEvent) {
        if (
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.shiftKey ||
          !pad.current ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement
        ) {
          return;
        }
        const dir = directions.find(({ key, d }) => key === e.key || d === e.key.toUpperCase());
        if (!dir) return;
        const button = pad.current.querySelector<HTMLButtonElement>(`[data-move="${dir.d}"]`);
        if (!button || button.closest('fieldset:disabled')) return;
        e.preventDefault();
        if (!e.repeat) button.click();
      }
      window.addEventListener('keydown', move);
      return () => window.removeEventListener('keydown', move);
    }, []);
    if (!mine) {
      return s.closed ? (
        <output className="maze-status">Inscriptions closes</output>
      ) : (
        <button className="maze-join" data-cta type="button" onClick={() => onCommand('ready')}>
          Rejoindre la course
        </button>
      );
    }
    if (mine.rank) {
      return (
        <output className="maze-status">
          <Trophy weight="fill" size={40} />#{mine.rank} · +{mine.score} pt
          {mine.score > 1 ? 's' : ''}
        </output>
      );
    }
    return (
      <div className="maze-control" data-team={me?.team}>
        <fieldset
          ref={pad}
          className="maze-pad"
          disabled={Boolean(me?.cooldowns_ms['__chat__'])}
          aria-label={s.shared ? 'Vote pour une direction' : 'Déplace ton pion'}
        >
          {directions.map(({ d, Icon, name }) => (
            <button
              data-cta
              key={d}
              type="button"
              data-move={d}
              aria-label={name}
              aria-pressed={s.shared ? mine.choice === d : undefined}
              disabled={!!mine.choice || !s.paths[mine.cell]?.includes(d)}
              onClick={() => onCommand(d)}
            >
              <Icon aria-hidden weight="fill" />
            </button>
          ))}
        </fieldset>
        <output className="maze-status">
          {s.shared
            ? mine.choice
              ? 'Vote enregistré'
              : 'Vote pour la direction'
            : 'Déplace ton pion'}
        </output>
      </div>
    );
  },
};
