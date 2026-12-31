# Install

Run these in the folder with your app's `package.json`. Commit your work first.

## 1. Preview the setup

```sh
npx point-edit@beta init --dry-run
```

This lists the files it would change and changes nothing.

## 2. Run it

```sh
npx point-edit@beta init
```

It shows the same list and asks before it writes. It adds the plugin to your Vite config and turns it on, adds `<PointEdit />` next to your app, and installs the packages with npm, pnpm, Yarn or Bun, whichever your app uses.

## 3. Start your app

```sh
npm run dev
```

Restart the dev server if it was already running. Click the **Dev Mode** button in the corner of your app, or press <kbd>Shift</kbd> + <kbd>D</kbd>. The terminal shows the address too, such as `http://localhost:5173/?pointedit`.

## Turn it on or off

One setting in your Vite config is the switch:

```ts
pointEdit({ enabled: true })
```

Without it, or with `false`, there is no button, no shortcut and nothing added to your pages. `init` sets it to `true` for you.

Next: [make your first edit](/start/first-edit).

## Check the setup

```sh
npx point-edit@beta doctor
```

It checks the config, the entry file and the package versions. It changes nothing.

## Set it up by hand

Use this when `init` doesn't recognize your project: a custom config, several React roots, or an unusual entry file.

**Install both packages, on the same version:**

::: code-group

```sh [npm]
npm install -D @point-edit/vite-plugin@beta
npm install @point-edit/react@beta
```

```sh [pnpm]
pnpm add -D @point-edit/vite-plugin@beta
pnpm add @point-edit/react@beta
```

```sh [yarn]
yarn add -D @point-edit/vite-plugin@beta
yarn add @point-edit/react@beta
```

```sh [bun]
bun add -d @point-edit/vite-plugin@beta
bun add @point-edit/react@beta
```

:::

**Add the plugin:**

```ts
// vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import pointEdit from "@point-edit/vite-plugin";

export default defineConfig({
  plugins: [pointEdit({ enabled: true }), react()],
});
```

It's off until you set `enabled: true`. It works with `@vitejs/plugin-react` and `@vitejs/plugin-react-swc`.

**Add the component:**

```tsx
// src/main.tsx
import { createRoot } from "react-dom/client";
import { PointEdit } from "@point-edit/react";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <>
    <App />
    <PointEdit />
  </>,
);
```

Import the package by its name. An alias that points at its source files would put Dev Mode in your production build.

## Update

Keep the packages on the same version:

```sh
npm install -D @point-edit/vite-plugin@beta
npm install @point-edit/react@beta
```

Restart the dev server afterwards. The [changelog](https://github.com/surendra1151/point-edit/blob/main/CHANGELOG.md) says what's new, and whether there's anything to do first.

## Remove

Undo the two edits above, then:

```sh
npm uninstall @point-edit/vite-plugin @point-edit/react
```

Delete the `.point-edit/` folder too if you don't need its drafts.
