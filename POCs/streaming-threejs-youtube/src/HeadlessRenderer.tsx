import { useEffect, useRef } from 'react';
import Scene from './Scene';
import { audio } from './audio';
import { profiles, useBroadcast, type Destination, type Profile } from './useBroadcast';
import { useRoom, type EventType } from './useRoom';

type Config = { mode: 'record' | 'live'; targets: Destination[] };
type Stats = {
  ready: boolean; status: string; error: string; framesRendered: number;
  bytes: number; targets: Record<string, { state: string; frames?: number; message?: string }>;
  files: string[];
  room: { connected: boolean; clientId?: string; color?: string; sequence: number; clients: number; ballIds: string[] };
};
declare global {
  interface Window {
    pocRenderer?: { start: (config: Config) => Promise<void>; stop: () => void; effect: (type: EventType) => void; volume: (value: number) => void; stats: () => Stats };
  }
}

/** Same scene and capture pipeline; no controls, no dependency on a focused window. */
export default function HeadlessRenderer() {
  const requested = new URLSearchParams(location.search).get('profile');
  const profile: Profile = requested === '1080p' ? '1080p' : '720p';
  const p = profiles[profile];
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const frames = useRef(0);
  const room = useRoom('headless', new URLSearchParams(location.search).get('events') || undefined);
  const broadcast = useBroadcast({ stopWhenHidden: false });
  useEffect(() => {
    window.pocRenderer = {
      start: async config => {
        audio.setMonitor(false);
        if (!canvas.current) throw new Error('Canvas pas encore prêt.');
        await broadcast.start(canvas.current, profile, config.mode, config.targets);
      },
      stop: broadcast.stop,
      effect: type => { room.send(type); },
      volume: value => audio.setSceneVolume(value),
      stats: () => ({ ready: Boolean(canvas.current && frames.current > 1 && room.connected), status: broadcast.status,
        error: broadcast.error, framesRendered: frames.current, bytes: broadcast.bytes,
        targets: broadcast.targets, files: broadcast.files, room: { connected: room.connected, clientId: room.client?.id, color: room.client?.color, sequence: room.sequence, clients: room.peers.length, ballIds: room.events.filter(event => event.type === 'ball').map(event => event.id) } }),
    };
    return () => { delete window.pocRenderer; };
  }, [broadcast.start, broadcast.stop, broadcast.status, broadcast.error, broadcast.bytes, broadcast.targets, broadcast.files, profile, room]);
  return <div style={{ width: p.width, height: p.height }}><Scene profile={profile} room={room} onCanvas={element => { canvas.current = element; }} onFrame={() => { frames.current++; }} /></div>;
}
