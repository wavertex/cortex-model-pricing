import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decide, heldReport } from './decide.mjs';
import { candidatesFrom, referenceFrom, rowKey } from './sources.mjs';

const LITELLM = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const OPENROUTER = 'https://openrouter.ai/api/v1/models';
const MODELS_DEV = 'https://models.dev/api.json';

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

async function publishedPrices(path) {
  try {
    return (await readJson(path)).prices;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

const serialize = (now, prices) =>
  `{\n"schema": 1,\n"generated_at": "${now.toISOString()}",\n"prices": [\n${prices.map((r) => JSON.stringify(r)).join(',\n')}\n]\n}\n`;

export async function update({ dir, fetchJson, now }) {
  const [litellm, openrouter, modelsDev] = await Promise.all([
    fetchJson(LITELLM),
    fetchJson(OPENROUTER),
    fetchJson(MODELS_DEV),
  ]);
  const fromLitellm = candidatesFrom(litellm, { data: [] });
  const fromOpenrouter = candidatesFrom({}, openrouter);
  const reference = referenceFrom(modelsDev);
  if (!fromLitellm.size) throw new Error('No price found in the LiteLLM list');
  if (!fromOpenrouter.size) throw new Error('No price found in the OpenRouter list');
  if (!reference.size) throw new Error('No price found in the models.dev list');

  const published = await publishedPrices(join(dir, 'prices.json'));
  // Their disappearance is not reviewed, so a truncated answer must not empty the list.
  const known = published.filter((r) => r.provider === 'openrouter');
  const gone = known.filter((r) => !fromOpenrouter.has(rowKey(r.provider, r.model)));
  if (gone.length > known.length * 0.1) {
    throw new Error(`${gone.length} of ${known.length} OpenRouter models are no longer in its list`);
  }

  const { prices, proposed, held } = decide({
    published,
    candidates: new Map([...fromLitellm, ...fromOpenrouter]),
    reference,
    overrides: await readJson(join(dir, 'overrides.json')),
  });

  const out = join(dir, 'out');
  await rm(out, { recursive: true, force: true });
  await mkdir(out);
  await writeFile(join(out, 'proposed.json'), serialize(now, proposed));
  if (held.length) await writeFile(join(out, 'held.md'), heldReport(held));
  await writeFile(join(dir, 'prices.json'), serialize(now, prices));
  return { held: held.length };
}

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

if (process.argv[1] === import.meta.filename) {
  const { held } = await update({ dir: join(import.meta.dirname, '..'), fetchJson, now: new Date() });
  console.log(`prices.json updated, ${held} held`);
}
