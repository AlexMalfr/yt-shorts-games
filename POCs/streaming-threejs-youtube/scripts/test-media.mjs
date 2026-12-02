// Inspect a browser-generated recording: npm run test:media -- recordings/session-....mp4
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const file = process.argv[2];
if (!file) { console.error('Usage : npm run test:media -- <fichier MP4 ou FLV capturé>'); process.exit(1); }
const probe = spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' });
if (probe.status !== 0) throw new Error(probe.stderr || 'ffprobe indisponible');
const { streams, format } = JSON.parse(probe.stdout);
const video = streams.find(stream => stream.codec_type === 'video');
const audio = streams.find(stream => stream.codec_type === 'audio');
assert.equal(video?.codec_name, 'h264');
assert.equal(audio?.codec_name, 'aac');
assert.equal(video.width / video.height, 9 / 16);
assert.ok(Number(format.duration) > 0);
console.log(JSON.stringify({ file, width: video.width, height: video.height, fps: video.avg_frame_rate, video: video.codec_name, audio: audio.codec_name, channels: audio.channels, seconds: Number(format.duration) }, null, 2));
