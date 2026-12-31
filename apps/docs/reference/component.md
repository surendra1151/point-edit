# PointEdit component

Render it once, next to your app:

```tsx
import { PointEdit } from "@point-edit/react";

<>
  <App />
  <PointEdit />
</>
```

It works out from the plugin whether Dev Mode is on, so it shows nothing until you set `enabled: true` there, and nothing in a normal production build.

## Props

| Prop | Type | Default | What it does |
| --- | --- | --- | --- |
| `showLauncher` | `boolean` | `true` | Shows the **Dev Mode** button in the corner |
| `enabled` | `boolean` | From the plugin | `false` turns it off here |
| `repoUrl` | `string` | From the plugin | Your repository, for GitHub links |
| `branch` | `string` | From the plugin | The branch for those links |
| `aiEndpoint` | `string` | From the plugin | Where AI requests go |

## Open it from your code

```ts
PointEdit.open();
PointEdit.close();
PointEdit.toggle();
```

Adding `?pointedit` to the address opens it too, such as `http://localhost:5173/?pointedit`.

## Listen for events

The page gets a `point-edit` event when something happens in Dev Mode:

```ts
window.addEventListener("point-edit", (event) => {
  console.log((event as CustomEvent).detail.type);
});
```

| `detail.type` | When |
| --- | --- |
| `select` | An element was selected |
| `diagnose` | Diagnose was opened |
| `preview` | A change is being previewed |
| `keep` | A change was kept |
| `apply` | Changes were written to the code |
| `send` | Changes were sent on |
| `verified` | The page was checked after a change |
