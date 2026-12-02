import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createYouTubeController } from '../server/youtube.mjs';
import { safeOAuthFailure } from '../server/youtube-auth.mjs';

const config = { channelId: 'project-channel', title: 'PoC continu', privacyStatus: 'public' };
const clone = value => JSON.parse(JSON.stringify(value));
async function fixture(t, { ignorePolicy = false, wrongChannel = false, defaults = false, rejectEmbed = false } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'r3f-youtube-test-'));
  // The directory is a unique test-owned folder underneath the OS temporary directory.
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(tmpdir())); await rm(root, { recursive: true, force: true }); });
  const state = { calls: [], created: 0, stream: undefined, broadcast: undefined };
  const api = async (resource, params, body, method = body ? 'POST' : 'GET') => {
    state.calls.push({ resource, params, body: body ? clone(body) : undefined, method });
    if (resource === 'channels') return { items: [{ id: wrongChannel ? 'personal-channel' : config.channelId,
      snippet: { title: 'Projet', customUrl: '@projet' } }] };
    if (resource === 'liveStreams' && method === 'POST') {
      state.stream = { id: 'stream-id', snippet: { channelId: config.channelId },
        cdn: { ingestionInfo: { rtmpsIngestionAddress: 'rtmps://a.rtmps.youtube.com/live2', streamName: 'private-ingestion-key' } },
        status: { streamStatus: 'active', healthStatus: { status: 'good' } } };
      return clone(state.stream);
    }
    if (resource === 'liveStreams') return { items: state.stream ? [clone(state.stream)] : [] };
    if (resource === 'liveBroadcasts' && method === 'POST') {
      if (rejectEmbed && body.contentDetails.enableEmbed) throw new Error('YouTube : invalidEmbedSetting');
      state.broadcast = { id: `event-${++state.created}`, snippet: { ...body.snippet, channelId: config.channelId },
        contentDetails: clone(body.contentDetails), status: { ...body.status, lifeCycleStatus: 'ready' } };
      if (defaults || ignorePolicy) Object.assign(state.broadcast.contentDetails,
        { enableDvr: true, enableAutoStop: true, latencyPreference: 'normal' });
      return clone(state.broadcast);
    }
    if (resource === 'liveBroadcasts' && method === 'PUT') {
      if (!ignorePolicy) Object.assign(state.broadcast.contentDetails, clone(body.contentDetails));
      state.broadcast.status.privacyStatus = body.status.privacyStatus;
      return clone(state.broadcast);
    }
    if (resource === 'liveBroadcasts/bind') {
      state.broadcast.contentDetails.boundStreamId = params.streamId;
      return clone(state.broadcast);
    }
    if (resource === 'liveBroadcasts') return { items: state.broadcast ? [clone(state.broadcast)] : [] };
    throw new Error('Unexpected fake API request');
  };
  const controller = () => createYouTubeController(root, { api, config });
  return { state, controller };
}

test('every new event gets the required settings; credentials stay private', async t => {
  const { state, controller } = await fixture(t);
  const youtube = controller();
  const target = await youtube.ensureBroadcast();
  assert.equal(target.key, 'private-ingestion-key');
  const details = state.broadcast.contentDetails;
  assert.equal(details.enableDvr, false);
  assert.equal(details.enableAutoStop, false);
  assert.equal(details.enableAutoStart, true);
  assert.equal(details.latencyPreference, 'ultraLow');
  assert.equal(state.broadcast.status.privacyStatus, 'public');
  assert.equal(state.broadcast.snippet.scheduledEndTime, undefined);
  await youtube.refresh(true);
  assert.equal(youtube.publicState().broadcast.status, 'ready', 'Active ingest is not proof of a live broadcast');
  const output = JSON.stringify(youtube.publicState());
  assert.equal(output.includes('private-ingestion-key'), false);
  assert.equal(output.includes('rtmps://'), false);
});

test('a live event survives controller/server restart without being recreated', async t => {
  const { state, controller } = await fixture(t);
  await controller().ensureBroadcast();
  state.broadcast.status.lifeCycleStatus = 'live';
  const afterRestart = controller();
  await afterRestart.ensureBroadcast();
  assert.equal(state.created, 1);
  assert.equal(afterRestart.publicState().broadcast.id, 'event-1');
});

test('a completed event is replaced using the same ingest, with the settings applied again', async t => {
  const { state, controller } = await fixture(t);
  await controller().ensureBroadcast();
  state.broadcast.status.lifeCycleStatus = 'complete';
  const next = controller();
  await next.ensureBroadcast();
  assert.equal(state.created, 2);
  assert.equal(state.calls.filter(call => call.resource === 'liveStreams' && call.method === 'POST').length, 1);
  assert.equal(next.publicState().broadcast.watchUrl, 'https://www.youtube.com/watch?v=event-2');
  assert.equal(state.broadcast.contentDetails.enableDvr, false);
  assert.equal(state.broadcast.contentDetails.latencyPreference, 'ultraLow');
});

test('YouTube defaults are corrected and read back before encoding starts', async t => {
  const { state, controller } = await fixture(t, { defaults: true });
  await controller().ensureBroadcast();
  assert.ok(state.calls.some(call => call.method === 'PUT'));
  assert.equal(state.broadcast.contentDetails.enableDvr, false);
});

test('encoding is refused if YouTube ignores the required settings', async t => {
  const { controller } = await fixture(t, { ignorePolicy: true });
  await assert.rejects(controller().ensureBroadcast(), /n’a pas confirmé/);
});

test('the personal channel cannot be used instead of the configured project channel', async t => {
  const { state, controller } = await fixture(t, { wrongChannel: true });
  await assert.rejects(controller().ensureBroadcast(), /chaîne du projet/);
  assert.equal(state.calls.some(call => call.method !== 'GET'), false);
});

test('simultaneous client starts share one event preparation', async t => {
  const { state, controller } = await fixture(t);
  const youtube = controller();
  await Promise.all([youtube.ensureBroadcast(), youtube.ensureBroadcast()]);
  assert.equal(state.created, 1);
});

test('a channel without live embedding can publish with all required live settings', async t => {
  const { state, controller } = await fixture(t, { rejectEmbed: true, defaults: true });
  const youtube = controller();
  await youtube.ensureBroadcast();
  assert.equal(state.created, 1);
  assert.equal(state.broadcast.contentDetails.enableEmbed, false);
  assert.equal(state.broadcast.contentDetails.enableDvr, false);
  assert.equal(state.broadcast.contentDetails.latencyPreference, 'ultraLow');
  assert.equal(state.broadcast.contentDetails.enableAutoStop, false);
  assert.equal(state.broadcast.contentDetails.enableAutoStart, true);
  assert.equal(youtube.publicState().broadcast.embedEnabled, false);
});

test('OAuth diagnostics never expose raw error messages, tokens or arbitrary Google values', () => {
  const secret = 'private-token-do-not-log';
  const diagnostic = safeOAuthFailure({ message: secret, config: { token: secret },
    response: { status: 403, data: { error: { errors: [{ reason: secret }] } } } }, 'channel-lookup');
  assert.deepEqual(diagnostic, { stage: 'channel-lookup', status: 403 });
  assert.equal(JSON.stringify(diagnostic).includes(secret), false);
  assert.equal(safeOAuthFailure({ response: { data: { error: 'invalid_grant' } } }, 'token-exchange').reason, 'invalid_grant');
});

test('malformed OAuth JSON cannot leak a token through the public status', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'r3f-youtube-test-'));
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(tmpdir())); await rm(root, { recursive: true, force: true }); });
  await mkdir(path.join(root, 'secrets'));
  await writeFile(path.join(root, 'secrets', 'youtube-token.json'), '{}');
  await writeFile(path.join(root, 'secrets', 'youtube-client.json'), 'private-oauth-token-do-not-return');
  const youtube = createYouTubeController(root);
  const result = await youtube.refresh(true);
  assert.ok(result.error);
  assert.equal(JSON.stringify(result).includes('private-oauth-token-do-not-return'), false);
});
