import { randomInt, randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';

export const EVENT_LIFETIME_MS = 30_000;
const MAX_EVENTS = 128;

/** The server owns identity, colours, event order, timestamps and random parameters. */
export function createEventHub() {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  const roomId = randomUUID();
  const epoch = Date.now();
  const peers = new Map();
  let events = [];
  let sequence = 0;
  const send = (ws, message) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 1024 * 1024) { ws.close(1013, 'Client too slow'); return; }
    ws.send(JSON.stringify(message));
  };
  const prune = () => { const cutoff = Date.now() - EVENT_LIFETIME_MS; events = events.filter(event => event.at > cutoff); };
  const presence = () => [...peers.values()].map(peer => peer.client);
  const broadcast = message => { for (const ws of peers.keys()) send(ws, message); };
  const snapshot = () => { prune(); return { roomId, epoch, sequence, serverTime: Date.now(), events, peers: presence() }; };

  wss.on('connection', (ws, request) => {
    const role = new URL(request.url, 'http://localhost').searchParams.get('role') === 'headless' ? 'headless' : 'web';
    const hue = randomInt(360);
    // HSL -> RGB, stored once on the server. Clients never choose an event's colour.
    const channel = n => { const k = (n + hue / 30) % 12; return Math.round(255 * (0.63 - 0.7 * 0.37 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    const color = '#' + [channel(0), channel(8), channel(4)].map(value => value.toString(16).padStart(2, '0')).join('');
    const client = { id: randomUUID(), color, role };
    const peer = { client, alive: true, count: 0, window: Date.now(), requests: new Map() };
    peers.set(ws, peer);
    send(ws, { type: 'welcome', client, ...snapshot() });
    broadcast({ type: 'presence', peers: presence() });
    ws.on('pong', () => { peer.alive = true; });
    ws.on('error', () => {});
    ws.on('close', () => { peers.delete(ws); broadcast({ type: 'presence', peers: presence() }); });
    ws.on('message', (data, binary) => {
      if (Date.now() - peer.window > 1000) { peer.window = Date.now(); peer.count = 0; }
      if (++peer.count > 20) { send(ws, { type: 'error', message: 'Trop d’événements : attendez une seconde.' }); return; }
      let message;
      try { if (binary) throw new Error(); message = JSON.parse(data.toString()); } catch { send(ws, { type: 'error', message: 'Message invalide.' }); return; }
      if (message?.type === 'ping' && Number.isFinite(message.sentAt)) { send(ws, { type: 'pong', sentAt: message.sentAt, serverTime: Date.now() }); return; }
      if (message?.type === 'snapshot') { send(ws, { type: 'snapshot', ...snapshot() }); return; }
      if (message?.type !== 'emit' || !['ball', 'drop', 'win', 'clear'].includes(message.event) || typeof message.requestId !== 'string' || message.requestId.length > 64) {
        send(ws, { type: 'error', message: 'Événement invalide.' }); return;
      }
      if (peer.requests.has(message.requestId)) { send(ws, { type: 'ack', sequence: peer.requests.get(message.requestId) }); return; }
      const event = { id: randomUUID(), sequence: ++sequence, type: message.event, at: Date.now() + 120,
        clientId: client.id, color: client.color,
        x: (randomInt(1001) / 1000 - 0.5) * 4, z: (randomInt(1001) / 1000 - 0.5) * 2,
        phase: randomInt(10000) / 10000 * Math.PI * 2 };
      prune();
      if (event.type === 'clear') events = [];
      else events = [...events, event].slice(-MAX_EVENTS);
      peer.requests.set(message.requestId, event.sequence);
      if (peer.requests.size > 64) peer.requests.delete(peer.requests.keys().next().value);
      broadcast({ type: 'event', roomId, event });
    });
  });
  const heartbeat = setInterval(() => {
    prune();
    for (const [ws, peer] of peers) {
      if (!peer.alive) { ws.terminate(); continue; }
      peer.alive = false; ws.ping();
    }
  }, 15000);
  heartbeat.unref();
  return { wss, snapshot, close() { clearInterval(heartbeat); for (const ws of peers.keys()) ws.terminate(); wss.close(); } };
}
