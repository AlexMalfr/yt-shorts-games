import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActionFeedbackPayload, StateUpdatePayload } from '../sdk/types';
import type { PlayerIdentity } from './usePlayerIdentity';

const MIN_RECONNECT_DELAY_MS = 500;
const MAX_RECONNECT_DELAY_MS = 5000;
const MAX_CHAT_TEXT_LENGTH = 200;

export type GameSocketMode = 'stream' | 'play';

export interface UseGameSocketResult {
  state: StateUpdatePayload | null;
  connected: boolean;
  lastFeedback: ActionFeedbackPayload | null;
  sendChat: (text: string) => void;
  sendReady: () => void;
  sendProfileUpdate: (username: string, avatarSeed: string) => void;
}

function buildSocketUrl(mode: GameSocketMode): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}/ws/${mode}`;
}

function isServerMessage(
  value: unknown,
): value is StateUpdatePayload | ActionFeedbackPayload {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const msgType = (value as { type?: unknown }).type;
  return msgType === 'state_update' || msgType === 'action_feedback';
}

export function useGameSocket(
  mode: GameSocketMode,
  identity?: PlayerIdentity,
): UseGameSocketResult {
  const [state, setState] = useState<StateUpdatePayload | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<ActionFeedbackPayload | null>(null);

  useEffect(() => {
    if (!lastFeedback) return;
    const timeout = window.setTimeout(() => setLastFeedback(null), 2000);
    return () => window.clearTimeout(timeout);
  }, [lastFeedback]);

  const wsRef = useRef<WebSocket | null>(null);
  const modeRef = useRef<GameSocketMode>(mode);
  const identityRef = useRef<PlayerIdentity | undefined>(identity);

  useEffect(() => {
    modeRef.current = mode;
    identityRef.current = identity;
  }, [mode, identity]);

  const sessionId = identity?.sessionId ?? null;

  useEffect(() => {
    if (mode === 'play' && !sessionId) {
      return undefined;
    }

    let disposed = false;
    let retryCount = 0;
    let reconnectTimer: number | null = null;

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = () => {
      if (disposed) {
        return;
      }

      const ws = new WebSocket(buildSocketUrl(mode));
      wsRef.current = ws;

      ws.addEventListener('open', () => {
        if (disposed) {
          ws.close();
          return;
        }
        retryCount = 0;
        setConnected(true);

        if (mode === 'play') {
          const currentIdentity = identityRef.current;
          if (currentIdentity) {
            ws.send(
              JSON.stringify({
                type: 'hello',
                session_id: currentIdentity.sessionId,
                username: currentIdentity.username,
                avatar_seed: currentIdentity.avatarSeed,
              }),
            );
          }
        }
      });

      ws.addEventListener('message', (event: MessageEvent<unknown>) => {
        if (disposed || typeof event.data !== 'string') {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!isServerMessage(parsed)) {
          return;
        }
        if (parsed.type === 'state_update') {
          setState(parsed);
        } else {
          setLastFeedback(parsed);
        }
      });

      ws.addEventListener('error', () => {
        // Close handler manages reconnect scheduling
      });

      ws.addEventListener('close', () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (disposed) {
          return;
        }
        setConnected(false);
        const delay = Math.min(
          MAX_RECONNECT_DELAY_MS,
          MIN_RECONNECT_DELAY_MS * 2 ** retryCount,
        );
        retryCount += 1;
        clearReconnectTimer();
        reconnectTimer = window.setTimeout(connect, delay);
      });
    };

    connect();

    return () => {
      disposed = true;
      clearReconnectTimer();
      setConnected(false);
      const activeWs = wsRef.current;
      wsRef.current = null;
      if (activeWs) {
        activeWs.close();
      }
    };
  }, [mode, sessionId]);

  const sendPayload = useCallback((payload: Record<string, unknown>) => {
    if (modeRef.current !== 'play') {
      return;
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return;
    }
    ws.send(JSON.stringify(payload));
  }, []);

  const sendChat = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }
      setLastFeedback(null);
      sendPayload({
        type: 'chat',
        text: trimmed.slice(0, MAX_CHAT_TEXT_LENGTH),
      });
    },
    [sendPayload],
  );

  const sendReady = useCallback(() => {
    sendPayload({ type: 'ready' });
  }, [sendPayload]);

  const sendProfileUpdate = useCallback(
    (username: string, avatarSeed: string) => {
      sendPayload({
        type: 'update_profile',
        username,
        avatar_seed: avatarSeed,
      });
    },
    [sendPayload],
  );

  return {
    state,
    connected,
    lastFeedback,
    sendChat,
    sendReady,
    sendProfileUpdate,
  };
}
