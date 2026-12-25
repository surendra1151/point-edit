# Command-line tool

`point-edit` sets up an app and checks the setup. Run it in the folder with your app's `package.json`.

```sh
npx point-edit@beta <command>
```

| Command | What it does |
| --- | --- |
| `init` | Shows the changes, asks, then sets up the app |
| `doctor` | Checks the config, entry file and package versions. Changes nothing |
| `verify <local-url>` | Compares a page with approved screenshots. [See below](#check-a-page-s-look) |
| `--help` | Shows the help |
| `--version` | Shows the version |

## init options

| Option | What it does |
| --- | --- |
| `--dry-run` | Shows the changes without making them |
| `--yes`, `-y` | Doesn't ask |
| `--no-install` | Edits the files, but doesn't install packages |
| `--local <folder>` | Uses [packages you built yourself](https://github.com/surendra1151/point-edit/tree/main/packages/cli#local-tarballs) |

## What it can set up

- One entry file named `main` or `index`, in the root or `src`, ending in `.jsx` or `.tsx`, with one `createRoot(…).render(…)` call.
- A Vite config that's an ES module: a plain object or a simple `defineConfig`. If there's none, it creates `vite.config.mjs`.
- npm, pnpm, Yarn or Bun, from `packageManager` or your lockfile.

For anything else, [set it up by hand](/start/install#set-it-up-by-hand).

**In a monorepo** where the app doesn't name its package manager, use `--no-install` and install from the root.

## Check a page's look

Install Playwright in your app once, with `npm install -D playwright` and `npx playwright install chromium`. With your app running:

```sh
npx point-edit@beta verify http://localhost:5173/cart
```

It takes a picture at phone, tablet and desktop size, and fails if the page changed, throws an error or runs off the side. The first run fails until you look at the pictures and approve them with `--update`. Screenshots are saved in `.point-edit/verification/` and may show private data.

## If installing fails

`init` tries to put back the files it edited and your lockfile. It doesn't clean up `node_modules`, so commit your work first.
