export function youtubeVideoId(value?: string): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\./, '');
    let id;
    if (host === 'youtu.be') id = url.pathname.split('/')[1];
    else if (host === 'youtube.com') id = url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(live|embed|shorts)\//.test(url.pathname) ? url.pathname.split('/')[2] : undefined;
    return id && /^[\w-]{11}$/.test(id) ? id : undefined;
  } catch { return; }
}
