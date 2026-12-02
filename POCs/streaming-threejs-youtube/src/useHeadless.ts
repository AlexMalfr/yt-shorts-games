import { useCallback, useEffect, useState } from 'react';
import type { Destination, Profile } from './useBroadcast';

type YouTubeState = { configured: boolean; connected: boolean; error: string; checkedAt: number;
  channel?: { id: string; title: string; handle: string }; policy: { enableDvr: boolean; latencyPreference: string };
  broadcast?: { id: string; title: string; status: string; privacy: string; settingsVerified: boolean; watchUrl: string; embedEnabled?: boolean };
  ingest?: { status: string; health: string } };
type HeadlessState = { state: string; busy: boolean; configured: boolean; mode: 'record' | 'live'; profile: Profile;
  frames: number; renderedFrames: number; bytes: number; seconds: number; files: string[]; error: string; watchUrl?: string; sceneVolume?: number;
  room?: { connected: boolean; clientId?: string; color?: string; sequence: number; clients: number; ballIds: string[] };
  youtube?: YouTubeState; youtubeManaged?: boolean };
const initial: HeadlessState = { state: 'idle', busy: false, configured: false, mode: 'record', profile: '720p', frames: 0, renderedFrames: 0, bytes: 0, seconds: 0, files: [], error: '' };

export function useHeadless() {
  const [state, setState] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const refresh = useCallback(async () => {
    const response = await fetch('/api/headless');
    if (!response.ok) throw new Error('Contrôle headless indisponible : redémarrez npm run dev.');
    const result: HeadlessState = await response.json();
    setState(result);
    setConnectionError('');
    return result;
  }, []);
  useEffect(() => {
    let alive = true;
    const poll = () => { if (alive && !document.hidden) void refresh().catch(() => {
      if (alive) setConnectionError('Serveur de contrôle inaccessible : état du live non actualisé.');
    }); };
    poll();
    const timer = setInterval(poll, 1000);
    document.addEventListener('visibilitychange', poll);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [refresh]);
  const request = useCallback(async (action: string, body: unknown) => {
    setPending(true); setError('');
    try {
      const response = await fetch(`/api/headless/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Commande serveur refusée.');
      await refresh();
    } catch (error) { setError(error instanceof Error ? error.message : 'Relais inaccessible.'); }
    finally { setPending(false); }
  }, [refresh]);
  return { ...state, state: connectionError ? 'offline' : state.state, pending, error: error || connectionError || state.error,
    start: (mode: 'record' | 'live', profile: Profile, useSaved: boolean, target: Destination, useYouTubeAPI = false) => request('start', { mode, profile, useSaved, useYouTubeAPI, target: useSaved || useYouTubeAPI ? undefined : target }),
    stop: () => request('stop', {}),
    effect: (effect: 'ball' | 'drop' | 'win' | 'clear') => request('command', { type: 'effect', effect }),
    volume: (value: number) => request('command', { type: 'volume', value }),
  };
}
