import { useState } from 'react';
import { Lightning, UsersThree } from '@phosphor-icons/react';
import type { GameControlsProps } from '../../sdk/types';

export interface TugState {
  position: number;
}

export interface TugPlayerState {
  my_pulls: number;
}

export function TugOfWarControls({
  teams,
  phase,
  me,
  onCommand,
}: GameControlsProps<TugState, TugPlayerState>) {
  const [lastPower, setLastPower] = useState<number | null>(null);
  const myPulls = me?.game_state?.my_pulls ?? 0;
  const pullCooldownMs = me?.cooldowns_ms['pull'] ?? 0;
  const isPlaying = phase === 'PLAYING';
  const isDisabled = !isPlaying || pullCooldownMs > 0;
  const myTeam = me?.team ?? null;

  const teamLabel =
    myTeam === 'team_a'
      ? teams?.team_a.name ?? 'Bleus'
      : myTeam === 'team_b'
        ? teams?.team_b.name ?? 'Rouges'
        : 'Aucune équipe';

  function handlePull(power: number) {
    setLastPower(power);
    onCommand(`!pull ${power}`);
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
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}>
          <UsersThree size={20} weight="fill" />
          <span>Camp : {teamLabel}</span>
        </div>
        <div
          style={{
            padding: '4px 12px',
            borderRadius: '999px',
            background: 'var(--score)',
            color: 'var(--on-bright)',
            fontWeight: 800,
            border: '2px solid var(--border-arcade)',
          }}
        >
          Mes tractions : {myPulls}
        </div>
      </div>

      {!myTeam && isPlaying && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          <button
            type="button"
            onClick={() => onCommand('!team1')}
            style={{
              padding: '10px 12px',
              borderRadius: '12px',
              border: '3px solid var(--border-arcade)',
              background: 'var(--team-a)',
              color: 'var(--on-bright)',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            Rejoindre {teams?.team_a.name ?? 'Bleus'}
          </button>
          <button
            type="button"
            onClick={() => onCommand('!team2')}
            style={{
              padding: '10px 12px',
              borderRadius: '12px',
              border: '3px solid var(--border-arcade)',
              background: 'var(--team-b)',
              color: 'var(--on-bright)',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            Rejoindre {teams?.team_b.name ?? 'Rouges'}
          </button>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
        {[
          { power: 1, label: 'Tirer ×1' },
          { power: 2, label: 'Tirer ×2' },
          { power: 3, label: 'Méga ×3' },
        ].map((item) => (
          <button
            key={item.power}
            type="button"
            disabled={isDisabled}
            onClick={() => handlePull(item.power)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              padding: '14px 10px',
              borderRadius: '12px',
              border: '3px solid var(--border-arcade)',
              boxShadow: isDisabled ? 'none' : '3px 3px 0 var(--border-arcade)',
              background:
                lastPower === item.power && !isDisabled ? 'var(--score)' : 'var(--primary)',
              color: 'var(--on-bright)',
              fontFamily: 'var(--font-display)',
              fontSize: '15px',
              whiteSpace: 'nowrap',
              cursor: isDisabled ? 'not-allowed' : 'pointer',
              opacity: isDisabled ? 0.55 : 1,
            }}
          >
            <Lightning size={18} weight="fill" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {pullCooldownMs > 0 && (
        <div style={{ fontSize: '13px', color: 'var(--text-muted)', textAlign: 'center' }}>
          Cooldown : {(pullCooldownMs / 1000).toFixed(1)}s
        </div>
      )}
    </div>
  );
}
