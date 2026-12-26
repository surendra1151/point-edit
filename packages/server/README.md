# @point-edit/server

The server side of [Point-and-Edit](https://github.com/surendra1151/point-edit#readme): it asks the AI for a change and checks the answer before it reaches the page. [`@point-edit/vite-plugin`](https://www.npmjs.com/package/@point-edit/vite-plugin) uses it on the dev server, so most apps don't need to install it.

Install it for AI in a staging build that ships Dev Mode. It gives you a handler that takes a `Request` and returns a `Response`, as serverless platforms expect:

```ts
import { createPointEditHandler } from "@point-edit/server";

export default createPointEditHandler({ apiKey: process.env.POINT_EDIT_API_KEY });
```

**Put your own sign-in and rate limit in front of it.** Without them, anyone who finds the address can use your AI key. Then set `aiEndpoint` in the Vite plugin to its address.

Full guide: [Point-and-Edit](https://github.com/surendra1151/point-edit#readme). License: MIT.

### Health and recovery

Reuse the same server-side provider configuration object across requests. Call `providerHealth(config)` from `@point-edit/server` to inspect per-model counters, the last completion status, consecutive transient failures and cooldown time in milliseconds. Metrics live in process and expire with that object. They exclude prompts, responses and credentials. The Vite plugin resolves its own configuration.

Transient failures start a shared cooldown with jitter. Requests can switch to a configured healthy alternative. A single-model request has up to two transport retries and honors `Retry-After` within a bounded wait. Longer delays return an error and leave the cooldown active. Authentication failures do not trigger a switch. An unavailable review blocks preview. Retrying a transport operation keeps the current phase, while starting a new draft request starts a new generation.

### Optional fallback models

```ts
const handler = createPointEditHandler({
  apiKey: process.env.POINT_EDIT_API_KEY,
  baseUrl: process.env.POINT_EDIT_BASE_URL,
  model: "primary-model",
  reasoning: "medium",
  fallbacks: [
    { model: "backup-model" },
    { model: "other-model", baseUrl: "https://other.example/v1", apiKey: process.env.POINT_EDIT_API_KEY_3 },
  ],
});
```

Add `reviewer: { model, baseUrl, apiKey, reasoning }` to have another model review component drafts and code changes, for example a stronger one than the model that writes. In Vite's `.env.local` use `POINT_EDIT_REVIEWER_MODEL`, `_BASE_URL`, `_API_KEY` and `_REASONING`. It needs its own key when its endpoint is different, and has no fallbacks. Without one, new components are held back by code checks only: types, React rules, safety, accessibility, design tokens and rendering at four widths. `aiReview: true` lets the main model review its own drafts, and `aiReview: false` turns the review of drafts off. `plan: true` adds a tester: an AI lists what the component must do and tries each draft in a browser. It takes longer and costs more, and can reject a component that works.

The same configuration works in Vite's server-side `ai` option. Use chat-completion endpoints that accept JSON output. Only set reasoning effort for models that support it. `reasoning: "off"` tells the model not to think first, and is the default for a model on localhost, where thinking can take minutes. A model that refuses the setting is asked again without it. A different base URL needs a separate key. All configured providers may receive project context and prior responses during repair. The standalone handler serves style patches and has no project filesystem context.
