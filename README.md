# Cortex model pricing

This repository publishes a list of LLM prices as a JSON file, updated once a day:

<https://wavertex.github.io/cortex-model-pricing/prices.json>

[Cortex](https://github.com/wavertex/cortex), an open-source AI gateway, downloads this list to calculate what each request costs. Anyone else can use it too.

## What the list contains

Each entry is the standard price of one model at one provider, in US dollars per million tokens. The providers are OpenAI, Anthropic, Azure OpenAI, Google Gemini, Mistral, Groq, Together AI, DeepSeek, xAI and OpenRouter.

The list does not contain:

- prices for cached tokens, batch requests, long contexts or off-peak hours;
- Azure prices that apply to a single region;
- prices for embeddings, images, audio or anything else that is not text generation;
- negotiated discounts.

DeepSeek charges less outside peak hours. The list gives its peak price.

The prices come from third parties and can be wrong or late. The provider's own pricing page and your invoice are what count.

## File format

```json
{
  "schema": 1,
  "generated_at": "2026-12-23T06:17:00.000Z",
  "prices": [
    {
      "provider": "anthropic",
      "model": "claude-opus-5-6",
      "input_cost_per_mtok": "4",
      "output_cost_per_mtok": "20",
      "currency": "USD"
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `schema` | Version of this format. |
| `generated_at` | Date and time of the last update, in UTC. |
| `provider` | `openai`, `anthropic`, `azure_openai`, `google_gemini`, `mistral`, `groq`, `together_ai`, `deepseek`, `xai` or `openrouter`. |
| `model` | Model name as the provider writes it. |
| `input_cost_per_mtok`, `output_cost_per_mtok` | Price of one million input or output tokens, as a decimal string. |
| `currency` | Always `USD`. |

## How the list is updated

A GitHub Actions workflow runs every day and after each push to `main`. It reads prices from LiteLLM and OpenRouter, and compares the LiteLLM ones with models.dev. A new model that models.dev does not know is published without this comparison. OpenRouter prices are not compared, because they come from OpenRouter's own API, which is the authoritative source. If one of the three cannot be read, the run fails and the published list stays as it was.

OpenRouter changes are published right away, because its prices move several times a day. Only a price that falls to zero is held, as a jump, unless the model's name ends in `:free`. If more than 10 % of the published OpenRouter models are missing from its answer, the run fails; if they are really gone, delete their entries from `prices.json` by hand.

Most changes from the other providers are published right away too. A change is held for a person to review when:

- **jump**: the input or output price at least doubles, drops to half or less, or goes from zero to a paid price;
- **mismatch**: the price is new or has changed, and models.dev gives a different one;
- **gone**: a published model no longer has a price in the sources.

While a change is held, the list keeps the old price. A new model that is held is not in the list yet.

## Reviewing held changes

All held changes are in one pull request, "Approve held price changes", with a table of the old price, the new price and the models.dev price. Only the daily run opens it, so there is at most one new request a day. Each run brings an open one up to date, and closes it when nothing is held any more.

- To approve the changes, merge the pull request.
- To refuse a change, add an entry for that model to `overrides.json` on `main`: give the price to keep, or use `exclude` to leave the model out. The next run removes the change from the pull request.

Merging approves everything in the pull request, so add the overrides first and wait for the run to finish. Closing the pull request does not refuse anything: the next daily run opens a new one.

## Overrides

`overrides.json` is a list of corrections made by hand. An entry replaces whatever the sources say about that model and is never held. It applies until someone removes it.

To set a price:

```json
[
  {
    "provider": "openai",
    "model": "example-model",
    "input_cost_per_mtok": "1.25",
    "output_cost_per_mtok": "10",
    "note": "LiteLLM still has the old price"
  }
]
```

Both prices are required, as decimal strings with at most six decimals and no trailing zeros (`"1.5"`, not `"1.50"`). The model does not have to exist in the sources. `note` is optional and records why the entry exists.

To leave a model out of the list:

```json
[
  {
    "provider": "openai",
    "model": "example-model",
    "exclude": true
  }
]
```

`provider` must be one of the values in the table above, and `model` must match the name in the list exactly: a misspelled name is not detected. The run fails if an entry has an unknown provider, no model, or neither `"exclude": true` nor two valid prices.

## Running it locally

With Node.js 24 or later, and nothing to install:

```bash
node --test
node src/update.mjs
```

The second command writes `prices.json`. It also writes `out/proposed.json`, the list as it would be with every held change approved, and `out/held.md`, the table of held changes, if there are any.

## Sources and licenses

The code in this repository is under the [MIT license](LICENSE). The data comes from:

- [LiteLLM](https://github.com/BerriAI/litellm), file `model_prices_and_context_window.json`, for every provider except OpenRouter;
- the public API of [OpenRouter](https://openrouter.ai), for OpenRouter prices;
- [models.dev](https://github.com/anomalyco/models.dev), for the comparison only.

LiteLLM (outside its `enterprise` folder, which is not used here) and models.dev are both under the MIT license:

```text
MIT License

Copyright (c) 2023 Berri AI
Copyright (c) 2025 models.dev

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
