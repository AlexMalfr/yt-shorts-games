import { CheckCircle, XCircle } from '@phosphor-icons/react';
import { BoardButton } from './BoardButton';
import { pawnRow } from '../sdk/pawns';
import { HYPER_ARCADE_THEME as T } from '../sdk/canvas';
import type { GameClientDefinition } from '../sdk/types';
import { board, ink, text, wrap, type Personal, type Vote } from './arcade';

interface Quiz extends Vote {
  question: string;
  options: string[];
  points: [number, number];
  correct: number | null;
  counts: number[] | null;
  gains: [number, number] | null;
}
const letters = 'ABCD';
const tile = (i: number) => ({ x: (i % 2) * 540, y: 465 + Math.floor(i / 2) * 184 });
const badges = [T.teamA, T.score, T.teamB, T.warning];

export const quiz: GameClientDefinition<Quiz, Personal> = {
  credits: {
    source: 'OpenQuizzDB',
    url: 'https://www.openquizzdb.org/',
    author: 'Philippe Bresoux',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  },
  createRenderer: () => ({
    render(c, { state: s, me, nowSec, isStreamView }) {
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
      text(c, 'CULTURE GÉNÉRALE', 540, 222, 28, T.teamA, 900, false);
      wrap(c, s.question, 540, 342, 974, 194, 58, T.text);
      c.fillStyle = '#050B1C55';
      c.fillRect(0, 465, 1080, 368);
      c.fillStyle = '#ffffff2b';
      c.fillRect(539, 484, 2, 330);
      c.fillRect(28, 648, 1024, 2);
      s.options.forEach((option, i) => {
        const { x, y } = tile(i);
        const good = s.correct === i;
        const chosen = i === choice;
        if (good || chosen) {
          c.fillStyle = good ? T.primary : '#FFE60021';
          c.fillRect(x, y, 540, 184);
          if (chosen) {
            c.fillStyle = good ? ink : T.score;
            c.fillRect(x, y + 176, 540, 8);
          }
        }
        text(c, letters.charAt(i), x + 65, y + 94, 68, good ? ink : badges[i], 85);
        wrap(c, option, x + 307, y + (s.revealed ? 72 : 93), 392, 105, 46, good ? ink : T.text);
        pawnRow(
          c,
          s.tokens?.[i] ?? [],
          x + 151,
          y + 3,
          200,
          17,
          nowSec,
          choice === i ? me?.game_state?.pawn : undefined,
        );
        if (s.counts) {
          text(
            c,
            `${good ? 'BONNE RÉPONSE · ' : ''}${s.counts[i]} vote${s.counts[i] === 1 ? '' : 's'}`,
            x + 307,
            y + 147,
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
            : isStreamView
              ? 'TAPE A, B, C OU D'
              : 'CHOISIS TA RÉPONSE',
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
        995,
        35,
        T.text,
        1000,
        false,
      );
    },
  }),
  BoardControls({ state: s, me, onCommand }) {
    return (
      <>
        {s.options.map((option, i) => (
          <BoardButton
            key={letters[i]}
            {...tile(i)}
            width={540}
            height={184}
            label={option}
            command={letters.charAt(i)}
            onCommand={onCommand}
            mirrored
            disabled={s.revealed || typeof me?.game_state?.choice === 'number'}
          />
        ))}
      </>
    );
  },
  Controls({ state: s, me, onCommand }) {
    const choice = me?.game_state?.choice;
    return (
      <div className="quiz-pad">
        {s.options.map((option, i) => {
          const chosen = choice === i;
          const correct = s.correct === i;
          const marked = chosen || correct;
          const Mark = chosen && s.revealed && !correct ? XCircle : CheckCircle;
          return (
            <button
              type="button"
              key={letters[i]}
              style={{ backgroundColor: badges[i] }}
              aria-label={`${letters[i]} · ${option}${correct ? ' · Bonne réponse' : ''}`}
              aria-pressed={chosen}
              data-correct={correct}
              disabled={typeof choice === 'number' || s.revealed}
              onClick={() => onCommand(letters.charAt(i))}
            >
              {letters[i]}
              {marked && <Mark aria-hidden size={30} weight="fill" />}
            </button>
          );
        })}
        <output className="game-sr">
          {s.revealed && s.correct !== null
            ? `Bonne réponse · ${s.options[s.correct]}`
            : typeof choice === 'number'
              ? `Vote enregistré · ${s.options[choice]}`
              : s.question}
        </output>
      </div>
    );
  },
};
