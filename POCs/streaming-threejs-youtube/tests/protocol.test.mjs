import test from 'node:test';
import assert from 'node:assert/strict';
import { validateStart, encoderArgs } from '../server/protocol.mjs';

const start = (server = 'rtmps://example.com/live/', key = 'abc?expire=123&sign=xyz') => ({
  type: 'start', mode: 'live', profile: '720p', targets: [{ id: 'youtube', server, key }],
});

test('preserves signed stream keys when joining the ingest URL', () => {
  assert.equal(validateStart(start()).targets[0].url, 'rtmps://example.com/live/abc?expire=123&sign=xyz');
});
test('recording requires no streaming credential', () => {
  assert.deepEqual(validateStart({ type: 'start', mode: 'record', profile: '720p' }).targets, [{ id: 'local' }]);
});
test('rejects unsupported profiles and non RTMP protocols', () => {
  for (const profile of ['4k', '__proto__', null]) assert.throws(() => validateStart({ ...start(), profile }));
  for (const url of ['file:///tmp/test', 'https://example.com', 'rtmp://user:pass@example.com/live', 'rtmp://example.com/live?key=secret']) assert.throws(() => validateStart(start(url)));
});
test('rejects empty keys, duplicate destinations and malformed control characters', () => {
  for (const key of ['', 'abc\nxyz', 'abc|xyz']) assert.throws(() => validateStart(start('rtmp://localhost/live', key)));
  const config = start(); config.targets.push(config.targets[0]);
  assert.throws(() => validateStart(config));
});
test('output requires both video and audio, with H264/AAC and a 2-second GOP', () => {
  const args = encoderArgs('720p', { url: 'rtmp://localhost/live/poc' }, null);
  assert.equal(args[args.indexOf('-c:v') + 1], 'libx264');
  assert.equal(args[args.indexOf('-c:a') + 1], 'aac');
  assert.equal(args[args.indexOf('-g') + 1], '60');
  assert.ok(args.includes('0:a:0'));
  assert.equal(args.at(-1), 'rtmp://localhost/live/poc');
});
