import { useState } from 'react';
import {
  ChatCircleDots,
  GameController,
  HandWaving,
  TiktokLogo,
  YoutubeLogo,
} from '@phosphor-icons/react';
import type { FeedItem } from '../../sdk/types';
import { PlayerAvatar } from '../sdk/PlayerAvatar';
import styles from './LiveChat.module.css';

export function LiveChat({ feed, expanded = false }: { feed: FeedItem[]; expanded?: boolean }) {
  const [all, setAll] = useState(expanded);
  const items = all ? feed : feed.filter((item) => !item.is_command);
  return (
    <section className={styles['chat']} data-expanded={expanded} aria-label="Chat du live">
      <header className={styles['heading']}>
        <h2>
          <ChatCircleDots aria-hidden weight="fill" size={20} /> Chat
        </h2>
        <div className={styles['tabs']}>
          <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>
            Discussions
          </button>
          <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
            Tout
          </button>
        </div>
      </header>
      <div className={styles['viewport']} key={all ? 'all' : 'chat'}>
        <ol role="log" aria-label={all ? 'Discussions et commandes' : 'Discussions'}>
          {items.map((item) => (
            <li key={item.seq} className={styles['message']}>
              <PlayerAvatar player={item} size={26} showTeamRing={false} />
              <div>
                {item.platform === 'youtube' && <YoutubeLogo aria-label="YouTube" weight="fill" />}
                {item.platform === 'tiktok' && <TiktokLogo aria-label="TikTok" weight="fill" />}
                <bdi className={styles['name']}>{item.username}</bdi>{' '}
                {item.is_join ? (
                  <span className={styles['join']}>
                    {item.text} <HandWaving weight="fill" aria-hidden />
                  </span>
                ) : item.is_command ? (
                  <span className={styles['command']}>
                    <GameController weight="fill" aria-label="Commande" /> {item.text}
                  </span>
                ) : (
                  <bdi>{item.text}</bdi>
                )}
              </div>
            </li>
          ))}
        </ol>
        {!items.length && <p>Aucun message pour le moment.</p>}
      </div>
    </section>
  );
}
