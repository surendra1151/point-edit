# Point-and-Edit documentation

The site is made with [VitePress](https://vitepress.dev). Each page is a Markdown file in this folder; the menu is in `.vitepress/config.mts` and the theme in `.vitepress/theme`.

From the repository root, with Node 22:

```sh
npm ci
npm run docs        # read and edit it, updating as you type
npm run docs:build  # build it into apps/docs/dist
```

The build stops if a link between pages is broken.

## Pictures

Pictures are in `public/shots` and clips in `public/clips`. They show the real interface, so take new ones when it changes. Keep pictures as WebP and clips under 500 KB. The launch video, `clips/launch.mp4`, is the exception; the main README links to it too, so keep it under 10 MB.

## Check and publish

Build the library, the docs and the examples, install Playwright's Chromium, then run `npm run test:onboarding`.

GitHub Pages serves the site from `/point-edit/`. Test that version with `npm run docs:pages` and `node scripts/onboarding.mjs --pages`. The Pages workflow is started by hand and checks the npm tags first. See [the release runbook](../../RELEASING.md).
