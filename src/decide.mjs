import { PROVIDERS, rowKey } from './sources.mjs';

const TOLERANCE = 1e-6;
const REPORT_LIMIT = 60000;

const price = (r) => ({ input: Number(r.input_cost_per_mtok), output: Number(r.output_cost_per_mtok) });
const sameRow = (a, b) => {
  const [x, y] = [price(a), price(b)];
  return x.input === y.input && x.output === y.output;
};
const isJump = (from, to) => {
  const [a, b] = [price(from), price(to)];
  return [[a.input, b.input], [a.output, b.output]].some(([old, now]) =>
    old === 0 ? now > 0 : now / old >= 2 || now / old <= 0.5);
};
// Only a `:free` OpenRouter model is expected at zero.
const isOddZero = (r) => !r.model.endsWith(':free') && Object.values(price(r)).includes(0);
const disagrees = (r, ref) => {
  const p = price(r);
  return Math.abs(p.input - ref.input) > TOLERANCE || Math.abs(p.output - ref.output) > TOLERANCE;
};
const DECIMAL = /^(0|[1-9]\d{0,11})(\.\d{0,5}[1-9])?$/;
const valid = (v) => typeof v === 'string' && DECIMAL.test(v);
const byCodeUnit = (a, b) =>
  a.provider < b.provider ? -1 : a.provider > b.provider ? 1 : a.model < b.model ? -1 : a.model > b.model ? 1 : 0;

export function decide({ published, candidates, reference, overrides }) {
  const overridden = new Map(overrides.map((o) => [rowKey(o.provider, o.model), o]));
  const current = new Map(published.map((r) => [rowKey(r.provider, r.model), r]));
  const prices = [];
  const proposed = [];
  const held = [];

  for (const o of overridden.values()) {
    if (!PROVIDERS.some((p) => p.key === o.provider) || typeof o.model !== 'string' || !o.model) {
      throw new Error(`Override without a known provider and a model: ${JSON.stringify(o)}`);
    }
    if (o.exclude === true) continue;
    if (!valid(o.input_cost_per_mtok) || !valid(o.output_cost_per_mtok)) {
      throw new Error(`Override for ${o.provider} ${o.model} needs both prices as decimal strings, or exclude: true`);
    }
    const r = {
      provider: o.provider,
      model: o.model,
      input_cost_per_mtok: o.input_cost_per_mtok,
      output_cost_per_mtok: o.output_cost_per_mtok,
      currency: 'USD',
    };
    prices.push(r);
    proposed.push(r);
  }

  for (const key of new Set([...current.keys(), ...candidates.keys()])) {
    if (overridden.has(key)) continue;
    const from = current.get(key) ?? null;
    const to = candidates.get(key) ?? null;
    const ref = reference.get(key) ?? null;
    const hold = (reason) => {
      held.push({ provider: (from ?? to).provider, model: (from ?? to).model, reason, from, to, reference: ref });
      if (from) prices.push(from);
      if (to) proposed.push(to);
    };
    // OpenRouter's own API is authoritative, and its prices move several times a day.
    const trusted = (from ?? to).provider === 'openrouter';
    if (!to) {
      if (!trusted) hold('gone');
    } else if (from && sameRow(from, to)) {
      prices.push(from);
      proposed.push(from);
    } else if (trusted && isOddZero(to)) {
      if (from) hold('jump');
    } else if (trusted) {
      prices.push(to);
      proposed.push(to);
    } else if (from && isJump(from, to)) {
      hold('jump');
    } else if (ref && disagrees(to, ref)) {
      hold('mismatch');
    } else {
      prices.push(to);
      proposed.push(to);
    }
  }

  return { prices: prices.sort(byCodeUnit), proposed: proposed.sort(byCodeUnit), held };
}

const cell = (r) => (r ? `${r.input_cost_per_mtok} / ${r.output_cost_per_mtok}` : '-');

export function heldReport(held) {
  const lines = ['| Provider | Model | Old | New | models.dev | Reason |', '| --- | --- | --- | --- | --- | --- |'];
  let size = lines.join('\n').length;
  let shown = 0;
  for (const h of held) {
    const ref = h.reference ? `${h.reference.input} / ${h.reference.output}` : '-';
    const line = `| ${h.provider} | ${h.model} | ${cell(h.from)} | ${cell(h.to)} | ${ref} | ${h.reason} |`;
    const footer = `\n\nand ${held.length - shown} more, see the diff`;
    if (size + line.length + 1 + footer.length >= REPORT_LIMIT) break;
    lines.push(line);
    size += line.length + 1;
    shown++;
  }
  if (shown < held.length) lines.push(`\nand ${held.length - shown} more, see the diff`);
  return lines.join('\n');
}
