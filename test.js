import { test } from 'node:test';
import assert from 'node:assert/strict';
import plugin from './plugin/index.js';

const priority = ['claude-agent/sonnet', 'openai/gpt#high'];
const claude = { providerID: 'claude-agent', id: 'sonnet' };
const gpt = { providerID: 'openai', id: 'gpt', variant: 'high' };
const quota = { type: 'provider.quota', message: 'limit', retryAfterMs: 3_600_000 };

const offered = [
  { providerID: 'claude-agent', id: 'sonnet', type: undefined, time: { released: 5 } },
  { providerID: 'claude-agent', id: 'opus', time: { released: 6 } },
  { providerID: 'claude-agent', id: 'sonnet@claude-b', time: { released: 5 } },
  { providerID: 'claude-agent', id: 'opus@claude-b', time: { released: 6 } },
  { providerID: 'openai', id: 'gpt-old', type: 'chat', time: { released: 1 } },
  { providerID: 'openai', id: 'gpt-new-fast', type: 'chat', time: { released: 9 } },
  { providerID: 'openai', id: 'gpt-new', type: 'chat', time: { released: 9 } },
  { providerID: 'openai', id: 'voice', type: 'realtime', time: { released: 20 } },
];

async function fixture({ model = claude, store = new Map(), options = { priority }, models = offered } = {}) {
  const hooks = {};
  const switches = [];
  const record = { id: 'ses_1', model };
  await plugin.setup({
    options,
    model: { list: async () => ({ data: models }) },
    storage: {
      get: async (key) => store.get(key),
      set: async (key, value) => void store.set(key, value),
      remove: async (key) => void store.delete(key),
    },
    session: {
      get: async () => record,
      hook: async (name, fn) => void (hooks[name] = fn),
      switchModel: async ({ model: next }) => { record.model = next; switches.push(next); },
    },
  });
  const fail = async (error = quota) => {
    const event = { sessionID: 'ses_1', model: record.model, error, decision: { retry: false } };
    await hooks.retry(event);
    return event.decision;
  };
  const prompt = () => hooks.prompt({ sessionID: 'ses_1' });
  const waitMs = (provider) => store.get(`exhausted:${provider}`) - Date.now();
  return { fail, prompt, record, store, switches, waitMs };
}

test('a subscription limit moves the chat and retries the same reply', async () => {
  const f = await fixture();
  assert.deepEqual(await f.fail(), { retry: true, delay: 0 });
  assert.deepEqual(f.switches, [gpt]);
});

test('short rate limits and unlisted providers are left to OpenCode', async () => {
  const f = await fixture();
  assert.deepEqual(await f.fail({ type: 'provider.rate-limit', message: 'slow down' }), { retry: false });
  const local = await fixture({ model: { providerID: 'local', id: 'x' } });
  assert.deepEqual(await local.fail(), { retry: false });
  assert.equal(f.switches.length + local.switches.length, 0);
});

test('it stops when every subscription is at its limit', async () => {
  const f = await fixture();
  await f.fail();
  assert.deepEqual(await f.fail(), { retry: false });
  assert.equal(f.switches.length, 1);
});

test('the reset time comes from the error body when OpenCode has none', async () => {
  const body = (details) => ({ type: 'provider.quota', message: 'limit', response: { body: JSON.stringify({ error: details }) } });
  const relative = await fixture();
  await relative.fail(body({ resets_in_seconds: 7200 }));
  assert.ok(Math.abs(relative.waitMs('claude-agent') - 7_200_000) < 5000);
  const absolute = await fixture();
  await absolute.fail(body({ resets_at: Math.floor(Date.now() / 1000) + 900 }));
  assert.ok(Math.abs(absolute.waitMs('claude-agent') - 900_000) < 5000);
  const unknown = await fixture();
  await unknown.fail({ type: 'provider.quota', message: 'limit', response: { body: 'not json' } });
  assert.ok(Math.abs(unknown.waitMs('claude-agent') - 3_600_000) < 5000);
});

test('a chat on a provider already known to be exhausted is moved before sending', async () => {
  const f = await fixture({ store: new Map([['exhausted:claude-agent', Date.now() + 3_600_000]]) });
  await f.prompt();
  assert.deepEqual(f.record.model, gpt);
});

test('the next prompt after the reset returns to the preferred model', async () => {
  const f = await fixture();
  await f.fail();
  await f.prompt();
  assert.equal(f.record.model.providerID, 'openai');
  f.store.set('exhausted:claude-agent', Date.now() - 1);
  await f.prompt();
  assert.deepEqual(f.record.model, claude);
});

test('a model the user picked afterwards is kept', async () => {
  const f = await fixture();
  await f.fail();
  f.record.model = { providerID: 'openai', id: 'other' };
  f.store.set('exhausted:claude-agent', Date.now() - 1);
  await f.prompt();
  assert.equal(f.record.model.id, 'other');
});

test('the list can be the one line typed into the settings screen', async () => {
  const f = await fixture({ options: { priority: ' claude-agent/sonnet, openai/gpt#high ' } });
  await f.fail();
  assert.deepEqual(f.switches, [gpt]);
});

test('a subscription without a model gets the one last used on it', async () => {
  const store = new Map();
  const options = { priority: 'claude-agent, openai' };
  const earlier = await fixture({ store, options, model: { providerID: 'openai', id: 'gpt-old', variant: 'high' } });
  await earlier.prompt();
  const f = await fixture({ store, options });
  await f.fail();
  assert.deepEqual(f.switches, [{ providerID: 'openai', id: 'gpt-old', variant: 'high' }]);
});

test('a subscription never used starts on its newest regular chat model', async () => {
  const f = await fixture({ options: { priority: 'claude-agent, openai' } });
  await f.fail();
  assert.deepEqual(f.switches, [{ providerID: 'openai', id: 'gpt-new' }]);
});

test('a remembered model that is no longer offered is not used', async () => {
  const store = new Map([['last:openai', { providerID: 'openai', id: 'retired' }]]);
  const f = await fixture({ store, options: { priority: 'claude-agent, openai' } });
  await f.fail();
  assert.equal(f.switches[0].id, 'gpt-new');
});

test('a subscription with no usable model is passed over', async () => {
  const f = await fixture({ options: { priority: 'claude-agent, gone, openai' } });
  await f.fail();
  assert.equal(f.switches[0].providerID, 'openai');
});

test('two accounts of one provider are separate subscriptions', async () => {
  const f = await fixture({
    options: { priority: 'claude-agent, claude-agent@claude-b, openai' },
    model: { providerID: 'claude-agent', id: 'sonnet', variant: 'high' },
  });
  await f.fail();
  // The same model carries on, on the other account.
  assert.deepEqual(f.switches, [{ providerID: 'claude-agent', id: 'sonnet@claude-b', variant: 'high' }]);
  await f.fail();
  assert.equal(f.switches[1].providerID, 'openai');
  f.store.set('exhausted:claude-agent@claude-b', Date.now() - 1);
  f.store.set('exhausted:claude-agent', Date.now() - 1);
  await f.prompt();
  assert.equal(f.record.model.id, 'sonnet');
});
