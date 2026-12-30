import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelChoices, move, parseCatalog, parsePriority, serialize, unused } from './list.js';

test('the saved line and the rows are two views of one list', () => {
  const line = 'claude-agent, openai/gpt#high, claude-agent/opus@claude-b';
  const rows = parsePriority(` ${line} ,claude-agent,`);
  assert.deepEqual(rows, [
    { id: 'claude-agent', model: '', variant: '' },
    { id: 'openai', model: 'gpt', variant: 'high' },
    { id: 'claude-agent@claude-b', model: 'opus@claude-b', variant: '' },
  ]);
  assert.equal(serialize(rows), line);
  assert.deepEqual(parsePriority(undefined), []);
});

test('moving reorders without changing the original and stays inside the list', () => {
  const list = ['a', 'b', 'c'];
  assert.deepEqual(move(list, 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(move(list, 0, 9), ['b', 'c', 'a']);
  assert.deepEqual(list, ['a', 'b', 'c']);
});

test('offers the connected subscriptions that are not in the order', () => {
  const catalog = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(unused([{ id: 'b' }], catalog), [{ id: 'a' }]);
});

test('the default model is named, and a fixed one is never lost', () => {
  const provider = { auto: { id: 'opus', variant: 'high' }, models: [{ id: 'opus', name: 'Claude Opus' }] };
  assert.deepEqual(modelChoices(provider, ''), [
    { value: '', text: 'Automatic: Claude Opus · high' },
    { value: 'opus', text: 'Claude Opus' },
  ]);
  assert.equal(modelChoices(provider, 'retired').at(-1).value, 'retired');
  assert.equal(modelChoices(undefined, '')[0].text, 'Automatic');
});

test('a missing or damaged catalog is reported as none', () => {
  assert.equal(parseCatalog('nonsense'), null);
  assert.equal(parseCatalog('{}'), null);
  assert.deepEqual(parseCatalog('{"providers":[]}'), []);
});
