import { useCallback, useState } from 'react';

type IdentityStore = 'localStorage' | 'sessionStorage';

const STORAGE_KEY = 'ytsg_identity_v1';
const MAX_USERNAME_LENGTH = 24;
const MAX_AVATAR_SEED_LENGTH = 64;

const ARCADE_PREFIXES = [
  'Pixel',
  'Turbo',
  'Neon',
  'Comete',
  'Blitz',
  'Laser',
  'Nova',
  'Rocket',
  'Flash',
  'Cosmo',
  'Nitro',
  'Volt',
] as const;

export interface PlayerIdentity {
  sessionId: string;
  username: string;
  avatarSeed: string;
}

export interface UsePlayerIdentityResult {
  identity: PlayerIdentity;
  updateIdentity: (username: string, avatarSeed?: string) => void;
  regenerate: () => void;
}

function generateHexToken(byteLength: number): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(byteLength);
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  let fallback = '';
  while (fallback.length < byteLength * 2) {
    fallback += Math.floor(Math.random() * 0x100000000)
      .toString(16)
      .padStart(8, '0');
  }
  return fallback.slice(0, byteLength * 2);
}

function generateSessionId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID().replace(/-/g, '');
  }
  return generateHexToken(16);
}

function generateDefaultUsername(): string {
  const prefix =
    ARCADE_PREFIXES[Math.floor(Math.random() * ARCADE_PREFIXES.length)] ?? 'Joueur';
  const suffix = Math.floor(10 + Math.random() * 90);
  return `${prefix}${suffix}`;
}

function generateAvatarSeed(): string {
  return generateHexToken(8);
}

function sanitizeUsername(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_USERNAME_LENGTH);
}

function sanitizeAvatarSeed(raw: string): string {
  return raw.trim().slice(0, MAX_AVATAR_SEED_LENGTH);
}

function createFreshIdentity(): PlayerIdentity {
  return {
    sessionId: generateSessionId(),
    username: generateDefaultUsername(),
    avatarSeed: generateAvatarSeed(),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function saveIdentityToStorage(identity: PlayerIdentity, store: IdentityStore): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window[store].setItem(STORAGE_KEY, JSON.stringify(identity));
  } catch {
    // Ignore storage failures (private mode / quota exceeded)
  }
}

function loadIdentityFromStorage(store: IdentityStore): PlayerIdentity {
  if (typeof window !== 'undefined') {
    try {
      const raw = window[store].getItem(STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isRecord(parsed)) {
          const rawSessionId = parsed['sessionId'];
          const rawUsername = parsed['username'];
          const rawAvatarSeed = parsed['avatarSeed'];
          if (typeof rawSessionId === 'string' && typeof rawUsername === 'string') {
            const sessionId = rawSessionId.trim().slice(0, 64);
            const username = sanitizeUsername(rawUsername);
            const avatarSeed =
              typeof rawAvatarSeed === 'string'
                ? sanitizeAvatarSeed(rawAvatarSeed)
                : '';
            if (sessionId && username) {
              return {
                sessionId,
                username,
                avatarSeed: avatarSeed || generateAvatarSeed(),
              };
            }
          }
        }
      }
    } catch {
      // Ignore malformed stored identity and fall back to fresh identity
    }
  }

  const fresh = createFreshIdentity();
  saveIdentityToStorage(fresh, store);
  return fresh;
}

export function usePlayerIdentity(store: IdentityStore = 'localStorage'): UsePlayerIdentityResult {
  const [identity, setIdentity] = useState<PlayerIdentity>(() =>
    loadIdentityFromStorage(store),
  );

  const updateIdentity = useCallback((username: string, avatarSeed?: string) => {
    setIdentity((prev) => {
      const nextUsername = sanitizeUsername(username) || prev.username;
      const nextAvatarSeed =
        avatarSeed !== undefined
          ? sanitizeAvatarSeed(avatarSeed) || prev.avatarSeed
          : prev.avatarSeed;

      if (nextUsername === prev.username && nextAvatarSeed === prev.avatarSeed) {
        return prev;
      }

      const next: PlayerIdentity = {
        sessionId: prev.sessionId,
        username: nextUsername,
        avatarSeed: nextAvatarSeed,
      };
      saveIdentityToStorage(next, store);
      return next;
    });
  }, [store]);

  const regenerate = useCallback(() => {
    const next = createFreshIdentity();
    saveIdentityToStorage(next, store);
    setIdentity(next);
  }, [store]);

  return { identity, updateIdentity, regenerate };
}
