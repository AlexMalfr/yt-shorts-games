export const PROFILES = {
  '720p': { width: 720, height: 1280, fps: 30, bitrate: '2500k' },
  '1080p': { width: 1080, height: 1920, fps: 30, bitrate: '6000k' },
};
export const PLATFORMS = ['youtube', 'tiktok', 'x', 'instagram'];

export function validateStart(message) {
  if (!message || message.type !== 'start' || !Object.hasOwn(PROFILES, message.profile)) throw new Error('Profil vidéo invalide.');
  if (!['record', 'live'].includes(message.mode)) throw new Error('Mode invalide.');
  if (message.mode === 'record') return { mode: 'record', profile: message.profile, targets: [{ id: 'local' }] };
  if (!Array.isArray(message.targets) || !message.targets.length || message.targets.length > 4) throw new Error('Choisissez entre 1 et 4 destinations.');
  const ids = new Set();
  const targets = message.targets.map(target => {
    if (!target || !PLATFORMS.includes(target.id) || ids.has(target.id)) throw new Error('Destination invalide ou dupliquée.');
    ids.add(target.id);
    const { server, key } = target;
    if (typeof server !== 'string' || typeof key !== 'string' || !key.trim() || key.length > 2048 || server.length > 2048) throw new Error('URL et clé de stream requises.');
    // Preserve query strings in signed stream keys; never encode or log them.
    if (/[\s\x00-\x1f|]/.test(server + key) || /[#]/.test(key)) throw new Error('URL ou clé mal formée.');
    let url;
    try { url = new URL(server); } catch { throw new Error('URL RTMP invalide.'); }
    if (!['rtmp:', 'rtmps:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.hash || url.search) throw new Error('Utilisez une URL serveur rtmp:// ou rtmps:// sans clé ni paramètres.');
    return { id: target.id, url: `${server.replace(/\/+$/, '')}/${key}` };
  });
  return { mode: 'live', profile: message.profile, targets };
}

export function encoderArgs(profile, target, file) {
  const p = PROFILES[profile];
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-fflags', '+genpts', '-probesize', '1000000', '-analyzeduration', '1000000',
    '-f', 'webm', '-i', 'pipe:0', '-map', '0:v:0', '-map', '0:a:0',
    '-vf', `scale=${p.width}:${p.height},setsar=1`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-pix_fmt', 'yuv420p', '-r', String(p.fps), '-g', String(p.fps * 2), '-keyint_min', String(p.fps * 2), '-sc_threshold', '0',
    '-b:v', p.bitrate, '-maxrate', p.bitrate, '-bufsize', `${parseInt(p.bitrate) * 2}k`,
    // HRD CBR adds filler on simple scenes so the live ingest keeps its target rate.
    // MP4 recordings retain variable bitrate: CBR HRD is not supported by MP4.
    ...(file ? [] : ['-minrate', p.bitrate, '-nal-hrd', 'cbr']),
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
    '-af', 'aresample=async=1:first_pts=0', '-progress', 'pipe:1', '-stats_period', '1',
    ...(file ? ['-movflags', '+faststart', '-y', file] : ['-rw_timeout', '15000000', '-flvflags', 'no_duration_filesize', '-f', 'flv', target.url]),
  ];
}
