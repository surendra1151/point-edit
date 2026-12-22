# Point-and-Edit 0.1.0-beta.1

Point-and-Edit is an MIT-licensed visual editor for existing React and Vite apps. Select an element in the browser, see the component that rendered it and diagnose a layout problem. Preview a fix and review the source change in Git.

This is the first public release. npm also assigned the latest tag to this beta. Use the explicit beta channel for testing.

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

- The setup CLI handles common single-root JSX and TSX apps. Use [manual installation](https://surendra1151.github.io/point-edit/#install) for custom layouts.
- Draft components, inspect shared styles and prepare changes for review. Direct canvas edits can write immediately. Undo history expires when the dev server restarts.
- This beta targets trusted local development. Default production builds exclude the overlay. Keep opt-in review builds private.
- Tested installation matrix: React 18 and 19 with Vite 5 through 8 using npm on Node 22. AI and coding-agent browser tests use stand-ins.

[Documentation](https://surendra1151.github.io/point-edit/) · [Report an issue](https://github.com/surendra1151/point-edit/issues/new) · [Private reports](https://github.com/surendra1151/point-edit/security/policy)

Please include your React, Vite and Node versions, browser, steps to reproduce and expected result. Remove private code and credentials from examples.
