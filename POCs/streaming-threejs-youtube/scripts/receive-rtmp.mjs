// Test receiver: no platform, no credentials, listens on loopback only.
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
mkdirSync('artifacts', { recursive: true });
console.log('Récepteur de test : serveur rtmp://127.0.0.1:19350/live · clé poc');
console.log('Sortie : artifacts/rtmp-received.flv');
const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
  '-hide_banner', '-loglevel', 'warning', '-listen', '1',
  '-i', 'rtmp://127.0.0.1:19350/live/poc',
  '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-y', 'artifacts/rtmp-received.flv',
], { stdio: 'inherit', windowsHide: true });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { console.log(`Réception terminée (${code}). Inspectez la sortie avec npm run test:media -- artifacts/rtmp-received.flv`); });
process.on('SIGINT', () => child.kill());
process.on('SIGTERM', () => child.kill());
