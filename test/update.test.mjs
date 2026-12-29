import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { update } from '../src/update.mjs';

const NOW = new Date('2026-01-01T06:17:00Z');
const LATER = new Date('2026-01-02T06:17:00Z');

const sources = (input = 1e-6) => ({
  litellm: { m: { litellm_provider: 'openai', mode: 'chat', input_cost_per_token: input, output_cost_per_token: 2e-6 } },
  openrouter: { data: [{ id: 'a/b', pricing: { prompt: '0.000003', completion: '0.000004' } }] },
  modelsDev: { openai: { models: { other: { cost: { input: 1, output: 2 } } } } },
});
const nameOf = (url) => (url.includes('litellm') ? 'litellm' : url.includes('openrouter') ? 'openrouter' : 'modelsDev');
const serve = (s) => async (url) => s[nameOf(url)];

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'prices-'));
  t.after(() => rm(dir, { recursive: true }));
  await writeFile(join(dir, 'overrides.json'), '[]');
  return { dir, read: (file) => readFile(join(dir, file), 'utf8') };
}

const M = '{"provider":"openai","model":"m","input_cost_per_mtok":"1","output_cost_per_mtok":"2","currency":"USD"}';
const AB = '{"provider":"openrouter","model":"a/b","input_cost_per_mtok":"3","output_cost_per_mtok":"4","currency":"USD"}';

test('the first run writes the sorted list, one price per line', async (t) => {
  const { dir, read } = await setup(t);
  assert.deepEqual(await update({ dir, fetchJson: serve(sources()), now: NOW }), { held: 0 });
  const text = await read('prices.json');
  assert.deepEqual(JSON.parse(text), {
    schema: 1, generated_at: '2026-01-01T06:17:00.000Z', prices: [JSON.parse(M), JSON.parse(AB)],
  });
  const lines = text.split('\n').map((l) => l.trim().replace(/,$/, ''));
  assert.ok(lines.includes(M) && lines.includes(AB));
  assert.equal(await read('out/proposed.json'), text);
  assert.equal(existsSync(join(dir, 'out/held.md')), false);
});

test('a second run with the same sources changes only generated_at', async (t) => {
  const { dir, read } = await setup(t);
  await update({ dir, fetchJson: serve(sources()), now: NOW });
  const first = await read('prices.json');
  await update({ dir, fetchJson: serve(sources()), now: LATER });
  assert.equal(await read('prices.json'), first.replace(NOW.toISOString(), LATER.toISOString()));
});

test('a held change is proposed but not published, and the report goes away once nothing is held', async (t) => {
  const { dir, read } = await setup(t);
  const inputOf = async (file) => JSON.parse(await read(file)).prices[0].input_cost_per_mtok;
  await update({ dir, fetchJson: serve(sources()), now: NOW });
  assert.deepEqual(await update({ dir, fetchJson: serve(sources(5e-6)), now: LATER }), { held: 1 });
  assert.equal(await inputOf('prices.json'), '1');
  assert.equal(await inputOf('out/proposed.json'), '5');
  assert.match(await read('out/held.md'), /\| openai \| m \| 1 \/ 2 \| 5 \/ 2 \| - \| jump \|/);
  await update({ dir, fetchJson: serve(sources()), now: LATER });
  assert.equal(existsSync(join(dir, 'out/held.md')), false);
});

test('overrides.json is applied', async (t) => {
  const { dir, read } = await setup(t);
  await writeFile(join(dir, 'overrides.json'), '[{"provider":"openai","model":"m","exclude":true}]');
  await update({ dir, fetchJson: serve(sources()), now: NOW });
  assert.deepEqual(JSON.parse(await read('prices.json')).prices, [JSON.parse(AB)]);
});

const failures = ['litellm', 'openrouter', 'modelsDev'].flatMap((name) => [
  [`${name} cannot be fetched`, name, () => Promise.reject(new Error('down'))],
  [`${name} returns {}`, name, async () => ({})],
]);
failures.push(['openrouter returns no model', 'openrouter', async () => ({ data: [] })]);
for (const [title, name, answer] of failures) {
  test(`${title}: the run fails and prices.json is untouched`, async (t) => {
    const { dir, read } = await setup(t);
    await update({ dir, fetchJson: serve(sources()), now: NOW });
    const before = await read('prices.json');
    const fetchJson = (url) => (nameOf(url) === name ? answer() : serve(sources(1.5e-6))(url));
    await assert.rejects(update({ dir, fetchJson, now: LATER }));
    assert.equal(await read('prices.json'), before);
  });
}

test('the run fails when more than 10 % of the OpenRouter models vanish at once', async (t) => {
  const { dir, read } = await setup(t);
  const withModels = (n) => ({
    ...sources(),
    openrouter: { data: Array.from({ length: n }, (_, i) => ({ id: `a/${i}`, pricing: { prompt: '0.000003', completion: '0.000004' } })) },
  });
  await update({ dir, fetchJson: serve(withModels(20)), now: NOW });
  const before = await read('prices.json');
  await assert.rejects(update({ dir, fetchJson: serve(withModels(17)), now: LATER }), /3 of 20 OpenRouter models/);
  assert.equal(await read('prices.json'), before);
  await update({ dir, fetchJson: serve(withModels(18)), now: LATER });
  assert.equal(JSON.parse(await read('prices.json')).prices.length, 19);
});

test('an unreadable prices.json fails the run instead of starting over', async (t) => {
  const { dir, read } = await setup(t);
  await writeFile(join(dir, 'prices.json'), '{');
  await assert.rejects(update({ dir, fetchJson: serve(sources()), now: NOW }));
  assert.equal(await read('prices.json'), '{');
});
