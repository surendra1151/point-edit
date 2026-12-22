# Point-and-Edit 0.1.0-beta.2

Point-and-Edit is an MIT-licensed visual editor for existing React and Vite apps. Select an element in the browser, see the component that rendered it and diagnose a layout problem. Preview a fix and review the source change in Git.

Update to this version if you use TypeScript 7. In the first beta, edits on the canvas failed there.

## Fixed

- Edits work in apps with TypeScript 7.1, which new Vite apps can install.
- In apps made from Vite's template, adding an element is no longer refused, and real type errors are caught.
- In a draft, elements and components can go before or after one of your own components.
- The hover outline goes away when the pointer leaves the page.
- In the change review, the red and green rows reach the end of long lines.

## Update

Keep all Point-and-Edit packages on the same version.

```sh
npm install -D @point-edit/vite-plugin@beta
npm install @point-edit/react@beta
```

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

- The setup CLI handles common single-root JSX and TSX apps. Use [manual installation](https://surendra1151.github.io/point-edit/#install) for custom layouts.
- Draft components, inspect shared styles and prepare changes for review. Direct canvas edits can write immediately. Undo history expires when the dev server restarts.
- This beta targets trusted local development. Default production builds exclude the overlay. Keep opt-in review builds private.
- Tested installation matrix: React 18 and 19 with Vite 5 through 8 using npm on Node 22. AI and coding-agent browser tests use stand-ins.

[Documentation](https://surendra1151.github.io/point-edit/) · [Report an issue](https://github.com/surendra1151/point-edit/issues/new) · [Private reports](https://github.com/surendra1151/point-edit/security/policy)

Please include your React, Vite and Node versions, browser, steps to reproduce and expected result. Remove private code and credentials from examples.
