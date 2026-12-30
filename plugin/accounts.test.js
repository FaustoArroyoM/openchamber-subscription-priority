import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { addAccountModels, extraAccounts, subscriptionOf } from './accounts.js';

async function home(folders) {
  const root = await mkdtemp(path.join(tmpdir(), 'accounts-'));
  for (const [folder, file] of folders) {
    await mkdir(path.join(root, folder), { recursive: true });
    if (file) await writeFile(path.join(root, folder, file), '{}');
  }
  return root;
}

test('finds other signed-in Claude folders beside the normal one', async () => {
  const root = await home([['.claude', '.credentials.json'], ['.claude-b', '.credentials.json'], ['.claude-empty'], ['.claudex', '.claude.json']]);
  assert.deepEqual(await extraAccounts(undefined, root), [{ name: 'claude-b', dir: path.join(root, '.claude-b') }]);
});

test('a configDir list in the OpenCode config wins over looking around', async () => {
  const root = await home([['.claude-old', '.credentials.json']]);
  assert.deepEqual(await extraAccounts(['~/.claude', '~/work/claude'], root), [{ name: 'claude', dir: path.join(root, 'work/claude') }]);
});

test('each extra account gets pinned copies of the Claude models, once', () => {
  const models = new Map([['opus', { id: 'opus', modelID: 'opus', name: 'Claude Opus', settings: { headerTimeout: 1 } }]]);
  const editor = {
    list: () => [...models.values()],
    update: (_provider, id, change) => {
      const model = models.get(id) ?? { id };
      change(model);
      models.set(id, model);
    },
  };
  const accounts = [{ name: 'claude-b', dir: '/h/.claude-b' }];
  addAccountModels(editor, accounts);
  addAccountModels(editor, accounts);
  assert.deepEqual([...models.keys()], ['opus', 'opus@claude-b']);
  assert.deepEqual(models.get('opus@claude-b'), {
    id: 'opus@claude-b', modelID: 'opus', name: 'Claude Opus (claude-b)', settings: { headerTimeout: 1, configDir: '/h/.claude-b' },
  });
  assert.deepEqual(models.get('opus').settings, { headerTimeout: 1 });
});

test('a model says which subscription pays for it', () => {
  assert.equal(subscriptionOf({ providerID: 'claude-agent', id: 'opus' }), 'claude-agent');
  assert.equal(subscriptionOf({ providerID: 'claude-agent', id: 'opus@claude-b' }), 'claude-agent@claude-b');
  // Other providers may use "@" in model names for their own reasons.
  assert.equal(subscriptionOf({ providerID: 'vertex', id: 'x@001' }), 'vertex');
});
