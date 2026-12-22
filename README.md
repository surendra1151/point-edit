# Point-and-Edit

Point at any element in your running React app, see exactly which component and source line rendered it, and change it: describe the change, preview it live, review the diff and write it to your code.

- **Inspect** any part of the page: its component, source line, code and styles.
- **Change it** with AI, by hand, or by dragging. Changes to your code can be undone.
- **Find out why** a style doesn't apply or a layout breaks, with one-click fixes to preview.
- **Hand it over** to Claude Code, Codex or another coding agent, or send it for review as a pull request.

It runs on your Vite dev server. Production builds leave it out unless you ask for it.

**You need** React 18 or 19, Vite 5 or newer, and Node 18 or newer. The packages are ES modules. Tailwind and an AI key are optional.

## Try it now

From the repository root with Node 22, run:

```sh
npm ci
npm run build
npm run dev -w examples/react-vite
```

Open Vite’s local URL, press **Shift+D**, then **C** from the canvas. Select the heading to see the source. No AI key required.

- Run `npm run docs` for the [interactive documentation](apps/docs).
- Try [all three example applications](examples) or run `npm run dev` for the full dashboard.
- To install in a separate project **before npm publication**, run `npm run pack:beta` and follow the [local CLI guide](packages/cli#before-publication).

## Packages

| Package | What it does |
| --- | --- |
| [`point-edit`](packages/cli) | CLI for previewing, applying and checking an installation. |
| [`@point-edit/vite-plugin`](packages/vite-plugin) | Tags every HTML JSX element with `data-pe-id="file:line:col:Component"` on the dev server, and serves the endpoints that read and write your code. |
| [`@point-edit/react`](packages/react) | The Dev Mode overlay: canvas, action bar, inspector dock, command bar, AI preview. Renders in a Shadow DOM so it never clashes with your styles. |
| [`@point-edit/core`](packages/core) | Framework-neutral pieces: the patch schema (validated on both sides) and the AI context format. |
| [`@point-edit/server`](packages/server) | The AI handler: element + request in, validated patch out. Use it as a serverless function for production. |
| [`apps/playground`](apps/playground) | Acme Console, a demo dashboard with a self-ticking "Try Point-and-Edit" checklist, a live canvas chart, and deliberate CSS bugs where they'd really happen. |

## Usage

These commands target the npm beta channel once published. To try the unpublished build now, follow [Development](#development). Use the same version of both packages and import the React package by name. A production alias pointing directly at the overlay source bypasses the plugin’s package substitution.

```bash
npx point-edit@beta init --dry-run
npx point-edit@beta init
npx point-edit@beta doctor
```

Run these inside the app. Restart Vite after confirmation. For a custom configuration, set up the packages manually instead.

```bash
npm install -D @point-edit/vite-plugin@beta
npm install @point-edit/react@beta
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
  <PointEdit />
</>
```

Press **Shift+D**, click the "Dev Mode" pill, add `?pointedit` to the URL, or call `PointEdit.open()`.

### Access

Dev Mode reads and writes your project's files, so it's limited to the developer running the dev server, with nothing to set up:

- **This computer only.** The dev server answers Point-and-Edit only for requests from the same computer: a loopback address, a local host name, and not forwarded by a proxy or tunnel. From anywhere else, even on the same Wi-Fi with `vite --host`, Dev Mode doesn't show and every `/__point-edit/*` endpoint answers 403.
- **Off in production.** A production build has none of Dev Mode: the plugin leaves its code out, so visitors download nothing extra. To ship it on purpose, for a staging or review build, set `pointEdit({ production: true })`. There it can inspect and preview but can't write files, and anyone who can load the page can open it, so keep such builds private. `pointEdit({ enabled: false })` turns it off everywhere, dev server included.
- **Other computers, by choice.** For a shared dev box or a remote container, set `pointEdit({ network: true })`. The dev server then prints an unlock link with an access token. Opening it once in a browser stores the token in an HttpOnly cookie and removes it from the address bar. Agents on other computers send it as `Authorization: Bearer <token>`. The token is made once per machine in `node_modules/.cache/point-edit/token`, or set with `POINT_EDIT_TOKEN` in `.env.local`. Neither is committed.

### Teams

Developers, designers and product people each see only the tools their team needs. Each person sets their team in their own `.env.local`, which Git ignores:

```bash
POINT_EDIT_TEAM=design   # or product; without it, developer
```

| | Developer | Design | Product |
| --- | --- | --- | --- |
| Inspect the page, preview AI changes, keep changes | ✓ | ✓ | ✓ |
| Change text, written to the code | ✓ | ✓ | ✓ |
| Change styles and sizes, written to the code | ✓ | ✓ | – |
| Canvas: move, duplicate and delete parts, new components | ✓ | ✓ | – |
| Design system: add, edit, approve | ✓ | ✓ | – |
| See the code | ✓ | ✓ | – |
| Code editor, AI code changes, deleting components with their files | ✓ | – | – |
| Send to agent | ✓ | – | – |
| Send for review | ✓ | ✓ | ✓ |

The Dev Mode bar shows the team, the overlay leaves out the other tools, and the dev server refuses them too. To change a team or add one, list its abilities (`preview`, `text`, `style`, `canvas`, `design`, `code:read`, `code`, `agent`, `review`). `false` turns Dev Mode off for that team:

```ts
pointEdit({ teams: { marketing: ["preview", "text"], product: false } })
```

Teams keep people to the tools they need; they aren't a lock. Anyone with the code can change their own `.env.local`. What reaches your main branch is decided by pull request review (below).

### Send for review

**Send for review** (in the Changes panel, or `/review`) turns what you changed with Point-and-Edit into a pull request, so nobody needs to know Git:

1. It lists the files Point-and-Edit changed (and design-system approvals), each with its diff. Your own edits in other files aren't included; files with outside edits are marked and unchecked. Selecting one includes the whole file. If a file changes while you review, inspect the new diff and select it again.
2. Kept changes nobody wrote to the code, for example a style change the Product team can't write, go in as a checklist of requests for a developer.
3. With a title and an optional note, it puts just those changes on a new branch from the latest default branch (`point-edit/<team>/<title>`) and opens the pull request with `gh`, or gives you the link to open it. Only requests, with no files: it opens a GitHub issue instead.

Your own branch, other edits and working folder are left as they are, and nothing is ever force-pushed. If the default branch changed the same lines since your copy, it says so: pull, check the page, and send again. A file that looks like it holds a key or password isn't sent.

**Make review the gate** (once, as a repository admin):

- Protect the default branch: *Settings → Branches → Add rule*, with "Require a pull request before merging" and "Require review from Code Owners".
- Add `.github/CODEOWNERS`, so the right team approves each part:

```
# Developers own the code; designers also approve the design system.
*                      @acme/developers
.point-edit/design/    @acme/design @acme/developers
src/theme.css          @acme/design @acme/developers
```

Pick a card on the **canvas** or click a part of the live page, then describe a change in the **command bar**. The AI's change previews live; keep it, compare before/after, or discard it.

Dev Mode opens on a **canvas** that covers the page: every component is a card showing its real UI, laid out as a hierarchy board (your app on top, what it renders beneath, joined by lines; long rows wrap into a grid), with repeated ones shown once as "×6". Pan by dragging the background or scrolling, zoom with pinch or Ctrl/Cmd + scroll, and fit everything with `Shift+1`. Selecting a card opens that component at its real size over the board, where hover outlines any part and a click selects it. The **Components** and **Elements** switches outline and tag every one of them (off at first). The **Elements** switch shows every element (buttons, headings, inputs, links, images, cards) as its own card, grouped by type. Double-click a card to enter it and see its headings, buttons and fields as cards. Cards are live copies styled by your page's own CSS and redraw as the page changes. The **Canvas / Live page** switch next to "Dev Mode" (or `C`) changes views. Selecting anything shows its **code** in the inspector: in dev, the component that contains it, read from your project, with the element's own lines highlighted.

| Key | Action |
| --- | --- |
| `Shift+D` | Toggle Dev Mode |
| `C` | Switch between the canvas and the live page |
| `Shift+1`, `+` / `-` | Canvas: fit everything, zoom in / out |
| `Cmd/Ctrl+K` | Focus the command bar (type `/` for commands) |
| `↑` / `↓` | Select parent / first child |
| `Delete` / `Backspace` | Delete the selected part, component or draft |
| `Cmd/Ctrl+D` | Full-size view: duplicate it |
| `Cmd/Ctrl+Z` | Canvas: undo the last change made on the preview |
| `Esc` | Deselect |
| `K` / `B` / `X` | Keep / before-after / discard the AI preview |
| `/select <name>` | Select a component by name |
| `/create <description>` | New component. Plain words work too: "create a pricing card below the stats" |
| `/apply`, `/send` | Write kept changes to source (diff first), or hand them to your coding agent |
| `/agent <request>` | Ask a coding agent (Claude Code, Codex or your own over MCP) to make a change to the selected part |
| Hold `V` | Talk (fills the command bar; nothing is sent until you press Enter) |
| `F` | Freeze: pause CSS and Web Animations, transitions, videos and requestAnimationFrame loops (R3F `useFrame`, canvas charts) |
| `/voice` | Read answers and preview summaries aloud (off by default; always shown as text too) |

### AI setup

No key yet? The dev server answers a few requests with built-in demo patches, so the whole flow works after cloning: "make it stand out", "make it a pill", "make the text bigger" and "use a dark style". The preview is labelled "demo answer"; any other request explains how to add a key. Pass `ai: { demo: false }` to turn this off.

For real answers, put your key in `.env.local`, next to your `vite.config.ts`, and restart the dev server. Check that Git ignores that file:

```bash
GROQ_API_KEY=your-key
# For another OpenAI-compatible provider:
# POINT_EDIT_BASE_URL=https://api.example.com/v1
# POINT_EDIT_MODEL=its-model-name
```

The Vite dev server reads it and calls the model; the key never reaches the browser. The default model is `openai/gpt-oss-120b` on Groq (strict structured outputs).

The AI only returns a small JSON patch (`addClass`, `removeClass`, `setStyle` on an allow-list of properties, `setText`), validated on the server and again in the page. New Tailwind classes are compiled on the fly by the dev server so the preview shows the real result.

**AI in a staging build.** A build that ships Dev Mode (`production: true`) has no dev server to ask, so AI is off there until you give it an endpoint of your own. [`@point-edit/server`](packages/server) makes one for any platform that takes a `Request` and returns a `Response`:

```ts
// a serverless function, e.g. at /api/point-edit
import { createPointEditHandler } from "@point-edit/server";

export default createPointEditHandler({ apiKey: process.env.GROQ_API_KEY });
```

```ts
// vite.config.ts
pointEdit({ production: true, aiEndpoint: "/api/point-edit" })
```

It has no sign-in or rate limit. Put your own in front of it, or anyone who finds the address can use your AI key.

### Editing on the full-size view

Select a part in a full-size view, on the page or in a draft, and change it right there:

- **Delete** it with `Delete`, `Backspace` or the trash button. Its condition (`{open && …}`) and imports only it used go too. Undo brings it back.
- Every delete asks first, in a popup that says how long it can be undone: until the dev server restarts.
- **Delete a whole component** from its card's `…` menu, or with the same key and button when it's selected. You choose: take it off the page and keep its file, or delete the file too, after a warning that you lose the component entirely. The file always stays while anything else uses it. The page's root can't be deleted.
- **Delete a draft** from its card, or at full size.
- **Duplicate** it with `Cmd/Ctrl+D` or the copy button. The copy goes right after it.
- **Change its text** by double-clicking the words. On the live page that's kept as a change, like any other, and text that comes from a prop says so instead. `Enter` or a click elsewhere saves, `Esc` doesn't. Text passed to a component (`<Card label="Total" />`) is changed where it's passed.
- **Resize** it by dragging its edges or corner. Sizes snap to the Tailwind scale, and to `w-full` at the container's edge.

The change is checked, then written at once; **Undo** or `Cmd/Ctrl+Z` takes it back. When it would break the code, nothing is written and you see why. Items made from a list and text that comes from data are changed in the code instead. If the code is shared by several copies on the page, they all change, and the message says how many. This needs AI turned on in the plugin options, though no AI is used.

### Zooming the full-size view

A card opens fitted to the screen. Scroll the mouse wheel to zoom at the pointer (10% to 800%), or use a pinch, `+` / `-`, or the buttons in the corner. To move around, drag anywhere on it; a click still selects. While **Move** is on, dragging moves parts instead, so drag the empty area, or hold Space or use the middle mouse button. `0` or **Fit** shows it all again, and the percentage goes to actual size. Selecting, dragging and dropping work at any zoom. While **Try it** is on in a draft, the wheel moves around instead, and Cmd/Ctrl + wheel zooms.

### Editing the code

Select anything and press **Edit** on its code (or double-click it) to change the source right there, with or without AI. The editor takes the inspector's place, next to the page or the card, and follows what you select.

- **Component or whole file.** It opens on the selected component with the element's lines marked; **Whole file** shows imports, types and helpers too. Drafts work the same way.
- **Save** (Cmd/Ctrl+S) runs the parse, type, lint, React, safety and accessibility checks, writes the file, and the page hot-reloads. A syntax error is never written. Other problems are marked on their lines and wait for **Save anyway**. **Undo save** puts the file back.
- **Nothing gets lost.** Unsaved edits survive a reload, and Dev Mode opens again after one if it was open. While a big app loads, a note at the bottom says so. If the file changed on disk since you opened it, you choose which version to keep. If a save stops the file compiling or blanks the page, the file is put back and your text stays in the editor.

### Apply to code and Send to editor

Kept changes collect in the **Changes** tab (or type `/changes`).

- **Apply to code** (`/apply`) shows a diff of every file first; nothing is written until you confirm. The dev server edits only the characters that change, so formatting and comments stay as they are. It writes class names in `className="…"`, template strings and `cn()`/`clsx()` string arguments, plain text, and the CSS of a `styled` component in the same file. All files are written or none: if one can't be (a full disk, a read-only file), the others stay as they were. After writing, the page hot-reloads and the overlay checks that it shows each change. **Undo apply** restores the files, unless you edited them since.
- **New components, by talking to the AI.** Click **New component**, or just say it in the command bar ("create a pricing card"). The AI gets your page first: its components, the project's rules, styles and reusable components, and the code of the components you select or mention. Then it decides after each message whether it knows enough. If not, it asks one thing at a time, right in the command bar, with a few replies to click; where it goes (or that it stays a draft) is always settled with you. Say it all at once ("a pricing card with three plans, below the stats") and it asks nothing. The component is drafted through the same checks, repair loop and AI review as code changes, and shows up under **Drafts**: rendered for real with your page's CSS, with none of your source touched. Keep talking to change or move it ("make it denser", "put it below the stats"). Placing it opens the diff: write it, choose **Somewhere else**, or keep the draft. What the AI knows about the page and project is kept, word for word, until either changes, so nothing is read twice and providers that cache prompts can reuse it.
  - **Saved in your repo.** Each draft is a real component file in `.point-edit/drafts/`, with a JSON file of its details next to it, so two people adding drafts never edit the same file. Commit the folder to keep drafts, or edit them in your editor. A component file put there by any other tool is picked up as a draft. Tailwind scans the folder too; to keep draft classes out of your production CSS, add `@source not "../.point-edit";` to your stylesheet.
  - **Put it on the page.** Open any card's **⋯** menu: **Add beside…** (pick a component and where) or **Replace with…**. Or drag the link handle onto a card. Both are precise source edits with no AI. Beside or in place of a component, the edit goes in the file that uses it, so `<Sidebar />` gets its neighbour in `App.tsx`. The app's root component only takes things inside it, and one item of a list can't be changed alone.
  - **Wire it (AI)** to an element by dropping the handle on it: **Show it on click** or **Open in a dialog**, through the guarded code-change pipeline.
  - **Share a draft with your team.** **Share** on its card opens a pull request with only that draft (and drafts inside it), on a branch of its own. It shows the repository and the files first. Your branch, staged files and unfinished work aren't touched, and a teammate's change on that branch is never overwritten. Whoever can read the repository can see it; teammates get it on their canvas with `git pull`. It opens the pull request with the GitHub CLI (`gh`) when that's installed, else it gives you the link. If you never committed your own copy, delete or commit it before you pull the merged draft.
  - **Owner and status.** A card shows who made the draft (their name in Git) and whether it's a draft, in review or approved. Sharing puts it in review, and so does changing the code of an approved one.
  - **Design system.** The third tab reads your code and shows every component of the project (not only this page's) and every color, text size, weight, font, spacing and corner it uses: how often, and where, with a link to each line. It includes your own Tailwind v4 `@theme`. Nothing to set up or keep in step, and it works with AI off.
  - **Approve** the components and values your team should use. Each approval is a small file in `.point-edit/design/`, so commit them and they're reviewed and shared like code. When an approved component or value changes, its card says so until someone approves it again.
  - **Nearly the same** lists values that were probably meant to be another one: `#64748b` next to `slate-500`, one `rounded-md` among many `rounded-lg`.
  - **Change it from there.** Click a value to edit it, replace it everywhere, or delete it; **New color** (text size, corner and so on) adds one to your theme, and **Add to theme** gives a name to a value written out in the code. You see every file that changes before anything is written, and you can undo it. A value in use can only be deleted with another to take its place, and not at all while something it can't change safely still needs it (a draft, an `.mdx` page, a file that doesn't parse). It says which places it left alone, such as a color passed to a chart library, and where class names are put together while the app runs. No AI is involved.
  - Every choice becomes a reviewed plan. Nothing is written until you confirm, the page must compile and render afterwards, and Undo removes the new file again. **Create file** writes a draft without using it anywhere yet.
  - **Open a draft full size** by clicking its preview: the inspector opens and its parts can be selected, styled and moved like the page's. **Try it** lets you use it instead.
- **Rearranging a component.** In a full-size view, turn on **Move** and drag a part to a new place, or select it and use the arrows. With Move off (the default), dragging only selects, so nothing moves by accident. The JSX moves; nothing is positioned by coordinates. Its margins follow its new neighbours, and the result is measured for overlaps before you can write it.
  - **Copy or move…** sends an element to another component, with the imports it needs. If it uses variables the other component doesn't have, moving is refused; copying can adapt it with AI.
  - **Tidy layout** asks the AI for better spacing, alignment and order, as a reviewed change.
  - **Matching elements.** Keep a styling change and, if other elements looked exactly the same (in a parent or its children), you're asked whether to update them too.
  - **Hand it over.** The review card can also copy the exact diff for your editor or send it to your coding agent.
- **New elements.** **Add element** opens a palette: heading, text, button, link, field, image, badge, list, divider and box.
  - **Components too.** The same panel lists your drafts and the page's components, to drag in whole.
  - **Joining the layout.** Drag one into a component's or a draft's full-size view. Over or between items, a blue line shows where it goes, in the direction they flow.
  - **Free placing.** In empty space, including beside an item, it goes exactly where you drop it. A ghost shows the spot, with the distance to the container's top, right, bottom and left borders. Distances snap to the Tailwind spacing scale and are written from the nearest sides (`absolute top-6 right-8`), and the container becomes `relative`. A component gets a positioned wrapper. Turn on **Move** and drag it again to adjust, or back between items to rejoin the layout. Hold **Alt/Option** to switch between the two. Free positions don't reflow on small screens, so use them for things that really sit apart.
  - **On a small card.** Pick before, after, or inside (first or last). With a card selected, Enter on an element does the same.
  - **Its look.** It's written with no AI and copies the classes of the most similar element nearby: the one you dropped it next to, its siblings, then the component, then the page. If you describe it in the palette, the AI writes it instead, through the code-change guard rails.
  - **Fit check.** Before anything is written, a stand-in for the element is put in the real layout for a moment and measured. It flags overlapping other elements (tooltips and menus included), sticking out of its container, being clipped, having no size, or pushing other elements into each other. A failure blocks **Write** until you tick **Place it anyway**. After writing, the layout is measured again, and anything that changed is shown next to Undo.
  - **Start blank.** In **New component**, give a name and click **Start blank** for an empty box to fill with elements, no AI needed.
- **Code changes** for what styling can't do (a dropdown, a modal, a new field): Point-and-Edit warns first, and if you agree the AI edits that component's file. `/code <request>` asks for one directly. Guard rails, in order:
  - **Context.** The AI gets your team's rules and skills (`AGENTS.md`, `CLAUDE.md`, `.claude/skills/*/SKILL.md` that match the request, and `.point-edit/skills/*.md`), the React, TypeScript and Tailwind versions and installed packages from `package.json`, a built-in accessible pattern for the request (menu, dialog, tabs, tooltip, disclosure, switch, form field), and an example of that pattern already in your code.
  - **Targeted edits.** The AI returns exact search-and-replace snippets, never a whole new file, so nothing outside them can change.
  - **Strict checks.** The change must parse, type-check with your TypeScript and `tsconfig`, pass your ESLint config when you have one, follow the rules of React (hooks, effect cleanup, list keys), stay safe (no raw HTML, `eval`, network calls, navigation, unknown imports or removed exports), and stay accessible. Only problems the change adds count.
  - **Repair and review.** Failed checks go back to the AI, up to four tries in all, then a second AI pass reviews the diff and its errors go back too. If it still fails, nothing changes.
  - **You decide.** The card shows the diff, the checklist (Parses ✓ Types ✓ Lint ✓ …), the review notes and the context used. Nothing is written until you confirm.
  - **After writing.** The dev server compiles the file and the page must still render it. Otherwise the write is undone by itself. Undo is always there.
- **Send to editor** (`/send`) copies a prompt for Cursor, Claude Code, Codex or any agent, and opens the file at the line. Changes that can't be written exactly go here: inline style values, class names computed in code, library markup, and a change to one instance of a repeated component (its JSX line is shared, so the change belongs where that instance is used).

### Page events

The overlay fires a `point-edit` event on `window` as you go (`select`, `diagnose`, `preview`, `keep`, `apply`, `send`, `verified`), so a page can follow along; the playground's checklist uses them:

```ts
window.addEventListener("point-edit", (e) => console.log((e as CustomEvent).detail.type));
```

### Questions, voice and canvases

Ask a question about the selection, typed or spoken, such as "why is this overflowing?" or "what's wrong here?". CSS Detective prioritizes matching findings for overflow, stacking, contrast and class-related questions. General questions show the top finding. Diagnose shows all findings. These checks describe current styles and cannot establish who changed them or when. Voice uses the browser's speech recognition and synthesis and loads only when first used; Chrome's recognition sends audio to Google, and Firefox has none, so the mic hides there.

Selecting a `<canvas>` says what it is (a three.js or React Three Fiber scene, a chart, or a plain canvas) and which component renders it. What it draws isn't made of page elements, so the AI won't patch it; edit its container, or send the request to your agent with `/agent`. Picking meshes inside 3D scenes isn't supported yet.

### Send to agent

**Send to agent** in **Changes**, or `/agent <request>` with a part selected, hands work to a coding agent. Once it's there, start **Claude Code** or **Codex** on it from the panel, or let your own agent pick it up over MCP (below).

Starting one runs the `claude` or `codex` command that's installed on your computer, in your project, with your own login and plan. The panel shows what it's doing, with **Stop**. After, you see the diff of the files it edited, the page is checked for the change, and **Undo its edits** (or Cmd/Ctrl+Z) puts the files back, unless you've edited them since. Stopped half way, it leaves what it had changed there to review or undo. Tick **Start Claude Code whenever I send to agent** to skip the choice next time.

- Claude Code can only read, search and edit files in the project: it can't run commands, use the web or open `.env` files, and your own Claude settings, hooks and MCP servers aren't loaded.
- Codex works through a shell, so it runs in its own sandbox: it can write in the project only, without network. If it changes a file without saying so, the panel lists that file as not covered by Undo.
- It stops after 10 minutes, one runs at a time, and it can only be started from the computer running the dev server by a team that has `agent`.
- If the command is somewhere unusual, set `POINT_EDIT_CLAUDE` or `POINT_EDIT_CODEX` to its full path when you start the dev server.

#### Your own agent, over MCP

The Vite dev server also serves an MCP endpoint, printed at startup. Connect your agent once:

```bash
claude mcp add --transport http point-edit http://localhost:5173/__point-edit/mcp
```

Cursor and Codex take the same URL as a streamable HTTP server. An agent on another computer (with `network: true`) also sends `Authorization: Bearer <token>`. Nothing leaves the page until you click **Send to agent** on a kept change, or type `/agent <request>` with a part selected. **Changes** then shows it waiting; **Cancel** or **Take back** withdraws it.

The agent gets two tools: `list_changes` (each change with its file, line, component chain, exact ops, scope and a source snippet) and `complete_change`. When the agent calls `complete_change`, the open page waits for the hot reload and checks the result: the agent is told "Verified", or exactly what is missing or what changed on other instances, so it can fix it. Endpoints refuse cross-origin requests and requests from other computers.

### Open in editor

In dev, "Open in editor" opens the file at its line. **Auto** uses the editor in `LAUNCH_EDITOR` when that's set, else the one that's running, else one that's installed, and says so when it finds none. Or pick VS Code, Cursor or Antigravity in the panel. The dev server runs the editor's own command, so the browser doesn't ask first (where the command can't be found, such as on Windows or in a container, a picked editor is opened by its link instead). Cursor's recent versions call themselves "Grok Build" on macOS; it's the same app. There's also a custom URL template (for example `zed://file/{path}:{line}:{column}`). On a deployed site the same button opens the line on GitHub when `repoUrl` is set.

### Apps without Tailwind

Inspecting, the code editor, deleting, duplicating, moving, text edits and AI code changes work with any styling. Some things are written as Tailwind classes, so without Tailwind:

- A style change is written into the element's `styled` component when that's CSS text in the same file (styled-components, Emotion, Linaria), with the same diff, checks and undo. It's refused, with the reason, when the styles live in another file or a stylesheet, the value depends on a prop, or other elements share the styled component. Dev Mode says so when you select the element, and again on the preview. Those changes go to your editor or agent, or ask for a code change: `/code make the padding larger`.
- Resizing by dragging is refused, with a note saying why.
- New elements go to the nearest place in the layout and start without classes, with the page's own look. The canvas says so; select one and describe how it should look.
- The design system lists what your code uses, but adding or swapping named values needs a Tailwind theme, and it says so.

Drafts live in `.point-edit/drafts/`. If your CSS-in-JS plugin only processes some folders (Linaria's `include`, for example), add that one, or drafts can't render in their preview.

### Notes

- HTML tags are tagged, and so are styled ones defined in the same file (`styled.div`, `styled("div")`, `styled(motion.div)`) and `<motion.div>`. A styled component imported from another file, or `styled(SomeComponent)`, isn't: selecting it shows the nearest component around it. Lowercase JSX inside a React Three Fiber `<Canvas>` (`mesh`, `group`, …) is left alone.
- Production builds have no `data-pe-id` tags by default. `tagInProduction: true` adds them, for staging or preview builds that only your team can reach: they show file names inside your project, never a path on your computer.
- Component props are shown in dev builds only (production minifies component names).

## Development

Use Node 22 and a Git checkout for this repository. The browser suite runs on port 5181 against a temporary copy of the committed playground source, the working Vite config and the current library. Keep your local demo running on 5180. Local drafts, .env files and uncommitted demo source edits stay outside the test app.

```bash
npm install
npm run dev        # playground on http://localhost:5180
npm run build      # build all packages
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

## Recovery during the beta

Keep a Git checkpoint before editing. The tab remembers up to 30 recent writes. Undo relies on server memory and expires when the dev server restarts. If an ordinary disk write fails, Point-and-Edit tries to restore earlier files in the operation. If restoration fails, keep the backup path shown in the error and compare it with your working tree before retrying. A process crash or power loss can interrupt a multi-file change.

## Status

Beta channel: 0.1.0-beta.1. Tested in Chromium on macOS and Linux, and in Firefox and WebKit (Safari's engine) on macOS. Not tested on Windows. Planned: animation edits, and picking objects inside 3D scenes.

License: [MIT](LICENSE).
