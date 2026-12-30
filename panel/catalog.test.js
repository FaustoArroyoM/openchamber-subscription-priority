import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildCatalog, writeCatalog } from '../plugin/catalog.js';

const providers = [{ id: 'openai', name: 'OpenAI' }, { id: 'claude-agent', name: 'Claude Agent' }, { id: 'voiceonly', name: 'Voice' }];
// Claude's models carry no type; OpenAI's say "chat".
const models = [
  { providerID: 'claude-agent', id: 'sonnet' },
  { providerID: 'openai', id: 'gpt', type: 'chat' },
  { providerID: 'voiceonly', id: 'v', type: 'realtime' },
];

test('lists every subscription you can chat with', () => {
  assert.deepEqual(buildCatalog(providers, models).map((p) => [p.id, p.name]), [['openai', 'OpenAI'], ['claude-agent', 'Claude Agent']]);
});

test('a half-loaded answer just after start does not hide subscriptions', async () => {
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'catalog-')), 'catalog.json');
  const answer = (list) => ({
    provider: { list: async () => ({ data: list }) },
    model: { list: async () => ({ data: models }) },
  });
  const ids = async () => JSON.parse(await readFile(file, 'utf8')).providers.map((p) => p.id);
  await writeCatalog(answer(providers), file);
  await writeCatalog(answer(providers.slice(0, 1)), file, { keepKnown: true });
  assert.deepEqual(await ids(), ['claude-agent', 'openai']);
  // A settled answer is the truth, so a disconnected subscription goes away.
  await writeCatalog(answer(providers.slice(0, 1)), file);
  assert.deepEqual(await ids(), ['openai']);
});

test('two Claude accounts are two rows', () => {
  const two = [...models, { providerID: 'claude-agent', id: 'sonnet@claude-b' }];
  assert.deepEqual(buildCatalog(providers.slice(0, 2), two).map((p) => p.name), [
    'OpenAI', 'Claude Agent (main account)', 'Claude Agent (claude-b)',
  ]);
});

test('shows the model each subscription would use: the last one, else the newest', () => {
  const list = [
    { providerID: 'openai', id: 'old', name: 'Old', time: { released: 1 } },
    { providerID: 'openai', id: 'new', name: 'New', time: { released: 2 } },
    { providerID: 'openai', id: 'new-fast', name: 'New Fast', time: { released: 3 } },
  ];
  const [fresh] = buildCatalog(providers.slice(0, 1), list);
  assert.deepEqual(fresh.auto, { id: 'new' });
  assert.deepEqual(fresh.models.map((m) => m.id), ['new', 'old', 'new-fast']);
  const [used] = buildCatalog(providers.slice(0, 1), list, { openai: { id: 'old', variant: 'high' } });
  assert.deepEqual(used.auto, { id: 'old', variant: 'high' });
});
