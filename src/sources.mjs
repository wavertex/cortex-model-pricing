export const PROVIDERS = [
  { key: 'openai', litellm: 'openai', modelsDev: 'openai' },
  { key: 'anthropic', litellm: 'anthropic', modelsDev: 'anthropic' },
  { key: 'azure_openai', litellm: 'azure', modelsDev: 'azure' },
  { key: 'google_gemini', litellm: 'gemini', modelsDev: 'google' },
  { key: 'mistral', litellm: 'mistral', modelsDev: 'mistral' },
  { key: 'groq', litellm: 'groq', modelsDev: 'groq' },
  { key: 'together_ai', litellm: 'together_ai', modelsDev: 'togetherai' },
  { key: 'deepseek', litellm: 'deepseek', modelsDev: 'deepseek' },
  { key: 'xai', litellm: 'xai', modelsDev: 'xai' },
  { key: 'openrouter', litellm: null, modelsDev: null },
];

const MODES = new Set(['chat', 'responses', 'completion']);

// An empty name makes installations refuse the whole list; `|` or a newline could forge a row in the held report.
const NAME = /^[\w.:/~+-]+$/;

export const rowKey = (provider, model) => `${provider} ${model}`;

// Decimal string per million tokens, or null when the value is not a number, is negative or needs more than 12 digits.
function perMtok(perToken) {
  const n = Number(perToken);
  if (perToken == null || !(n >= 0 && n < 1e6)) return null;
  return String(Number((n * 1e6).toFixed(6)));
}

function row(provider, model, input, output) {
  return { provider, model, input_cost_per_mtok: input, output_cost_per_mtok: output, currency: 'USD' };
}

export function candidatesFrom(litellm, openrouter) {
  const rows = new Map();
  const prefixed = new Set();
  for (const [id, v] of Object.entries(litellm)) {
    const provider = PROVIDERS.find((p) => p.litellm !== null && p.litellm === v.litellm_provider);
    if (!provider || !MODES.has(v.mode)) continue;
    const hasPrefix = id.startsWith(`${provider.litellm}/`);
    const model = hasPrefix ? id.slice(provider.litellm.length + 1) : id;
    if (provider.litellm === 'azure' && model.includes('/')) continue;
    if (!NAME.test(model)) continue;
    const input = perMtok(v.input_cost_per_token);
    const output = perMtok(v.output_cost_per_token);
    if (!input || !output || input === '0' || output === '0') continue;
    const key = rowKey(provider.key, model);
    if (prefixed.has(key) && !hasPrefix) continue;
    rows.set(key, row(provider.key, model, input, output));
    if (hasPrefix) prefixed.add(key);
  }
  for (const m of openrouter.data) {
    if (typeof m.id !== 'string' || !NAME.test(m.id)) continue;
    const input = perMtok(m.pricing?.prompt);
    const output = perMtok(m.pricing?.completion);
    if (input === null || output === null) continue;
    if (!m.id.endsWith(':free') && (input === '0' || output === '0')) continue;
    rows.set(rowKey('openrouter', m.id), row('openrouter', m.id, input, output));
  }
  return rows;
}

export function referenceFrom(modelsDev) {
  const ref = new Map();
  for (const p of PROVIDERS) {
    if (p.modelsDev === null) continue;
    for (const [id, m] of Object.entries(modelsDev[p.modelsDev]?.models ?? {})) {
      const { input, output } = m.cost ?? {};
      if (typeof input === 'number' && typeof output === 'number') ref.set(rowKey(p.key, id), { input, output });
    }
  }
  return ref;
}
