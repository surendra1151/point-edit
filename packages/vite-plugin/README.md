# @point-edit/vite-plugin

The Vite plugin of [Point-and-Edit](https://github.com/surendra1151/point-edit#readme). On the dev server it tags each element with its source location, and serves what the overlay ([`@point-edit/react`](https://www.npmjs.com/package/@point-edit/react)) needs to read and change your code. Only the computer running the dev server gets in, unless you choose otherwise.

```bash
npm install -D @point-edit/vite-plugin@beta
npm install @point-edit/react@beta
```

```ts
// vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import pointEdit from "@point-edit/vite-plugin";

export default defineConfig({
  plugins: [pointEdit({ enabled: true }), react()],
});
```

```tsx
// main.tsx
import { PointEdit } from "@point-edit/react";

<>
  <App />
  <PointEdit />
</>
```

Needs Vite 5 or newer and Node 18 or newer. For AI answers, put `POINT_EDIT_API_KEY` in `.env.local`; set `POINT_EDIT_BASE_URL` and `POINT_EDIT_MODEL` too for another OpenAI-compatible provider. The key never reaches the browser.

| Option | Default | What it does |
| --- | --- | --- |
| `enabled` | `false` | The switch: `true` turns Dev Mode on, with its button in your app. |
| `production` | `false` | Ships Dev Mode in production builds. Anyone who can load the page can open it, so keep such builds private. |
| `tagInProduction` | `false` | Adds source tags to production builds. |
| `network` | `false` | Lets other computers in, with an access token. |
| `team`, `teams` | `"developer"` | Which tools each team sees. |
| `ai` | from `.env.local` | `false` turns AI off, or pass `apiKey`, `model`, `baseUrl`, `reasoning`, `demo` and up to two `fallbacks` with the same model settings. |
| `aiEndpoint` | none | Who answers AI requests in a production build. |
| `repoUrl`, `branch` | none, `"main"` | For links to your code on GitHub. |

Full guide: [Point-and-Edit](https://github.com/surendra1151/point-edit#readme). License: MIT.
