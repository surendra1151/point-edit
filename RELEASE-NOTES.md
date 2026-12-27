# Point-and-Edit 0.1.0-beta.3

Point-and-Edit is an MIT-licensed visual editor for existing React and Vite apps. Select an element in the browser, see the component that rendered it and diagnose a layout problem. Preview a fix and review the source change in Git.

This beta works with your component library, edits translated text, and checks AI-made components before you see them.

## New

- **Component libraries.** Select the parts that Mantine, Chakra, MUI, Ant Design or any other library draws. Keep a style change and choose **Write with AI**: it's written with that component's own options, and the page is measured afterwards.
- **Translated text.** Type over text that's kept in language files, on the page or the canvas. You see every file that changes before it's written.
- **AI components that fit.** The AI writes from your own components, library, theme and data. Each new component is checked and tried in a real browser first.
- **Code changes that know your project.** The AI sees what a component is connected to, and the hooks, stores and pages your files share.
- **Backup models.** Add up to two, from the same provider or another.

## Fixed

- Canvas previews match the page in more projects, with dark themes and library themes.
- Dev Mode works beside open dialogs, and opens in apps that redraw all the time.
- Two causes of the dev server not starting: another version of the MCP library, and a Vite config loaded as CommonJS.

The [changelog](https://github.com/surendra1151/point-edit/blob/main/CHANGELOG.md) has the full list.

## Update

Keep all Point-and-Edit packages on the same version.

```sh
npm install -D @point-edit/vite-plugin@beta
npm install @point-edit/react@beta
```

New AI components are tried in Chromium. Install it once:

```sh
npx playwright install chromium
```

A key in `GROQ_API_KEY` still works. The new name is `POINT_EDIT_API_KEY`.

There is no stable version yet, so npm also gives a beta to installs that name no version. Use the explicit beta channel.

## Try it

In a React + Vite app with a Git checkpoint, run the following commands.

```sh
npx point-edit@beta init --dry-run
npx point-edit@beta init
npx point-edit@beta doctor
npm run dev
```

Press **Shift+D**, then **C** to select a live element. Try the [Tailwind example](https://github.com/surendra1151/point-edit/tree/main/examples/react-tailwind) to find a padding conflict. Inspection and CSS diagnosis work without an AI key.

## What to expect

- The setup CLI handles common single-root JSX and TSX apps. Use [manual installation](https://surendra1151.github.io/point-edit/start/install#set-it-up-by-hand) for custom layouts.
- Draft components, inspect shared styles and prepare changes for review. Direct canvas edits can write immediately. Undo history expires when the dev server restarts.
- This beta targets trusted local development. Default production builds exclude the overlay. Keep opt-in review builds private.
- Tested installation matrix: React 18 and 19 with Vite 5 through 8 using npm on Node 22. AI and coding-agent browser tests use stand-ins.

[Documentation](https://surendra1151.github.io/point-edit/) · [Report an issue](https://github.com/surendra1151/point-edit/issues/new) · [Private reports](https://github.com/surendra1151/point-edit/security/policy)

Please include your React, Vite and Node versions, browser, steps to reproduce and expected result. Remove private code and credentials from examples.
