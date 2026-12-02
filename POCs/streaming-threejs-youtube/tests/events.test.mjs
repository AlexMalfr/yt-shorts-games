import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { WebSocket } from 'ws';
import { createEventHub } from '../server/events.mjs';

test('web and headless clients share authoritative coloured events, snapshots and resets', async () => {
  const hub = createEventHub();
  const server = createServer();
  server.on('upgrade', (request, socket, head) => hub.wss.handleUpgrade(request, socket, head, ws => hub.wss.emit('connection', ws, request)));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = `ws://127.0.0.1:${server.address().port}/events`;
  const clients = [];
  async function connect(role = 'web') {
    const ws = new WebSocket(`${address}?role=${role}`);
    const queue = [];
    const waiters = [];
    const client = { ws, next(type) {
      const index = queue.findIndex(message => message.type === type);
      if (index >= 0) return Promise.resolve(queue.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { type, resolve: message => { clearTimeout(waiter.timer); resolve(message); } };
        waiter.timer = setTimeout(() => reject(new Error(`Missing ${type}`)), 3000);
        waiters.push(waiter);
      });
    }, send(message) { ws.send(JSON.stringify(message)); } };
    ws.on('message', data => {
      const message = JSON.parse(data);
      const index = waiters.findIndex(waiter => waiter.type === message.type);
      if (index >= 0) waiters.splice(index, 1)[0].resolve(message); else queue.push(message);
    });
    ws.on('error', () => {});
    clients.push(client);
    client.welcome = await client.next('welcome');
    return client;
  }
  try {
    const a = await connect();
    const b = await connect();
    const renderer = await connect('headless');
    assert.equal(new Set(clients.map(client => client.welcome.client.id)).size, 3);
    assert.equal(renderer.welcome.client.role, 'headless');
    for (const client of clients) assert.match(client.welcome.client.color, /^#[0-9a-f]{6}$/);
    a.send({ type: 'emit', event: 'ball', requestId: 'first-ball', color: '#000000', clientId: 'spoofed' });
    const copies = await Promise.all([a.next('event'), b.next('event'), renderer.next('event')]);
    assert.deepEqual(copies[0], copies[1]);
    assert.deepEqual(copies[0], copies[2]);
    const ball = copies[0].event;
    assert.equal(ball.clientId, a.welcome.client.id);
    assert.equal(ball.color, a.welcome.client.color);
    assert.equal(ball.sequence, 1);
    assert.equal(typeof ball.at, 'number');
    a.send({ type: 'emit', event: 'ball', requestId: 'first-ball' });
    assert.equal((await a.next('ack')).sequence, 1);
    b.send({ type: 'emit', event: 'ball', requestId: 'second-ball' });
    const [, , second] = await Promise.all([a.next('event'), b.next('event'), renderer.next('event')]);
    assert.equal(second.event.sequence, 2);
    assert.equal(second.event.color, b.welcome.client.color);
    renderer.send({ type: 'emit', event: 'ball', requestId: 'headless-ball' });
    const thirdCopies = await Promise.all([a.next('event'), b.next('event'), renderer.next('event')]);
    assert.deepEqual(thirdCopies[0], thirdCopies[2]);
    assert.equal(thirdCopies[0].event.clientId, renderer.welcome.client.id);
    assert.equal(thirdCopies[0].event.color, renderer.welcome.client.color);
    a.ws.close();
    const late = await connect();
    assert.deepEqual(late.welcome.events.map(event => event.id), [ball.id, second.event.id, thirdCopies[0].event.id]);
    assert.equal(late.welcome.events[0].color, ball.color);
    renderer.send({ type: 'emit', event: 'clear', requestId: 'clear-all' });
    assert.equal((await renderer.next('event')).event.type, 'clear');
    const afterClear = await connect();
    assert.equal(afterClear.welcome.sequence, 4);
    assert.deepEqual(afterClear.welcome.events, []);
  } finally {
    for (const client of clients) client.ws.terminate();
    hub.close();
    await new Promise(resolve => server.close(resolve));
  }
});
