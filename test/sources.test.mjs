import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidatesFrom, referenceFrom } from '../src/sources.mjs';

const chat = (p, i, o, mode = 'chat') => ({ litellm_provider: p, mode, input_cost_per_token: i, output_cost_per_token: o });
const from = (l, o = { data: [] }) => candidatesFrom(l, o);

test('converts to a decimal string per million tokens', () => {
  assert.deepEqual(from({ 'claude-opus-5-6': chat('anthropic', 4e-6, 2e-5) }).get('anthropic claude-opus-5-6'),
    { provider: 'anthropic', model: 'claude-opus-5-6', input_cost_per_mtok: '4', output_cost_per_mtok: '20', currency: 'USD' });
});
test('strips the LiteLLM prefix and maps the provider key', () => {
  assert.ok(from({ 'mistral/codestral-2508': chat('mistral', 3e-7, 9e-7) }).has('mistral codestral-2508'));
  assert.ok(from({ 'gemini/gemini-2.5-pro': chat('gemini', 1.25e-6, 1e-5) }).has('google_gemini gemini-2.5-pro'));
});
test('strips only the provider prefix', () => {
  assert.ok(from({ 'together_ai/meta-llama/X': chat('together_ai', 1e-6, 1e-6) }).has('together_ai meta-llama/X'));
});
test('skips Azure regional variants', () => {
  assert.equal(from({ 'azure/eu/gpt-4o': chat('azure', 1e-6, 1e-6) }).size, 0);
});
test('keeps chat, responses and completion only', () => {
  const rows = from({
    a: chat('openai', 1e-6, 1e-6, 'embedding'), b: chat('openai', 1e-6, 1e-6, 'responses'),
    c: chat('openai', 1e-6, 1e-6, 'completion'), d: chat('openai', 1e-6, 1e-6) });
  assert.deepEqual([...rows.keys()], ['openai b', 'openai c', 'openai d']);
});
test('skips a missing price and a zero on either side', () => {
  assert.equal(from({ a: chat('openai', 1e-6, undefined), b: chat('openai', 0, 0), c: chat('azure', 1.4e-7, 0) }).size, 0);
});
test('the prefixed entry wins over the bare one, whatever the order', () => {
  const a = { 'gemini/m': chat('gemini', 2e-6, 2e-6), m: chat('gemini', 1e-6, 1e-6) };
  const b = { m: chat('gemini', 1e-6, 1e-6), 'gemini/m': chat('gemini', 2e-6, 2e-6) };
  assert.equal(from(a).get('google_gemini m').input_cost_per_mtok, '2');
  assert.equal(from(b).get('google_gemini m').input_cost_per_mtok, '2');
});
test("ignores other providers, and LiteLLM's own OpenRouter rows", () => {
  assert.equal(from({ x: chat('bedrock', 1e-6, 1e-6), 'openrouter/y': chat('openrouter', 1e-6, 1e-6) }).size, 0);
});
test('OpenRouter: keeps the id and a zero, skips negative prices', () => {
  const or = { data: [
    { id: 'openai/gpt-4o', pricing: { prompt: '0.0000025', completion: '0.00001' } },
    { id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } },
    { id: 'a/b:free', pricing: { prompt: '0', completion: '0' } },
    { id: 'a/c', pricing: { prompt: '0', completion: '0' } } ] };
  assert.deepEqual([...from({}, or).keys()], ['openrouter openai/gpt-4o', 'openrouter a/b:free', 'openrouter a/c']);
});
test('skips a missing name and one that could forge a report row', () => {
  const price = [1e-6, 1e-6];
  assert.equal(from({ 'openai/': chat('openai', ...price), 'a|b': chat('openai', ...price), 'a\nb': chat('openai', ...price) }).size, 0);
  const pricing = { prompt: '0.000001', completion: '0.000001' };
  const data = [{ id: '', pricing }, { id: 'a|b', pricing }, { id: 'a\nb', pricing }, { pricing },
    { pricing: { prompt: '0', completion: '0' } }];
  assert.equal(from({}, { data }).size, 0);
});
test('skips a price over 12 digits per million tokens', () => {
  const rows = from({ a: chat('openai', 1e6, 1e-6), b: chat('openai', 1e-6, 1e16), c: chat('openai', 1e-6, 999999.9999999999) });
  assert.deepEqual([...rows.values()].map((r) => [r.model, r.output_cost_per_mtok]), [['c', '999999999999.9999']]);
});
test('models.dev: provider ids mapped, incomplete costs ignored', () => {
  const md = { google: { models: { g: { cost: { input: 1, output: 2 } }, h: {}, i: { cost: { input: 1 } }, j: { cost: { output: 2 } } } } };
  assert.deepEqual([...referenceFrom(md)], [['google_gemini g', { input: 1, output: 2 }]]);
});
test('models.dev: no OpenRouter reference, even under a "null" key', () => {
  const models = { 'a/b': { cost: { input: 1, output: 2 } } };
  assert.equal(referenceFrom({ openrouter: { models }, null: { models } }).size, 0);
});
