import { existsSync } from 'node:fs';
import path from 'node:path';
import { authenticatedApi, readJson, saveJson, tokenPath } from './youtube-auth.mjs';

export const LIVE_POLICY = Object.freeze({ enableAutoStart: true, enableAutoStop: false,
  enableDvr: false, latencyPreference: 'ultraLow' });
const part = 'id,snippet,contentDetails,status';
const reusable = new Set(['created', 'ready', 'testing', 'testStarting', 'liveStarting', 'live']);
export function hasLivePolicy(broadcast) {
  return Object.entries(LIVE_POLICY).every(([key, value]) => broadcast.contentDetails?.[key] === value);
}
export function broadcastBody(config, now = new Date()) {
  return { snippet: { title: config.title, scheduledStartTime: now.toISOString() },
    status: { privacyStatus: config.privacyStatus, selfDeclaredMadeForKids: false },
    contentDetails: { ...LIVE_POLICY, enableEmbed: true,
      monitorStream: { enableMonitorStream: true, broadcastStreamDelayMs: 0 } } };
}
export function createYouTubeController(root, options = {}) {
  const file = path.join(root, 'secrets', 'youtube-live.json');
  let api, stored, channel, broadcast, ingest, error = '', checkedAt = 0, refreshPending, preparing;
  const disabled = !options.api && process.env.YOUTUBE_DISABLED === '1';
  const connected = () => !disabled && Boolean(options.api || existsSync(tokenPath(root)));
  const configured = () => !disabled && Boolean(options.api || existsSync(path.join(root, 'secrets', 'youtube-client.json')));
  const config = () => options.config || readJson(path.join(root, 'youtube.config.json'));
  async function init() {
    stored ||= await readJson(file, {});
    api ||= options.api || await authenticatedApi(root);
  }
  async function persist() { await saveJson(file, stored); }
  async function getBroadcast(id) { return (await api('liveBroadcasts', { part, id })).items?.[0]; }
  async function checkChannel(settings) {
    channel = (await api('channels', { part: 'id,snippet', mine: true })).items?.[0];
    if (!settings.channelId || channel?.id !== settings.channelId) throw new Error('La connexion OAuth ne correspond pas à la chaîne du projet.');
  }
  function publicState() {
    return { configured: configured(), connected: connected(), error, checkedAt,
      channel: channel ? { id: channel.id, title: channel.snippet?.title, handle: channel.snippet?.customUrl } : undefined,
      policy: LIVE_POLICY,
      broadcast: broadcast ? { id: broadcast.id, title: broadcast.snippet?.title,
        status: broadcast.status?.lifeCycleStatus, privacy: broadcast.status?.privacyStatus,
        embedEnabled: broadcast.contentDetails?.enableEmbed,
        settingsVerified: hasLivePolicy(broadcast), watchUrl: `https://www.youtube.com/watch?v=${broadcast.id}` } : undefined,
      ingest: ingest ? { status: ingest.status?.streamStatus, health: ingest.status?.healthStatus?.status } : undefined };
  }
  async function refresh(force = false) {
    if (!connected()) return publicState();
    if (refreshPending) return refreshPending;
    if (!force && Date.now() - checkedAt < 30000) return publicState();
    refreshPending = (async () => {
      checkedAt = Date.now();
      try {
        await init();
        if (!channel) await checkChannel(await config());
        if (stored.broadcastId) broadcast = await getBroadcast(stored.broadcastId);
        if (stored.streamId) ingest = (await api('liveStreams', { part: 'id,status', id: stored.streamId })).items?.[0];
        error = '';
      } catch (failure) { error = failure.message; }
      return publicState();
    })().finally(() => { refreshPending = undefined; });
    return refreshPending;
  }
  async function prepare() {
    if (disabled) throw new Error('Intégration YouTube désactivée.');
    await init();
    const settings = await config();
    if (!['public', 'unlisted', 'private'].includes(settings.privacyStatus) || !settings.title?.trim()) throw new Error('Configuration YouTube invalide.');
    await checkChannel(settings);
    if (stored.channelId && stored.channelId !== channel.id) throw new Error('Le flux enregistré appartient à une autre chaîne.');
    stored.channelId = channel.id;
    let stream = stored.streamId ? (await api('liveStreams', { part: 'id,snippet,cdn,status', id: stored.streamId })).items?.[0] : undefined;
    if (!stream) {
      stream = await api('liveStreams', { part: 'id,snippet,cdn,contentDetails' }, {
        snippet: { title: 'PoC R3F · encodeur réutilisable' },
        cdn: { ingestionType: 'rtmp', resolution: 'variable', frameRate: 'variable' }, contentDetails: { isReusable: true } });
      stored.streamId = stream.id; await persist();
    }
    if (stream.snippet?.channelId !== channel.id) throw new Error('Le flux RTMP appartient à une autre chaîne.');
    broadcast = stored.broadcastId ? await getBroadcast(stored.broadcastId) : undefined;
    if (!broadcast || !reusable.has(broadcast.status?.lifeCycleStatus)) {
      const body = broadcastBody(settings);
      try { broadcast = await api('liveBroadcasts', { part }, body); }
      catch (failure) {
        if (failure.message !== 'YouTube : invalidEmbedSetting') throw failure;
        // Some channels may stream publicly but cannot embed their live player yet.
        body.contentDetails.enableEmbed = false;
        broadcast = await api('liveBroadcasts', { part }, body);
      }
      stored.broadcastId = broadcast.id; await persist();
    }
    if (broadcast.snippet?.channelId !== channel.id) throw new Error('L’événement appartient à une autre chaîne.');
    if (['created', 'ready'].includes(broadcast.status.lifeCycleStatus) &&
      (!hasLivePolicy(broadcast) || broadcast.status.privacyStatus !== settings.privacyStatus)) {
      broadcast = await api('liveBroadcasts', { part }, { id: broadcast.id,
        status: { privacyStatus: settings.privacyStatus, selfDeclaredMadeForKids: false },
        contentDetails: { ...LIVE_POLICY, enableEmbed: broadcast.contentDetails.enableEmbed ?? true,
          recordFromStart: broadcast.contentDetails.recordFromStart ?? true,
          monitorStream: { enableMonitorStream: broadcast.contentDetails.monitorStream?.enableMonitorStream ?? true,
            broadcastStreamDelayMs: broadcast.contentDetails.monitorStream?.broadcastStreamDelayMs ?? 0 } } }, 'PUT');
    }
    if (broadcast.contentDetails.boundStreamId !== stream.id) {
      if (!['created', 'ready'].includes(broadcast.status.lifeCycleStatus)) throw new Error('L’événement actif utilise un autre encodeur.');
      await api('liveBroadcasts/bind', { id: broadcast.id, streamId: stream.id, part }, {});
    }
    broadcast = await getBroadcast(broadcast.id);
    if (!hasLivePolicy(broadcast) || broadcast.contentDetails.boundStreamId !== stream.id ||
      broadcast.status.privacyStatus !== settings.privacyStatus) throw new Error('YouTube n’a pas confirmé les réglages attendus. Envoi RTMP annulé.');
    const info = stream.cdn?.ingestionInfo;
    if (!info?.streamName || !info.rtmpsIngestionAddress) throw new Error('Adresse RTMPS YouTube indisponible.');
    error = ''; checkedAt = 0;
    // Private return value, used only by the server to start its encoder.
    return { id: 'youtube', server: info.rtmpsIngestionAddress, key: info.streamName };
  }
  function ensureBroadcast() {
    if (preparing) return preparing;
    preparing = prepare().catch(failure => { error = failure.message; throw failure; }).finally(() => { preparing = undefined; });
    return preparing;
  }
  return { publicState, refresh, ensureBroadcast };
}
