import { spawn } from 'node:child_process';

const children = [
  spawn(process.execPath, ['server/index.mjs'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5190', '--strictPort'], { stdio: 'inherit' }),
];
let closing = false;
function close(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of children) child.kill();
  setTimeout(() => process.exit(code), 250);
}
for (const child of children) {
  child.on('error', () => close(1));
  child.on('exit', code => { if (!closing) close(code ?? 1); });
}
process.on('SIGINT', () => close());
process.on('SIGTERM', () => close());
