# @point-edit/server

The server side of [Point-and-Edit](https://github.com/surendra1151/point-edit#readme): it asks the AI for a change and checks the answer before it reaches the page. [`@point-edit/vite-plugin`](https://www.npmjs.com/package/@point-edit/vite-plugin) uses it on the dev server, so most apps don't need to install it.

Install it for AI in a staging build that ships Dev Mode. It gives you a handler that takes a `Request` and returns a `Response`, as serverless platforms expect:

```ts
import { createPointEditHandler } from "@point-edit/server";

export default createPointEditHandler({ apiKey: process.env.GROQ_API_KEY });
```

**Put your own sign-in and rate limit in front of it.** Without them, anyone who finds the address can use your AI key. Then set `aiEndpoint` in the Vite plugin to its address.

Full guide: [Point-and-Edit](https://github.com/surendra1151/point-edit#readme). License: MIT.
