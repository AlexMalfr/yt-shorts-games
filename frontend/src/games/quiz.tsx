import { pawnRow } from '../sdk/pawns';
import { HYPER_ARCADE_THEME as T } from '../sdk/canvas';
import type { GameClientDefinition } from '../sdk/types';
import { board, box, ink, text, wrap, type Personal, type Vote } from './arcade';

interface Quiz extends Vote {
  question: string;
  options: string[];
  points: [number, number];
  correct: number | null;
  counts: number[] | null;
  gains: [number, number] | null;
}
const letters = 'ABCD';
const tile = (i: number) => ({ x: 25 + (i % 2) * 525, y: 481 + Math.floor(i / 2) * 183 });
const badges = [T.teamA, T.score, T.teamB, T.warning];

export const quiz: GameClientDefinition<Quiz, Personal> = {
  createRenderer: () => ({
    onPointerDown(x, y, { state, phase, me }, send) {
      if (phase !== 'PLAYING' || state.revealed || typeof me?.game_state?.choice === 'number') {
        return;
      }
      state.options.forEach((_, i) => {
        const pos = tile(i);
        if (x >= pos.x && x <= pos.x + 505 && y >= pos.y && y <= pos.y + 162) {
          send(letters.charAt(i));
        }
      });
    },
    render(c, { state: s, me, nowSec }) {
      const choice = me?.game_state?.choice;
      board(
        c,
        s,
        'QUESTION',
        ['ÉCLAIRS', 'COMÈTES'],
        [String(s.points[0]), String(s.points[1])],
        nowSec,
        me?.game_state?.pawn,
      );
      box(c, 25, 206, 1030, 241, 32, T.text);
      box(c, 344, 185, 392, 53, 24, T.brand, ink, 5, 0);
      text(c, 'CULTURE GÉNÉRALE', 540, 212, 31);
      wrap(c, s.question, 540, 336, 965, 193, 56, ink);
      s.options.forEach((option, i) => {
        const { x, y } = tile(i);
        const good = s.correct === i;
        const chosen = i === choice;
        const accent = good ? T.primary : chosen ? T.score : ink;
        box(c, x, y, 505, 162, 28, good ? T.primary : T.surface, accent, chosen ? 9 : 5);
        box(c, x + 18, y + 40, 79, 79, 21, badges[i] ?? T.score, ink, 4, 4);
        text(c, letters.charAt(i), x + 58, y + 82, 49, ink);
        wrap(c, option, x + 298, y + (s.revealed ? 59 : 81), 366, 108, 44, good ? ink : T.text);
        pawnRow(
          c,
          s.tokens?.[i] ?? [],
          x + 115,
          y - 3,
          200,
          17,
          nowSec,
          choice === i ? me?.game_state?.pawn : undefined,
        );
        if (s.counts) {
          text(
            c,
            `${good ? 'BONNE RÉPONSE · ' : ''}${s.counts[i]} vote${s.counts[i] === 1 ? '' : 's'}`,
            x + 296,
            y + 132,
            25,
            good ? ink : T.textMuted,
            374,
            false,
          );
        }
      });
      if (s.gains) {
        text(c, `ÉCLAIRS  +${s.gains[0]}`, 268, 911, 47, T.teamA, 466);
        text(c, `COMÈTES  +${s.gains[1]}`, 812, 911, 47, T.teamB, 466);
      } else {
        text(
          c,
          typeof choice === 'number'
            ? `VOTE ENREGISTRÉ  ·  ${letters[choice]}`
            : 'TAPE A, B, C OU D',
          540,
          904,
          53,
          T.primary,
        );
      }
      text(
        c,
        `${s.count} vote${s.count > 1 ? 's' : ''}   •   1 bonne réponse sur 2 = 50 points`,
        540,
        983,
        35,
        T.text,
        1000,
        false,
      );
      text(
        c,
        'OpenQuizzDB  ·  Philippe Bresoux  ·  CC BY-SA 4.0',
        540,
        1040,
        24,
        T.textMuted,
        988,
        false,
      );
    },
  }),
  Controls({ state: s, me, onCommand }) {
    const choice = me?.game_state?.choice;
    return (
      <div className="game-vote">
        <strong>
          Question {s.turn}/{s.total} · {Math.ceil(s.remaining)} s
        </strong>
        <span>{s.question}</span>
        <div className="game-vote-grid">
          {s.options.map((o, i) => (
            <button
              key={o}
              type="button"
              aria-pressed={choice === i}
              className={s.correct === i ? 'correct' : ''}
              disabled={typeof choice === 'number' || s.revealed}
              onClick={() => onCommand(letters.charAt(i))}
            >
              <b>{letters[i]}</b>
              {o}
            </button>
          ))}
        </div>
        <output>
          {s.correct !== null
            ? `${s.correct === choice ? 'Bravo ! ' : ''}Réponse ${letters[s.correct]} · ${
                s.options[s.correct]
              }`
            : typeof choice === 'number'
              ? `Réponse ${letters[choice]} enregistrée`
              : 'Clique ou envoie A, B, C ou D dans le chat.'}
        </output>
        <small>
          Chaque équipe gagne son pourcentage de bonnes réponses en points. Une seule réponse par
          personne.
        </small>
        <small>
          <a href="https://www.openquizzdb.org/" target="_blank" rel="noreferrer">
            OpenQuizzDB
          </a>{' '}
          · Philippe Bresoux ·{' '}
          <a
            href="https://creativecommons.org/licenses/by-sa/4.0/"
            target="_blank"
            rel="noreferrer"
          >
            CC BY-SA 4.0
          </a>
        </small>
      </div>
    );
  },
};
