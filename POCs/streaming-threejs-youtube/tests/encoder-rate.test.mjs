import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { encoderArgs } from '../server/protocol.mjs';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const available = spawnSync(ffmpeg, ['-version'], { stdio: 'ignore', windowsHide: true }).status === 0
  && spawnSync('ffprobe', ['-version'], { stdio: 'ignore', windowsHide: true }).status === 0;

test('a static scene keeps the live bitrate while MP4 remains playable', { skip: !available }, t => {
  const folder = mkdtempSync(path.join(tmpdir(), 'r3f-encoder-rate-'));
  t.after(() => { for (const file of readdirSync(folder)) unlinkSync(path.join(folder, file)); rmdirSync(folder); });
  const run = (command, args, options = {}) => {
    const result = spawnSync(command, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 30000, ...options });
    assert.equal(result.status, 0, String(result.stderr || result.error));
    return result.stdout;
  };
  const source = run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=32x56:r=30',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '6', '-c:v', 'libvpx', '-deadline', 'realtime',
    '-b:v', '100k', '-c:a', 'libopus', '-f', 'webm', 'pipe:1']);
  const liveFile = path.join(folder, 'live.flv');
  run(ffmpeg, encoderArgs('720p', { url: liveFile }, null), { input: source });
  const packets = JSON.parse(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_packets',
    '-show_entries', 'packet=pts_time,size', '-of', 'json', liveFile], { encoding: 'utf8' })).packets
    .filter(packet => Number(packet.pts_time) >= 1);
  assert.ok(packets.length > 100, 'Enough video frames must reach the output');
  const seconds = Number(packets.at(-1).pts_time) - Number(packets[0].pts_time) + 1 / 30;
  const bitrate = packets.reduce((sum, packet) => sum + Number(packet.size), 0) * 8 / seconds;
  assert.ok(bitrate > 2_300_000 && bitrate < 2_700_000, `Static-scene video bitrate: ${Math.round(bitrate)} bps`);
  t.diagnostic(`Static-scene video bitrate: ${Math.round(bitrate / 1000)} kb/s`);

  const mp4File = path.join(folder, 'recording.mp4');
  run(ffmpeg, encoderArgs('720p', { id: 'local' }, mp4File), { input: source });
  const streams = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', mp4File], { encoding: 'utf8' })).streams;
  assert.ok(streams.some(stream => stream.codec_name === 'h264' && stream.width === 720 && stream.height === 1280));
  assert.ok(streams.some(stream => stream.codec_name === 'aac'));
});
