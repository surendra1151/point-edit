# point-edit

Configure Point-and-Edit in a React + Vite app. After the beta is published, run these from the directory containing the app's package.json.

```sh
npx point-edit@beta init --dry-run
npx point-edit@beta init
npx point-edit@beta doctor
```

Review the proposed changes and confirm. Restart Vite and press **Shift+D**. No AI key is required.

## Before publication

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
