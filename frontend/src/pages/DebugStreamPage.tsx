import { useRef, useState, type FormEvent } from 'react';
import {
  ArrowSquareOut,
  CheckCircle,
  PaperPlaneRight,
  PencilSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import { IdentityModal } from '../components/play/IdentityModal';
import { LiveChat } from '../components/play/LiveChat';
import { PlayerAvatar } from '../components/sdk/PlayerAvatar';
import { useGameSocket } from '../hooks/useGameSocket';
import { usePlayerIdentity } from '../hooks/usePlayerIdentity';
import StreamPage from './StreamPage';
import styles from './DebugStreamPage.module.css';

const errors: Record<string, string> = {
  already_voted: 'Déjà voté',
  vote_closed: 'Vote terminé',
  race_closed: 'Course déjà lancée',
  rate_limited: 'Envoi trop rapide',
  cooldown: 'Patiente un instant',
  forbidden_content: 'Message filtré',
  blocked: 'Passage bloqué',
};

export default function DebugStreamPage() {
  // A separate session per tab allows testing both teams without changing /play.
  const { identity, updateIdentity } = usePlayerIdentity('sessionStorage');
  const { state, connected, sendChat, sendProfileUpdate, lastFeedback } = useGameSocket(
    'play',
    identity,
  );
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [sent, setSent] = useState('');
  const team = state?.me?.team;
  const reason = lastFeedback?.reason;
  // Ordinary conversation reaches the feed but is not a game action.
  const error =
    reason && reason !== 'unmatched' && reason !== 'ignored_in_phase' && !lastFeedback?.accepted
      ? (errors[reason] ?? reason)
      : null;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const message = text.trim();
    if (!connected || !message) return;
    sendChat(message);
    setSent(message);
    setText('');
    input.current?.focus();
  }

  return (
    <div className={styles['page']}>
      <StreamPage />
      <aside className={styles['panel']} aria-label="Simulation de chat">
        <header className={styles['header']}>
          <span data-connected={connected}>{connected ? 'Test local' : 'Reconnexion…'}</span>
          <a
            href="/stream"
            target="_blank"
            rel="noopener noreferrer"
            title="Voir le flux seul"
            aria-label="Voir le flux seul (nouvel onglet)"
          >
            <ArrowSquareOut size={22} weight="bold" />
          </a>
        </header>
        <LiveChat expanded feed={state?.recent_feed ?? []} />
        <form className={styles['composer']} onSubmit={submit}>
          <div className={styles['status']}>
            <button
              type="button"
              className={styles['identity']}
              onClick={() => setEditing(true)}
              title="Modifier ton profil de test"
            >
              <PlayerAvatar
                player={{
                  username: identity.username,
                  avatar_seed: identity.avatarSeed,
                  team: team ?? null,
                }}
                size={28}
              />
              <bdi>{identity.username}</bdi>
              <PencilSimple size={15} weight="bold" aria-hidden />
            </button>
            <output className={styles['receipt']} data-error={Boolean(error)}>
              {error ? (
                <>
                  <WarningCircle aria-hidden weight="fill" size={18} />
                  {error}
                </>
              ) : lastFeedback?.accepted && sent ? (
                <>
                  <CheckCircle aria-hidden weight="fill" size={18} />
                  <bdi>{sent}</bdi>
                </>
              ) : (
                team && state?.teams?.[team].name
              )}
            </output>
          </div>
          <div className={styles['entry']}>
            <input
              ref={input}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Message ou commande…"
              aria-label="Message ou commande"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="send"
              maxLength={200}
            />
            <button type="submit" disabled={!connected || !text.trim()} aria-label="Envoyer">
              <PaperPlaneRight size={22} weight="fill" aria-hidden />
            </button>
          </div>
        </form>
      </aside>
      <IdentityModal
        isOpen={editing}
        initialUsername={identity.username}
        initialAvatarSeed={identity.avatarSeed}
        team={team ?? null}
        onClose={() => setEditing(false)}
        onSave={(name, seed) => {
          updateIdentity(name, seed);
          sendProfileUpdate(name, seed);
        }}
      />
    </div>
  );
}
