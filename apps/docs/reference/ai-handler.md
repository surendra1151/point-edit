# AI handler

A production build has no dev server to answer AI requests. `@point-edit/server` makes an endpoint for it. You don't need this for normal development.

```sh
npm install @point-edit/server@beta
```

**1. Create the endpoint.** It works on any platform whose functions take a `Request` and return a `Response`:

```ts
// a serverless function, e.g. at /api/point-edit
import { createPointEditHandler } from "@point-edit/server";

export default createPointEditHandler({ apiKey: process.env.POINT_EDIT_API_KEY });
```

**2. Point the plugin at it:**

```ts
pointEdit({ enabled: true, production: true, aiEndpoint: "/api/point-edit" })
```

::: danger Add your own sign-in
The endpoint has no sign-in or rate limit. Without yours in front, anyone who finds the address can use your AI key.
:::

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `apiKey` | | The provider's key |
| `baseUrl` | Groq | The provider's address |
| `model` | `openai/gpt-oss-120b` | The model |
| `timeoutMs` | `20000` | How long to wait for an answer |
| `demo` | `true` | Gives demo answers when there's no key |

It answers style and text changes only. It never writes files.
