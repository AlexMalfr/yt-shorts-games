import { useCallback, useEffect, useRef, useState } from 'react';

export type EventType = 'ball' | 'drop' | 'win' | 'clear';
export type RoomClient = { id: string; color: string; role: 'web' | 'headless' };
export type RoomEvent = { id: string; sequence: number; type: EventType; at: number; clientId: string; color: string; x: number; z: number; phase: number };
export type Room = { connected: boolean; client?: RoomClient; peers: RoomClient[]; events: RoomEvent[]; sequence: number; epoch: number; roomId: string; error: string; now: () => number; send: (type: EventType) => boolean };

export function useRoom(role: RoomClient['role'] = 'web', serverUrl?: string): Room {
  const [state, setState] = useState<Omit<Room, 'now' | 'send'>>({ connected: false, peers: [], events: [], sequence: 0, epoch: 0, roomId: '', error: '' });
  const socket = useRef<WebSocket | null>(null);
  const clock = useRef({ offset: 0, bestRtt: Infinity });
  const sequence = useRef(0);
  const now = useCallback(() => Date.now() + clock.current.offset, []);
  useEffect(() => {
    let closed = false;
    let reconnect: ReturnType<typeof setTimeout>;
    let retries = 0;
    const connect = () => {
      const url = new URL(serverUrl || `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/events`);
      url.searchParams.set('role', role);
      const ws = new WebSocket(url);
      socket.current = ws;
      const ping = () => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping', sentAt: Date.now() })); };
      ws.onopen = () => { retries = 0; ping(); };
      ws.onmessage = message => {
        if (closed) return;
        let data;
        try { data = JSON.parse(message.data); } catch { return; }
        if (data.type === 'welcome' || data.type === 'snapshot') {
          sequence.current = data.sequence;
          if (data.type === 'welcome') { clock.current.offset = data.serverTime - Date.now(); clock.current.bestRtt = Infinity; ping(); }
          setState(previous => ({ ...previous, connected: true, client: data.client || previous.client, peers: data.peers,
            events: data.events, epoch: data.epoch, sequence: data.sequence, roomId: data.roomId, error: '' }));
        }
        if (data.type === 'presence') setState(previous => ({ ...previous, peers: data.peers }));
        if (data.type === 'event') {
          if (data.event.sequence <= sequence.current) return;
          if (data.event.sequence !== sequence.current + 1) { ws.send(JSON.stringify({ type: 'snapshot' })); return; }
          sequence.current = data.event.sequence;
          setState(previous => ({ ...previous, sequence: data.event.sequence,
            events: data.event.type === 'clear' ? [] : [...previous.events, data.event].slice(-128) }));
        }
        if (data.type === 'pong') {
          const received = Date.now();
          const rtt = received - data.sentAt;
          if (rtt <= clock.current.bestRtt * 1.5) {
            clock.current.offset = data.serverTime - (received + data.sentAt) / 2;
            clock.current.bestRtt = Math.min(clock.current.bestRtt, rtt);
          }
        }
        if (data.type === 'error') setState(previous => ({ ...previous, error: data.message }));
      };
      ws.onerror = () => {};
      ws.onclose = () => {
        if (closed) return;
        setState(previous => ({ ...previous, connected: false }));
        reconnect = setTimeout(connect, Math.min(5000, 500 * 2 ** retries++));
      };
    };
    connect();
    const pingTimer = setInterval(() => {
      if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: 'ping', sentAt: Date.now() }));
    }, 10000);
    const prune = setInterval(() => setState(previous => {
      const cutoff = now() - 30000;
      return previous.events.some(event => event.at <= cutoff) ? { ...previous, events: previous.events.filter(event => event.at > cutoff) } : previous;
    }), 1000);
    return () => { closed = true; clearTimeout(reconnect); clearInterval(pingTimer); clearInterval(prune); socket.current?.close(); socket.current = null; };
  }, [role, serverUrl, now]);
  const send = useCallback((type: EventType) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    socket.current.send(JSON.stringify({ type: 'emit', event: type, requestId: crypto.randomUUID() }));
    return true;
  }, []);
  return { ...state, now, send };
}
