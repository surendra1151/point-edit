# @point-edit/react

The Dev Mode overlay of [Point-and-Edit](https://github.com/surendra1151/point-edit#readme): point at any element in your running React app, see the component and source line that rendered it, and change it with AI or by hand.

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

Start your dev server and press **Shift+D**, click the "Dev Mode" pill, or call `PointEdit.open()`.

Needs React 18 or 19 and Vite 5 or newer. The overlay lives in a Shadow DOM, so its styles and your app's don't mix. It works without an AI key, with a few demo answers.

| Prop | What it does |
| --- | --- |
| `showLauncher` | Shows the "Dev Mode" pill. Default: `true`. Shift+D works either way. |
| `enabled` | `false` turns Dev Mode off. |
| `repoUrl`, `branch` | For "View on GitHub". Default: the Vite plugin's. |
| `aiEndpoint` | Who answers AI requests in a production build that ships Dev Mode. |

Production builds leave Dev Mode out, code included, unless you set `production: true` in the Vite plugin.

Full guide: [Point-and-Edit](https://github.com/surendra1151/point-edit#readme). License: MIT.
