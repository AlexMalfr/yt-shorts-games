import { OAuth2Client } from 'google-auth-library';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';

export const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl';
export const tokenPath = root => path.join(root, 'secrets', 'youtube-token.json');
export function safeOAuthFailure(error, stage) {
  // Only allowlisted codes leave the process: Gaxios messages/config can contain credentials.
  const candidates = [error?.response?.data?.error?.errors?.[0]?.reason,
    error?.response?.data?.error, error?.code];
  const allowed = new Set(['accessNotConfigured', 'serviceDisabled', 'invalid_grant', 'invalid_client',
    'unauthorized_client', 'access_denied', 'insufficientPermissions', 'forbidden',
    'ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EPERM', 'EACCES']);
  const reason = candidates.find(value => allowed.has(value));
  const status = error?.response?.status;
  return { stage, ...(reason ? { reason } : {}),
    ...(Number.isInteger(status) && status >= 400 && status < 600 ? { status } : {}) };
}
export async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    // JSON parser excerpts may contain a client secret or refresh token.
    throw new Error('Configuration OAuth YouTube absente, illisible ou invalide.');
  }
}
export async function saveJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(`${file}.tmp`, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  await rename(`${file}.tmp`, file);
}
export async function createOAuthClient(root, redirectUri) {
  const credentials = await readJson(path.join(root, 'secrets', 'youtube-client.json'));
  const client = credentials.installed || credentials.web;
  if (!client?.client_id) throw new Error('Identifiants OAuth YouTube absents ou invalides.');
  return new OAuth2Client({ clientId: client.client_id, clientSecret: client.client_secret, redirectUri });
}
export async function authenticatedApi(root) {
  const client = await createOAuthClient(root);
  let saved = await readJson(tokenPath(root));
  if (!saved.refresh_token) throw new Error('Reconnectez YouTube avec npm run youtube:auth.');
  client.setCredentials(saved);
  let pendingSave = Promise.resolve();
  client.on('tokens', tokens => {
    saved = { ...saved, ...tokens };
    const snapshot = { ...saved };
    pendingSave = pendingSave.catch(() => {}).then(() => saveJson(tokenPath(root), snapshot));
  });
  return async (resource, params = {}, data, method = data ? 'POST' : 'GET') => {
    const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    try {
      const response = await client.request({ url: url.href, method, ...(data ? { data } : {}), timeout: 15000 });
      await pendingSave;
      return response.data;
    } catch (error) {
      // Google/Gaxios errors may contain Authorization headers and stream keys.
      const reason = error.response?.data?.error?.errors?.[0]?.reason;
      const known = new Set(['liveStreamingNotEnabled', 'livePermissionBlocked', 'insufficientLivePermissions',
        'quotaExceeded', 'rateLimitExceeded', 'invalidEmbedSetting', 'enableAutoStartModificationNotAllowed',
        'invalidLatencyPreferenceOptions', 'invalidTransition', 'forbidden', 'modificationNotAllowed']);
      throw new Error(known.has(reason) ? `YouTube : ${reason}` : 'Requête YouTube refusée ou connexion OAuth expirée.');
    }
  };
}
