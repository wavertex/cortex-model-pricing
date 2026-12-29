import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, heldReport } from '../src/decide.mjs';
import { rowKey } from '../src/sources.mjs';

const row = (model, i, o, provider = 'openai') =>
  ({ provider, model, input_cost_per_mtok: String(i), output_cost_per_mtok: String(o), currency: 'USD' });
const mapOf = (rows) => new Map(rows.map((r) => [rowKey(r.provider, r.model), r]));
const refOf = (model, input, output, provider = 'openai') => new Map([[rowKey(provider, model), { input, output }]]);
const run = ({ published = [], candidates = [], reference = new Map(), overrides = [] }) =>
  decide({ published, candidates: mapOf(candidates), reference, overrides });
const prices = (r) => r.prices.map((x) => [x.input_cost_per_mtok, x.output_cost_per_mtok]);

test('a new model is published', () => {
  const r = run({ candidates: [row('m', 1, 2)] });
  assert.deepEqual(prices(r), [['1', '2']]);
  assert.deepEqual(r.held, []);
});
test('an unchanged price is not re-examined, even if the reference differs', () => {
  const r = run({ published: [row('m', 1, 2)], candidates: [row('m', 1, 2)], reference: refOf('m', 9, 9) });
  assert.deepEqual(prices(r), [['1', '2']]);
  assert.deepEqual(r.held, []);
});
test('a small change is published', () => {
  const r = run({ published: [row('m', 1, 2)], candidates: [row('m', 1.5, 2)] });
  assert.deepEqual(prices(r), [['1.5', '2']]);
  assert.deepEqual(r.held, []);
});
test('an exactly doubled input is held as a jump', () => {
  const r = run({ published: [row('m', 1, 2)], candidates: [row('m', 2, 2)] });
  assert.deepEqual(prices(r), [['1', '2']]);
  assert.equal(r.held.length, 1);
  assert.equal(r.held[0].reason, 'jump');
  assert.deepEqual(r.held[0].from, row('m', 1, 2));
  assert.deepEqual(r.held[0].to, row('m', 2, 2));
});
test('an exactly halved output is held as a jump', () => {
  const r = run({ published: [row('m', 1, 2)], candidates: [row('m', 1, 1)] });
  assert.deepEqual(prices(r), [['1', '2']]);
  assert.equal(r.held[0].reason, 'jump');
});
test('changes just inside the jump bounds are published', () => {
  assert.deepEqual(prices(run({ published: [row('m', 1, 2)], candidates: [row('m', 1.99, 2)] })), [['1.99', '2']]);
  const r = run({ published: [row('m', 1, 2)], candidates: [row('m', 1, 1.02)] });
  assert.deepEqual(prices(r), [['1', '1.02']]);
  assert.deepEqual(r.held, []);
  assert.deepEqual(prices(run({ published: [row('m', 1, 2)], candidates: [row('m', 0.51, 2)] })), [['0.51', '2']]);
});
test('a move from zero to a paid price is held as a jump', () => {
  const r = run({ published: [row('m', 0, 0)], candidates: [row('m', 1, 2)] });
  assert.deepEqual(prices(r), [['0', '0']]);
  assert.equal(r.held[0].reason, 'jump');
});
test('a disappeared model stays published and is held as gone', () => {
  const r = run({ published: [row('m', 1, 2)] });
  assert.deepEqual(prices(r), [['1', '2']]);
  assert.equal(r.held[0].reason, 'gone');
  assert.equal(r.held[0].to, null);
  assert.equal(r.held[0].reference, null);
});
test('a changed price the reference disagrees with is held as a mismatch', () => {
  const r = run({ published: [row('m', 1, 2)], candidates: [row('m', 1.5, 2)], reference: refOf('m', 1, 2) });
  assert.deepEqual(prices(r), [['1', '2']]);
  assert.equal(r.held[0].reason, 'mismatch');
  assert.deepEqual(r.held[0].reference, { input: 1, output: 2 });
});
test('a new model the reference disagrees with is held and absent', () => {
  const r = run({ candidates: [row('m', 1, 2)], reference: refOf('m', 1, 3) });
  assert.deepEqual(r.prices, []);
  assert.deepEqual(r.proposed, [row('m', 1, 2)]);
  assert.equal(r.held[0].reason, 'mismatch');
  assert.equal(r.held[0].from, null);
});
test('a changed price the reference agrees with is published', () => {
  const r = run({ published: [row('m', 1, 2)], candidates: [row('m', 1.5, 2)], reference: refOf('m', 1.5, 2) });
  assert.deepEqual(prices(r), [['1.5', '2']]);
  assert.deepEqual(r.held, []);
});
test('a jump that is also a mismatch is reported as a jump', () => {
  const r = run({ published: [row('m', 1, 2)], candidates: [row('m', 5, 2)], reference: refOf('m', 1, 2) });
  assert.equal(r.held[0].reason, 'jump');
});
test('an OpenRouter jump or disappearance is published without review', () => {
  const r = run({
    published: [row('a', 1, 2, 'openrouter'), row('b', 1, 2, 'openrouter')],
    candidates: [row('a', 4, 1, 'openrouter')],
  });
  assert.deepEqual(r.prices, [row('a', 4, 1, 'openrouter')]);
  assert.deepEqual(r.proposed, r.prices);
  assert.deepEqual(r.held, []);
});
test('an OpenRouter price that falls to zero on either side is held as a jump', () => {
  for (const zero of [row('a', 0, 0, 'openrouter'), row('a', 0, 2, 'openrouter'), row('a', 1, 0, 'openrouter')]) {
    const r = run({ published: [row('a', 1, 2, 'openrouter')], candidates: [zero] });
    assert.deepEqual(prices(r), [['1', '2']]);
    assert.deepEqual(r.proposed, [zero]);
    assert.equal(r.held[0].reason, 'jump');
  }
});
test('a new OpenRouter model at zero is left out, unless it is a :free one', () => {
  const free = row('b:free', 0, 0, 'openrouter');
  const r = run({ candidates: [row('a', 0, 0, 'openrouter'), free] });
  assert.deepEqual(r.prices, [free]);
  assert.deepEqual(r.held, []);
});
test('proposed carries the held change; a held disappearance is absent from proposed', () => {
  const r = run({
    published: [row('a', 1, 2), row('b', 1, 2)],
    candidates: [row('a', 4, 2)],
  });
  assert.deepEqual(r.prices.map((x) => x.model), ['a', 'b']);
  assert.deepEqual(r.proposed, [row('a', 4, 2)]);
});
test('an override replaces the price and is never held', () => {
  const r = run({
    published: [row('m', 1, 2)],
    candidates: [row('m', 9, 9)],
    reference: refOf('m', 1, 1),
    overrides: [{ provider: 'openai', model: 'm', input_cost_per_mtok: '3', output_cost_per_mtok: '4', note: 'why' }],
  });
  assert.deepEqual(r.prices, [row('m', 3, 4)]);
  assert.deepEqual(r.proposed, [row('m', 3, 4)]);
  assert.deepEqual(r.held, []);
});
const bad = (o) => ({ provider: 'openai', model: 'bad-model', note: 'why', ...o });
test('an incomplete or malformed override throws, naming the model', () => {
  for (const o of [
    { input_cost_per_mtok: '1.2' },
    { output_cost_per_mtok: '1.2' },
    { exlude: true },
    { input_cost_per_mtok: '3.00', output_cost_per_mtok: '4' },
    { input_cost_per_mtok: 3, output_cost_per_mtok: '4' },
    { input_cost_per_mtok: '1e-7', output_cost_per_mtok: '4' },
    { input_cost_per_mtok: '04', output_cost_per_mtok: '4' },
    { input_cost_per_mtok: '0.1234567', output_cost_per_mtok: '4' },
    { input_cost_per_mtok: '1234567890123', output_cost_per_mtok: '4' },
  ]) {
    assert.throws(() => run({ published: [row('bad-model', 1, 2)], candidates: [row('bad-model', 1, 2)], overrides: [bad(o)] }),
      /openai.*bad-model/);
  }
});
test('an override without a known provider and a model throws, naming the entry', () => {
  const price = { input_cost_per_mtok: '1', output_cost_per_mtok: '2' };
  for (const o of [
    { model: 'm', ...price },
    { provider: 'azure', model: 'm', ...price },
    { provider: 'openai', model: '', ...price },
    { provider: 'azure', model: 'm', exclude: true },
  ]) {
    assert.throws(() => run({ overrides: [o] }), (e) => e.message.includes(JSON.stringify(o)));
  }
});
test('exclude counts only when it is true', () => {
  assert.throws(() => run({ overrides: [{ provider: 'openai', model: 'm', exclude: 'false' }] }), /openai m needs both prices/);
});
test('valid override prices are accepted', () => {
  const r = run({ overrides: [bad({ input_cost_per_mtok: '0', output_cost_per_mtok: '0.15' })] });
  assert.deepEqual(prices(r), [['0', '0.15']]);
});
test('an override adds a model no source has', () => {
  const r = run({
    overrides: [{ provider: 'openai', model: 'x', input_cost_per_mtok: '3', output_cost_per_mtok: '4', note: 'why' }],
  });
  assert.deepEqual(r.prices, [row('x', 3, 4)]);
  assert.deepEqual(r.proposed, [row('x', 3, 4)]);
});
test('an exclude override removes the row from prices and proposed, without holding it', () => {
  const r = run({
    published: [row('m', 1, 2)],
    candidates: [row('m', 9, 9)],
    overrides: [{ provider: 'openai', model: 'm', exclude: true, note: 'why' }],
  });
  assert.deepEqual(r.prices, []);
  assert.deepEqual(r.proposed, []);
  assert.deepEqual(r.held, []);
});
test('prices and proposed are sorted by code unit', () => {
  const r = run({ candidates: [row('b', 1, 2), row('B', 1, 2), row('a', 1, 2, 'anthropic')] });
  assert.deepEqual(r.prices.map((x) => `${x.provider} ${x.model}`), ['anthropic a', 'openai B', 'openai b']);
});
test('100 published models and 50 candidates: prices keeps 100 rows, 50 are gone', () => {
  const all = Array.from({ length: 100 }, (_, i) => row(`m${String(i).padStart(3, '0')}`, 1, 2));
  const r = run({ published: all, candidates: all.slice(0, 50) });
  assert.equal(r.prices.length, 100);
  assert.equal(r.held.length, 50);
  assert.ok(r.held.every((h) => h.reason === 'gone'));
  assert.equal(r.proposed.length, 50);
});

const heldOf = (n) => Array.from({ length: n }, (_, i) => {
  const reason = ['jump', 'gone', 'mismatch'][i % 3];
  const from = reason === 'mismatch' && i % 2 ? null : row(`m${i}`, 1, 2);
  const to = reason === 'gone' ? null : row(`m${i}`, 5, 2);
  return { provider: 'openai', model: `m${i}`, reason, from, to, reference: reason === 'mismatch' ? { input: 1, output: 3 } : null };
});

test('heldReport has one table row per held change', () => {
  const lines = heldReport(heldOf(200)).split('\n');
  const rows = lines.filter((l) => l.startsWith('| openai'));
  assert.equal(rows.length, 200);
  assert.match(lines.find((l) => l.startsWith('| Provider')), /Provider \| Model \| Old \| New \| models\.dev \| Reason/);
  assert.match(rows[0], /^\| openai \| m0 \| 1 \/ 2 \| 5 \/ 2 \| - \| jump \|$/);
  assert.match(rows[1], /\| 1 \/ 2 \| - \| - \| gone \|$/);
  assert.match(rows[2], /\| 1 \/ 3 \| mismatch \|$/);
});
test('heldReport stays under 60000 characters and says how many are left out', () => {
  const report = heldReport(heldOf(5000));
  assert.ok(report.length < 60000);
  const shown = report.split('\n').filter((l) => l.startsWith('| openai')).length;
  assert.ok(shown > 0 && shown < 5000);
  assert.ok(report.endsWith(`and ${5000 - shown} more, see the diff`));
});
