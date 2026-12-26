# point-edit

Configure Point-and-Edit in a React + Vite app. Run these from the directory containing the app's package.json.

```sh
npx point-edit@beta init --dry-run
npx point-edit@beta init
npx point-edit@beta doctor
```

Review the proposed changes and confirm. Restart Vite and press **Shift+D**. No AI key is required.

## Local tarballs

From a checkout of Point-and-Edit, run `npm ci` and `npm run pack:beta`. In a separate npm project, replace the path below with your checkout.

```sh
PE=/absolute/path/to/point-edit
node "$PE/packages/cli/cli.mjs" init --local "$PE/dist/beta"
node "$PE/packages/cli/cli.mjs" doctor
```

The local option uses all four library tarballs as file dependencies. Keep that folder available for reinstalls. Use registry versions before sharing a project outside your machine.

## Behavior

- Supports one entry named main or index in the root or src, with a JSX or TSX extension and a single createRoot render call. Supports ESM Vite object configs and simple defineConfig callbacks. A missing config gets a new vite.config.mjs.
- Run `init --yes` to skip confirmation, `--dry-run` to preview without writing or `--no-install` to update the manifest and source only.
- Chooses npm, pnpm, Yarn or Bun from the app's packageManager or lockfile, falling back to npm. The version check expects a node_modules install. In a monorepo use --no-install and install from the workspace root if the app does not declare its package manager.
- On installation failure, init attempts to restore the files it edited and the app's lockfile. Package manager side effects, node_modules and parent workspace changes are outside this rollback. Start with a Git checkpoint.
- Doctor checks the recognized configuration, entry and installed package versions without starting a server. For custom setups follow the [manual integration](https://github.com/surendra1151/point-edit#usage).

MIT

## Visual verification

Start a local app with deterministic data. From the app directory, install Playwright and its Chromium binary once. Use the CLI from this checkout or an installed package containing the verify command.

```sh
npm install -D playwright
npx playwright install chromium
point-edit verify http://localhost:5173/cart
# Inspect the three PNGs before accepting the baseline
point-edit verify http://localhost:5173/cart --update
# Repeat this command in CI
point-edit verify http://localhost:5173/cart
```

The first check fails until you approve a baseline. Each run opens a fresh Chromium context per viewport (390×844, 768×1024 and 1440×900). Use the exact final URL, including the port. Set `POINT_EDIT_READY` to a selector that appears when asynchronous data is ready. The browser has no saved login. Use only trusted local apps and test data.

The command prints the artifact directory and saves full-page PNGs and a JSON report under `.point-edit/verification/<url-hash>/`. Screenshots may contain sensitive data. Keep actuals and reports private. Share only reviewed baseline PNGs with CI. Missing baselines, changed image dimensions, any pixel with an RGB channel difference above 16, uncaught page errors, document overflow and suspected horizontal clipping fail the check. An update skips image comparison but refuses to replace baselines when layout or runtime checks fail.

Use identical browser versions, fonts and OS for comparisons. CSS animations are disabled during capture. Freeze live charts, timers and remote data in the fixture. These tests check the initial rendered state of the specified route and can flag intentional clipping. They do not exercise interactions or guarantee accessibility.
