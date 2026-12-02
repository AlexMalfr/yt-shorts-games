import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const base = 'http://127.0.0.1:3199';
const marker = 'test-secret-must-never-be-returned';
let server;
before(async () => {
  server = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, PORT: '3199', YOUTUBE_DISABLED: '1', STREAM_KEY: marker, STREAM_SERVER: 'rtmps://example.com/live' },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Test server startup timeout')), 10000);
    server.once('message', () => { clearTimeout(timer); resolve(); });
    server.once('error', reject);
    server.once('exit', () => reject(new Error('Test server exited')));
  });
});
after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await exited;
  }
});
test('status reports credential availability without returning the key or ingest URL', async () => {
  const response = await fetch(`${base}/api/headless`);
  const body = await response.text();
  assert.equal(response.status, 200);
  assert.equal(body.includes(marker), false);
  assert.equal(body.includes('rtmps://example.com/live'), false);
  assert.equal(JSON.parse(body).configured, true);
});
test('headless mutations reject requests without the application origin', async () => {
  for (const origin of [undefined, 'https://example.com']) {
    const response = await fetch(`${base}/api/headless/start`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: '{}' });
    assert.equal(response.status, 403);
  }
});
test('malformed JSON never echoes a secret submitted in the body', async () => {
  const response = await fetch(`${base}/api/headless/start`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base }, body: `{"key":"${marker}", broken` });
  assert.equal(response.status, 400);
  const body = await response.text();
  assert.equal(body.includes(marker), false);
  assert.equal(JSON.parse(body).error, 'JSON invalide.');
});
test('invalid profiles cannot start a headless worker', async () => {
  const response = await fetch(`${base}/api/headless/start`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ mode: 'record', profile: '__proto__' }) });
  assert.equal(response.status, 400);
  assert.equal((await fetch(`${base}/api/headless`).then(response => response.json())).busy, false);
});

test('YouTube API status is distinct from RTMP state and never exposes credentials', async () => {
  const response = await fetch(`${base}/api/youtube`);
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.equal(body.includes(marker), false);
  const result = JSON.parse(body);
  assert.equal(result.connected, false);
  assert.equal(result.broadcast, undefined);
});
