import { useState } from 'react';
import {
  getAvatarColor,
  getAvatarInitials,
  type AvatarPlayer,
} from '../../sdk/canvas';
import styles from './PlayerAvatar.module.css';

export interface PlayerAvatarProps {
  player: AvatarPlayer;
  size?: number | undefined;
  showTeamRing?: boolean | undefined;
  className?: string | undefined;
}

export function PlayerAvatar({
  player,
  size = 40,
  showTeamRing = true,
  className,
}: PlayerAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const avatarUrl = player.avatar_url ?? null;
  const showImage = Boolean(avatarUrl) && failedUrl !== avatarUrl;
  const seed = player.avatar_seed || player.player_key || player.username;
  const palette = getAvatarColor(seed);
  const initials = getAvatarInitials(player.username);

  const ringClass =
    showTeamRing && player.team === 'team_a'
      ? styles['teamA']
      : showTeamRing && player.team === 'team_b'
        ? styles['teamB']
        : undefined;

  const classes = [styles['avatar'], ringClass, className].filter(Boolean).join(' ');

  return (
    <span
      className={classes}
      style={{ width: size, height: size }}
      aria-label={player.username}
      title={player.username}
    >
      {showImage && avatarUrl ? (
        <img
          className={styles['img']}
          src={avatarUrl}
          alt={player.username}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(avatarUrl)}
        />
      ) : (
        <svg
          className={styles['fallback']}
          viewBox="0 0 100 100"
          role="img"
          aria-label={player.username}
        >
          <rect width="100" height="100" fill={palette.bg} />
          <circle cx="50" cy="26" r="44" fill="rgba(255, 255, 255, 0.16)" />
          <text
            x="50"
            y="53"
            fill={palette.fg}
            fontFamily="var(--font-body)"
            fontWeight="800"
            fontSize="40"
            textAnchor="middle"
            dominantBaseline="central"
          >
            {initials}
          </text>
        </svg>
      )}
    </span>
  );
}
