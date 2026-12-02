import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createOAuthClient, readJson, saveJson, tokenPath, YOUTUBE_SCOPE, safeOAuthFailure } from '../server/youtube-auth.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const redirectUri = 'http://127.0.0.1:3092/oauth2callback';
const state = randomBytes(32).toString('hex');
const configPath = path.join(root, 'youtube.config.json');
const config = await readJson(configPath);
const client = await createOAuthClient(root, redirectUri);
const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
let exchanging = false;
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.headers.host !== '127.0.0.1:3092') { res.writeHead(403).end(); return; }
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== '/oauth2callback' || req.method !== 'GET') { res.writeHead(404).end(); return; }
  const returnedState = Buffer.from(url.searchParams.get('state') || '');
  if (returnedState.length !== state.length || !timingSafeEqual(returnedState, Buffer.from(state))) {
    res.writeHead(403).end('Etat OAuth invalide.'); return;
  }
  if (exchanging) { res.writeHead(409).end('Connexion en cours.'); return; }
  exchanging = true;
  let stage = 'authorization';
  try {
    if (url.searchParams.has('error') || !url.searchParams.get('code')) throw new Error('Autorisation annulee.');
    stage = 'token-exchange';
    const { tokens } = await client.getToken({ code: url.searchParams.get('code'), codeVerifier, redirect_uri: redirectUri });
    stage = 'permissions';
    if (!tokens.refresh_token || !tokens.scope?.split(' ').includes(YOUTUBE_SCOPE)) throw new Error('Autorisation incomplete.');
    client.setCredentials(tokens);
    stage = 'channel-lookup';
    const { data } = await client.request({ url: 'https://www.googleapis.com/youtube/v3/channels',
      params: { part: 'id,snippet', mine: true }, timeout: 15000 });
    const channel = data.items?.[0];
    stage = 'channel-verification';
    const normalize = value => (value || '').normalize('NFC').toLocaleLowerCase('fr');
    const correct = config.channelId ? channel?.id === config.channelId
      : normalize(channel?.snippet?.customUrl) === normalize(config.channelHandle);
    if (!correct) throw new Error('Mauvaise chaine selectionnee. Relancez la connexion en choisissant la chaine du projet.');
    stage = 'saving';
    await saveJson(tokenPath(root), tokens);
    await saveJson(configPath, { ...config, channelId: channel.id });
    console.log(`YouTube connecté : ${channel.snippet.title} (${channel.id}). Aucun jeton affiché.`);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('YouTube connecté. Vous pouvez fermer cet onglet et revenir au PoC.');
    server.close(); clearTimeout(timer);
  } catch (error) {
    const diagnostic = safeOAuthFailure(error, stage);
    await saveJson(path.join(root, 'artifacts', 'youtube-auth-error.json'), diagnostic).catch(() => {});
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end(`Connexion refusée à l’étape ${stage}. Le diagnostic sans identifiants est disponible côté serveur.`);
    console.error('Connexion YouTube refusée.', diagnostic);
    server.close(); clearTimeout(timer); process.exitCode = 1;
  }
});
const timer = setTimeout(() => { console.error('Connexion YouTube expirée.'); server.close(); }, 60 * 60 * 1000);
server.listen(3092, '127.0.0.1', async () => {
  const authUrl = client.generateAuthUrl({ access_type: 'offline', scope: [YOUTUBE_SCOPE],
    prompt: 'consent select_account', state, code_challenge: codeChallenge, code_challenge_method: 'S256' });
  await saveJson(path.join(root, 'artifacts', 'youtube-auth-url.json'), { url: authUrl });
  console.log('Autorisation prête : ouvrir l’URL de artifacts/youtube-auth-url.json dans Edge.');
});
server.on('error', () => { clearTimeout(timer); console.error('Port OAuth 3092 indisponible.'); process.exitCode = 1; });
