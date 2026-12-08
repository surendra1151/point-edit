# Point-and-Edit

Point at any element in your running React app, see exactly which component and source line rendered it, and jump straight to that code. Works on production builds too.

This is **Phase 0** of a larger tool. Later phases add AI-suggested edits with live before/after previews, a "CSS Detective" that explains why a style is overridden or a layout breaks, and handoff of changes to coding agents (Cursor, Claude Code, Codex, Antigravity) over MCP.

## Packages

| Package | What it does |
| --- | --- |
| [`@point-edit/vite-plugin`](packages/vite-plugin) | Tags every HTML JSX element with `data-pe-id="file:line:col:Component"` at build time. React production builds strip component names and source info; this keeps them. |
| [`@point-edit/react`](packages/react) | The Dev Mode overlay: hover outlines, inspector panel, component breadcrumbs, open in editor / GitHub, contrast check, props, instance highlighting. Renders in a Shadow DOM so it never clashes with your styles. |
| [`apps/playground`](apps/playground) | Demo app used for development, with deliberate contrast and layout bugs. |

## Usage

```bash
npm install -D @point-edit/vite-plugin
npm install @point-edit/react
```

```ts
// vite.config.ts
import pointEdit from "@point-edit/vite-plugin";

export default defineConfig({
  plugins: [pointEdit({ repoUrl: "https://github.com/you/your-app" }), react()],
});
```

```tsx
// main.tsx
import { PointEdit } from "@point-edit/react";

<>
  <App />
  <PointEdit enabled={import.meta.env.DEV} />
</>
```

Press **Shift+D** (or click the "Dev Mode" pill) and click any element.

| Key | Action |
| --- | --- |
| `Shift+D` | Toggle Dev Mode |
| `↑` / `↓` | Select parent / first child |
| `Esc` | Deselect |

### Open in editor

In dev, "Open in editor" uses Vite's built-in `/__open-in-editor`, which launches your running editor or the one in `LAUNCH_EDITOR`. The panel also offers VS Code, Cursor, Windsurf, or a custom URL template (for example `antigravity://file/{path}:{line}:{column}`). On a deployed site the same button opens the line on GitHub when `repoUrl` is set.

### Notes

- Only real HTML tags are tagged. Lowercase JSX inside a React Three Fiber `<Canvas>` (`mesh`, `group`, …) is left alone.
- The production build carries one `data-pe-id` attribute per element and no local file paths. Pass `tagInProduction: false` to the plugin to skip tagging in builds.
- Component props are shown in dev builds only (production minifies component names).

## Development

```bash
npm install
npm run dev        # playground on http://localhost:5180
npm run build      # build both packages
npm run typecheck
```

## Status

- [x] Phase 0: inspector and navigation
- [ ] Phase 1: AI preview (constrained patches, undo, before/after, Freeze)
- [ ] Phase 2: CSS Detective and patch export
- [ ] Phase 3: Workshop mode, MCP agent handoff with verification, 3D picking
- [ ] Phase 4: voice, shareable replays, npm release

License: to be decided.
