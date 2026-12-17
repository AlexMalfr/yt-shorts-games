import { type FormEvent, useState } from 'react';
import { Lightbulb, PaperPlaneTilt, Trophy } from '@phosphor-icons/react';
import type { GameControlsProps } from '../../sdk/types';

export interface QuickGuessLeaderboardEntry {
  username: string;
  score: number;
}

export interface QuickGuessState {
  round: number;
  prompt: string;
  answer_length: number;
  last_winner: string | null;
  leaderboard: QuickGuessLeaderboardEntry[];
}

export interface QuickGuessPlayerState {
  score: number;
  solved: number;
  attempts: number;
  hint: string | null;
}

export function QuickGuessControls({
  phase,
  me,
  onCommand,
}: GameControlsProps<QuickGuessState, QuickGuessPlayerState>) {
  const [guess, setGuess] = useState('');
  const score = me?.game_state?.score ?? 0;
  const solved = me?.game_state?.solved ?? 0;
  const attempts = me?.game_state?.attempts ?? 0;
  const hint = me?.game_state?.hint ?? null;
  const hintCooldownMs = me?.cooldowns_ms['hint'] ?? 0;
  const isPlaying = phase === 'PLAYING';

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = guess.trim();
    if (!trimmed || !isPlaying) {
      return;
    }
    onCommand(trimmed);
    setGuess('');
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        padding: '16px',
        borderRadius: '16px',
        background: 'var(--surface)',
        border: '3px solid var(--border-arcade)',
        boxShadow: 'var(--shadow-arcade)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}>
          <Trophy size={20} weight="fill" color="var(--score)" />
          <span>Score : {score} pts</span>
        </div>
        <div style={{ fontSize: '14px', color: 'var(--text-muted)', fontWeight: 600 }}>
          {solved} résolus · {attempts} essais
        </div>
      </div>

      {hint && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: '12px',
            background: 'var(--score)',
            color: 'var(--on-bright)',
            border: '2px solid var(--border-arcade)',
            fontWeight: 800,
          }}
        >
          Indice : {hint}
        </div>
      )}

      <form onSubmit={handleSubmit} style={{ display: 'flex', gap: '8px' }}>
        <input
          type="text"
          value={guess}
          onChange={(event) => setGuess(event.target.value)}
          disabled={!isPlaying}
          placeholder="Votre réponse…"
          aria-label="Votre réponse"
          style={{
            flex: 1,
            minWidth: 0,
            padding: '12px 14px',
            borderRadius: '12px',
            border: '3px solid var(--border-arcade)',
            background: 'var(--bg)',
            color: 'var(--text)',
            fontFamily: 'var(--font-body)',
            fontWeight: 700,
            fontSize: '16px',
          }}
        />
        <button
          type="submit"
          disabled={!isPlaying || guess.trim().length === 0}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '12px 18px',
            borderRadius: '12px',
            border: '3px solid var(--border-arcade)',
            boxShadow: '3px 3px 0 var(--border-arcade)',
            background: 'var(--primary)',
            color: 'var(--on-bright)',
            fontFamily: 'var(--font-display)',
            fontSize: '16px',
            cursor: !isPlaying || guess.trim().length === 0 ? 'not-allowed' : 'pointer',
            opacity: !isPlaying || guess.trim().length === 0 ? 0.55 : 1,
          }}
        >
          <PaperPlaneTilt size={18} weight="fill" />
          <span>Envoyer</span>
        </button>
      </form>

      <button
        type="button"
        disabled={!isPlaying || hintCooldownMs > 0}
        onClick={() => onCommand('!hint')}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
          padding: '10px 14px',
          borderRadius: '12px',
          border: '3px solid var(--border-arcade)',
          background: 'var(--surface-elevated)',
          color: 'var(--score)',
          fontWeight: 800,
          cursor: !isPlaying || hintCooldownMs > 0 ? 'not-allowed' : 'pointer',
          opacity: !isPlaying || hintCooldownMs > 0 ? 0.55 : 1,
        }}
      >
        <Lightbulb size={18} weight="fill" />
        <span>
          {hintCooldownMs > 0
            ? `Indice (${(hintCooldownMs / 1000).toFixed(1)}s)`
            : 'Demander un indice (!hint)'}
        </span>
      </button>
    </div>
  );
}
