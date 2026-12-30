import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildCatalog, writeCatalog } from '../plugin/catalog.js';
import { efforts, entryFor, parseCatalog, unused } from './list.js';

const providers = [{ id: 'claude-agent', name: 'Claude' }, { id: 'openai', name: 'OpenAI' }, { id: 'empty', name: 'Empty' }];
const model = (providerID, id, released, variants = [], extra = {}) => ({
  providerID, id, name: id.toUpperCase(), time: { released }, variants: variants.map((v) => ({ id: v })), ...extra,
});
const models = [
  model('claude-agent', 'old', 1, ['low']),
  model('claude-agent', 'new', 2, ['low', 'high']),
  model('openai', 'gpt', 1),
  model('openai', 'voice', 9, [], { type: 'realtime' }),
  model('openai', 'off', 9, [], { enabled: false }),
];

test('the catalog lists each connected subscription with its usable models, newest first', () => {
  const catalog = buildCatalog(providers, models);
  assert.deepEqual(catalog.map((p) => [p.id, p.models.map((m) => m.id)]), [['claude-agent', ['new', 'old']], ['openai', ['gpt']]]);
  assert.deepEqual(catalog[0].models[0], { id: 'new', name: 'NEW', variants: ['low', 'high'] });
});

test('subscriptions not in the priority are offered with their newest model', () => {
  const catalog = buildCatalog(providers, models);
  const rows = [{ providerID: 'openai', modelID: 'gpt', variant: '' }];
  assert.deepEqual(unused(rows, catalog).map((p) => p.id), ['claude-agent']);
  assert.deepEqual(entryFor(catalog[0]), { providerID: 'claude-agent', modelID: 'new', variant: '' });
});

test('effort levels come from the chosen model, and a saved one is never lost', () => {
  const catalog = buildCatalog(providers, models);
  assert.deepEqual(efforts({ providerID: 'claude-agent', modelID: 'old', variant: '' }, catalog), ['', 'low']);
  assert.deepEqual(efforts({ providerID: 'openai', modelID: 'gpt', variant: 'max' }, catalog), ['', 'max']);
});

test('a missing or damaged catalog is reported as none', () => {
  assert.equal(parseCatalog('nonsense'), null);
  assert.equal(parseCatalog('{}'), null);
  assert.deepEqual(parseCatalog('{"providers":[]}'), []);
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
  assert.deepEqual(await ids(), ['claude-agent']);
});
