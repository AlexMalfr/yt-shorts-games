import { Robot } from '@phosphor-icons/react';
import type { MeState, TeamSnapshot, TeamsPayload } from '../../sdk/types';
import { PlayerAvatar } from '../sdk/PlayerAvatar';
import styles from './PlayerRoster.module.css';

function Side({ team, me }: { team: TeamSnapshot; me: MeState | undefined }) {
  const members = [...team.members_preview];
  if (me?.team === team.id && me.pawn_id && !members.some((p) => p.player_key === me.pawn_id)) {
    members.push({
      player_key: me.pawn_id,
      platform: 'web',
      username: me.username,
      avatar_seed: me.avatar_seed ?? me.username,
      avatar_url: null,
      team: me.team,
    });
  }
  const rank = (p: (typeof members)[number]) =>
    p.player_key === me?.pawn_id ? 0 : p.platform === 'bot' ? 2 : 1;
  members.sort((a, b) => rank(a) - rank(b));
  return (
    <div className={styles[team.id]}>
      <h2>
        {team.name} <strong>{team.count}</strong>
      </h2>
      <ul aria-label={team.name}>
        {members.map((player, i) => {
          const mine = player.player_key === me?.pawn_id;
          const bot = player.platform === 'bot';
          const label = player.username + (mine ? ' (toi)' : bot ? ' (bot)' : '');
          return (
            <li
              key={player.player_key}
              aria-label={label}
              title={label}
              aria-current={mine || undefined}
              style={{ animationDelay: `${-(i * 0.81 + (team.id === 'team_b' ? 1.4 : 0))}s` }}
            >
              <PlayerAvatar player={player} size={34} />
              {bot && <Robot aria-hidden size={14} weight="fill" />}
            </li>
          );
        })}
        {team.count > members.length && <li>+{team.count - members.length}</li>}
      </ul>
    </div>
  );
}

export function PlayerRoster({ teams, me }: { teams: TeamsPayload; me: MeState | undefined }) {
  if (!teams.team_a.count && !teams.team_b.count) return null;
  return (
    <section className={styles['roster']} aria-label="Joueurs de la manche">
      <Side team={teams.team_a} me={me} />
      <Side team={teams.team_b} me={me} />
    </section>
  );
}
