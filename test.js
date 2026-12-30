import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import plugin from './plugin/index.js';

const priority = ['claude-agent/sonnet', 'openai/gpt#high'];

function fixture({ session = {}, store = new Map(), options = { priority } } = {}) {
  const calls = [];
  const events = [];
  let wake;
  let promptHook;
  const record = { id: 'ses_1', location: { directory: '/work' }, model: { providerID: 'claude-agent', id: 'sonnet' }, ...session };
  const ctx = {
    options,
    location: { directory: '/work' },
    storage: {
      get: async (key) => store.get(key),
      set: async (key, value) => void store.set(key, value),
      remove: async (key) => void store.delete(key),
    },
    session: {
      get: async () => record,
      context: async () => [],
      hook: async (name, fn) => { if (name === 'prompt') promptHook = fn; },
      switchModel: async ({ model }) => { record.model = model; calls.push(['switch', model]); },
      synthetic: async (input) => void calls.push(['resume', input.description]),
    },
    event: {
      subscribe: async function* () {
        for (;;) {
          if (events.length) yield events.shift();
          else await new Promise((resolve) => { wake = resolve; });
        }
      },
    },
  };
  let count = 0;
  const fail = async (error, extra = {}) => {
    events.push({
      id: `evt_${Math.random()}_${count++}`,
      type: 'session.execution.failed',
      location: { directory: '/work' },
      data: { sessionID: 'ses_1', error },
      ...extra,
    });
    wake?.();
    await sleep(10);
  };
  return { ctx, calls, fail, record, store, prompt: () => promptHook({ sessionID: 'ses_1' }) };
}

const quota = { type: 'provider.quota', message: 'limit', retryAfterMs: 3_600_000 };

test('a subscription limit moves the chat to the next model and resumes it', async () => {
  const f = fixture();
  await plugin.setup(f.ctx);
  await f.fail(quota);
  assert.deepEqual(f.calls[0], ['switch', { providerID: 'openai', id: 'gpt', variant: 'high' }]);
  assert.match(f.calls[1][1], /claude-agent.*openai\/gpt/);
});

test('other errors and subagents are left alone', async () => {
  const f = fixture();
  await plugin.setup(f.ctx);
  await f.fail({ type: 'provider.rate-limit', message: 'slow down' });
  f.record.parentID = 'ses_0';
  await f.fail(quota);
  assert.deepEqual(f.calls, []);
});

test('it stops when every subscription is at its limit', async () => {
  const f = fixture();
  await plugin.setup(f.ctx);
  await f.fail(quota);
  await f.fail(quota);
  assert.equal(f.calls.filter(([kind]) => kind === 'switch').length, 1);
});

test('a chat on a model outside the list is not moved', async () => {
  const f = fixture({ session: { model: { providerID: 'local', id: 'x' } } });
  await plugin.setup(f.ctx);
  await f.fail(quota);
  assert.deepEqual(f.calls, []);
});

test('the next prompt after the reset returns to the preferred model', async () => {
  const f = fixture();
  await plugin.setup(f.ctx);
  await f.fail(quota);
  await f.prompt();
  assert.equal(f.record.model.providerID, 'openai');
  f.store.set('exhausted:claude-agent', Date.now() - 1);
  await f.prompt();
  assert.deepEqual(f.record.model, { providerID: 'claude-agent', id: 'sonnet' });
});

test('a model the user picked afterwards is kept', async () => {
  const f = fixture();
  await plugin.setup(f.ctx);
  await f.fail(quota);
  f.record.model = { providerID: 'openai', id: 'other' };
  f.store.set('exhausted:claude-agent', Date.now() - 1);
  await f.prompt();
  assert.equal(f.record.model.id, 'other');
});

test('the list can be the one line typed into the settings screen', async () => {
  const f = fixture({ options: { priority: ' claude-agent/sonnet, openai/gpt#high ' } });
  await plugin.setup(f.ctx);
  await f.fail(quota);
  assert.deepEqual(f.calls[0], ['switch', { providerID: 'openai', id: 'gpt', variant: 'high' }]);
});

test('a copy that was unloaded does nothing with later events', async () => {
  const f = fixture();
  const unload = await plugin.setup(f.ctx);
  await sleep(5);
  unload();
  await f.fail(quota);
  assert.deepEqual(f.calls, []);
});

test('only the copy loaded for the chat\u2019s own folder acts, even when the event names no folder', async () => {
  const f = fixture({ session: { location: { directory: '/elsewhere' } } });
  await plugin.setup(f.ctx);
  await f.fail(quota, { location: undefined });
  assert.deepEqual(f.calls, []);
});
