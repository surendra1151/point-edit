# Point-and-Edit

Point at any element in your running React app, see exactly which component and source line rendered it, and change it: describe the change, preview it live, review the diff and write it to your code.

- **Inspect** any part of the page: its component, source line, code and styles.
- **Change it** with AI, by hand, or by dragging. Changes to your code can be undone.
- **Find out why** a style doesn't apply or a layout breaks, with one-click fixes to preview.
- **Hand it over** to Claude Code, Codex or another coding agent, or send it for review as a pull request.

**[Read the documentation](https://surendra1151.github.io/point-edit/)**

![Dev Mode on a dashboard: a card is selected, and the inspector shows its component and code](apps/docs/public/shots/live.webp)

It runs on your Vite dev server. Production builds leave it out unless you ask for it.

**You need** React 18 or 19, Vite 5 or newer, and Node 18 or newer. The packages are ES modules. Tailwind and an AI key are optional.

## Usage

In your app's folder:

```bash
npx point-edit@beta init --dry-run   # see what it would change
npx point-edit@beta init             # set it up
npm run dev
```

Click the **Dev Mode** button in your app, or press **Shift+D**. `init` turns it on in your Vite config with `pointEdit({ enabled: true })`; without that it stays off. Custom setup? [Add the plugin and component by hand](https://surendra1151.github.io/point-edit/start/install#set-it-up-by-hand).

If the npm beta isn't available, use the [local build](packages/cli#local-tarballs).

## Documentation

| | |
| --- | --- |
| **Start** | [What it is](https://surendra1151.github.io/point-edit/start/what-is-it) · [Install](https://surendra1151.github.io/point-edit/start/install) · [Your first edit](https://surendra1151.github.io/point-edit/start/first-edit) |
| **Guides** | [The workspace](https://surendra1151.github.io/point-edit/guides/canvas) · [Inspect](https://surendra1151.github.io/point-edit/guides/inspect) · [Fix CSS problems](https://surendra1151.github.io/point-edit/guides/diagnose) · [Change with AI](https://surendra1151.github.io/point-edit/guides/change-with-ai) · [Edit parts](https://surendra1151.github.io/point-edit/guides/edit-parts) · [Edit the code](https://surendra1151.github.io/point-edit/guides/edit-code) · [Add elements](https://surendra1151.github.io/point-edit/guides/add-elements) · [Create components](https://surendra1151.github.io/point-edit/guides/create-components) · [Design system](https://surendra1151.github.io/point-edit/guides/design-system) · [Review and undo](https://surendra1151.github.io/point-edit/guides/review-and-undo) |
| **AI and agents** | [Set up AI](https://surendra1151.github.io/point-edit/ai/setup) · [Claude Code and Codex](https://surendra1151.github.io/point-edit/ai/agents) · [Your own agent](https://surendra1151.github.io/point-edit/ai/mcp) |
| **Teams** | [Team roles](https://surendra1151.github.io/point-edit/teams/roles) · [Send for review](https://surendra1151.github.io/point-edit/teams/send-for-review) · [Who can open it](https://surendra1151.github.io/point-edit/teams/access) |
| **Reference** | [Plugin options](https://surendra1151.github.io/point-edit/reference/plugin) · [Component](https://surendra1151.github.io/point-edit/reference/component) · [Environment variables](https://surendra1151.github.io/point-edit/reference/environment) · [Commands](https://surendra1151.github.io/point-edit/reference/commands) · [Shortcuts](https://surendra1151.github.io/point-edit/reference/shortcuts) · [Production builds](https://surendra1151.github.io/point-edit/reference/production) |
| **Help** | [Troubleshooting](https://surendra1151.github.io/point-edit/help/troubleshooting) · [Known limits](https://surendra1151.github.io/point-edit/help/limits) |

The pages are Markdown files in [`apps/docs`](apps/docs), so you can read them here too.

## Good to know

- **Only your computer can use it.** Requests from other computers are refused unless you [let them in](https://surendra1151.github.io/point-edit/teams/access).
- **It's not in production builds** unless you [ask for it](https://surendra1151.github.io/point-edit/reference/production).
- **It's a beta.** Commit your work before you start: undo ends when the dev server restarts.

## Try it now

From the repository root with Node 22, run:

```sh
npm ci
npm run build
npm run dev -w examples/react-vite
```

Open Vite’s local URL, press **Shift+D**. Select the heading, and open **Code** to see the source. No AI key required.

- Run `npm run docs` to read the [documentation](apps/docs) on your computer.
- Try [all three example applications](examples) or run `npm run dev` for the full dashboard.
- To install in a separate project **from local tarballs**, run `npm run pack:beta` and follow the [local CLI guide](packages/cli#local-tarballs).

## Packages

| Package | What it does |
| --- | --- |
| [`point-edit`](packages/cli) | CLI for previewing, applying and checking an installation. |
| [`@point-edit/vite-plugin`](packages/vite-plugin) | Tags every HTML JSX element with `data-pe-id="file:line:col:Component"` on the dev server, and serves the endpoints that read and write your code. |
| [`@point-edit/react`](packages/react) | The Dev Mode overlay: canvas, action bar, inspector dock, command bar, AI preview. Renders in a Shadow DOM so it never clashes with your styles. |
| [`@point-edit/core`](packages/core) | Framework-neutral pieces: the patch schema (validated on both sides) and the AI context format. |
| [`@point-edit/server`](packages/server) | The AI handler: element + request in, validated patch out. Use it as a serverless function for production. |
| [`apps/playground`](apps/playground) | Acme Console, a demo dashboard with a self-ticking "Try Point-and-Edit" checklist, a live canvas chart, and deliberate CSS bugs where they'd really happen. |

## Development

Use Node 22 and a Git checkout for this repository. The browser suite runs on port 5181 against a temporary copy of the committed playground source, the working Vite config and the current library. Keep your local demo running on 5180. Local drafts, .env files and uncommitted demo source edits stay outside the test app.

```bash
npm install
npm run dev        # playground on http://localhost:5180
npm run build      # build all packages
npm run docs       # the documentation site, updating as you edit
npm run typecheck
npm test           # unit tests (Vitest): patch validation, AI handler, Babel tagging, board layout, page tree, CSS Detective parsing
npx playwright install chromium
npm run test:e2e   # isolated Chromium by default, or set E2E_BROWSER=firefox or webkit
npm run test:production  # check the default playground bundle
npm run test:consumer -- 19 8  # install the five tarballs in a temporary React 19 / Vite 8 project
npm run size       # overlay chunk budget: 40 KB minified and gzipped
```

CI checks React 18 and 19 against Vite 5, 6, 7 and 8 on Node 22. The consumer smoke test needs npm registry access. It checks TypeScript, default production exclusion, private review instrumentation and opening the overlay. The full playground suite uses Chromium with simulated AI and coding agents.

What changed in each version is in [CHANGELOG.md](CHANGELOG.md), how to publish one in [RELEASING.md](RELEASING.md), and how to report a security problem in [SECURITY.md](SECURITY.md).

## Status

Beta channel: 0.1.0-beta.3. Tested in Chromium on macOS and Linux, and in Firefox and WebKit (Safari's engine) on macOS. Not tested on Windows. Planned: animation edits, and picking objects inside 3D scenes.

License: [MIT](LICENSE).
