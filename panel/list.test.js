import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describe, move, parsePriority, providerName, serialize } from './list.js';

test('the saved line and the rows are two views of the same list', () => {
  const rows = parsePriority(' claude-agent/opus#high, openrouter/meta/llama ,');
  assert.deepEqual(rows, [
    { providerID: 'claude-agent', modelID: 'opus', variant: 'high' },
    { providerID: 'openrouter', modelID: 'meta/llama', variant: '' },
  ]);
  assert.equal(serialize(rows), 'claude-agent/opus#high, openrouter/meta/llama');
  assert.deepEqual(parsePriority(['a/b']), [{ providerID: 'a', modelID: 'b', variant: '' }]);
  assert.deepEqual(parsePriority(undefined), []);
});

test('an entry the plugin would reject is kept visible, not silently dropped', () => {
  const [row] = parsePriority('gpt-without-provider');
  assert.equal(row.invalid, 'gpt-without-provider');
  assert.equal(serialize([row]), 'gpt-without-provider');
});

test('moving reorders without changing the original and stays inside the list', () => {
  const list = ['a', 'b', 'c'];
  assert.deepEqual(move(list, 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(move(list, 0, 9), ['b', 'c', 'a']);
  assert.deepEqual(move(list, 0, -1), ['a', 'b', 'c']);
  assert.deepEqual(list, ['a', 'b', 'c']);
});

test('says which entries can never be used as a fallback', () => {
  const rows = parsePriority('claude-agent/opus, openai/gpt, claude-agent/sonnet');
  assert.deepEqual(describe(rows).map((note) => note), ['', '', 'Never used: same subscription as 1.']);
});

test('names the common subscriptions', () => {
  assert.equal(providerName('claude-agent'), 'Claude subscription');
  assert.equal(providerName('openai'), 'OpenAI');
  assert.equal(providerName('something'), 'something');
});
