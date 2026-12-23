import { useEffect, useState, type FormEvent } from 'react';
import { Check, Shuffle, X } from '@phosphor-icons/react';
import type { TeamId } from '../../sdk/types';
import { portraitOptions } from '../../sdk/portraits';
import { PlayerAvatar } from '../sdk/PlayerAvatar';
import styles from './IdentityModal.module.css';

const MAX_USERNAME_LENGTH = 24;

export interface IdentityModalProps {
  isOpen: boolean;
  initialUsername: string;
  initialAvatarSeed: string;
  team?: TeamId | null | undefined;
  onSave: (username: string, avatarSeed: string) => void;
  onClose: () => void;
}

function createRandomSeed(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  return Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
}

export function IdentityModal({
  isOpen,
  initialUsername,
  initialAvatarSeed,
  team,
  onSave,
  onClose,
}: IdentityModalProps) {
  if (!isOpen) {
    return null;
  }

  return (
    <IdentityModalContent
      initialUsername={initialUsername}
      initialAvatarSeed={initialAvatarSeed}
      team={team}
      onSave={onSave}
      onClose={onClose}
    />
  );
}

function IdentityModalContent({
  initialUsername,
  initialAvatarSeed,
  team,
  onSave,
  onClose,
}: Omit<IdentityModalProps, 'isOpen'>) {
  const [username, setUsername] = useState(initialUsername);
  const [avatarSeed, setAvatarSeed] = useState(initialAvatarSeed);
  const [options, setOptions] = useState(() => portraitOptions(initialAvatarSeed));

  function shuffle() {
    const seed = createRandomSeed();
    setOptions(portraitOptions(seed));
    setAvatarSeed(seed);
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const sanitized = username.replace(/\s+/g, ' ').trim().slice(0, MAX_USERNAME_LENGTH);
  const isValid = sanitized.length > 0;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isValid) {
      return;
    }
    onSave(sanitized, avatarSeed);
    onClose();
  };

  return (
    <dialog open className={styles['backdrop']} aria-labelledby="identity-modal-title">
      <button
        type="button"
        className={styles['backdropDismiss']}
        aria-label="Fermer la fenêtre"
        tabIndex={-1}
        onClick={onClose}
      />
      <div className={styles['modal']}>
        <div className={styles['header']}>
          <h2 id="identity-modal-title" className={styles['title']}>
            TON PROFIL JOUEUR
          </h2>
          <button
            type="button"
            className={styles['closeBtn']}
            onClick={onClose}
            aria-label="Fermer"
          >
            <X size={20} weight="bold" />
          </button>
        </div>

        <form className={styles['form']} onSubmit={handleSubmit}>
          <div className={styles['previewRow']}>
            <PlayerAvatar
              player={{
                username: sanitized || 'Joueur',
                avatar_seed: avatarSeed,
                team: team ?? null,
              }}
              size={76}
            />
            <div className={styles['previewMeta']}>
              <span className={styles['previewName']}>{sanitized || 'Joueur'}</span>
            </div>
          </div>

          <div className={styles['field']}>
            <label htmlFor="identity-username" className={styles['labelRow']}>
              <span>Pseudo</span>
              <span className={styles['counter']}>
                {username.length}/{MAX_USERNAME_LENGTH}
              </span>
            </label>
            <input
              id="identity-username"
              type="text"
              className={styles['input']}
              value={username}
              maxLength={MAX_USERNAME_LENGTH}
              placeholder="Ton pseudo arcade..."
              autoFocus
              onChange={(event) => setUsername(event.target.value)}
            />
            {!isValid ? (
              <p className={styles['errorText']}>
                Entre un pseudo (1 à {MAX_USERNAME_LENGTH} caractères).
              </p>
            ) : null}
          </div>

          <div className={styles['field']}>
            <div className={styles['labelRow']}>
              <span>Ton pion</span>
              <button type="button" className={styles['shuffleBtn']} onClick={shuffle}>
                <Shuffle size={18} weight="bold" />
                Mélanger
              </button>
            </div>
            <div className={styles['seedActions']}>
              {options.map(({ seed, label }) => (
                <button
                  key={seed}
                  type="button"
                  className={styles['presetBtn']}
                  aria-label={label}
                  title={label}
                  aria-pressed={avatarSeed === seed}
                  onClick={() => setAvatarSeed(seed)}
                >
                  <PlayerAvatar
                    player={{ username: label, avatar_seed: seed }}
                    size={50}
                    showTeamRing={false}
                  />
                </button>
              ))}
            </div>
          </div>

          <div className={styles['footer']}>
            <button type="button" className={styles['cancelBtn']} onClick={onClose}>
              Annuler
            </button>
            <button type="submit" className={styles['saveBtn']} disabled={!isValid}>
              <Check size={18} weight="bold" />
              <span>Enregistrer</span>
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
