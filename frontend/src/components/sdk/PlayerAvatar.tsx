import { useState } from 'react';
import { portraitUrl } from '../../sdk/portraits';
import { playerPortrait, type AvatarPlayer } from '../../sdk/canvas';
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

  const avatarUrl = player.platform !== 'bot' ? player.avatar_url : null;
  const showImage = avatarUrl && failedUrl !== avatarUrl;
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
      <img
        className={styles['img']}
        src={showImage ? avatarUrl : portraitUrl(playerPortrait(player))}
        alt={player.username}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={showImage ? () => setFailedUrl(avatarUrl) : undefined}
      />
    </span>
  );
}
