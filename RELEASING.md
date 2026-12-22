# Public beta runbook

This release ships the CLI and four MIT packages together. Use Node 22 and npm 11. All public writes are explicit. Neither a push nor a PR publishes packages or deploys the site.

## 1. Check ownership and source

- Sign in locally with `npm login`, then run `npm whoami` and `npm org ls point-edit`. Verify publish permission for the organization and the separate unscoped CLI. Set up npm two-factor authentication. An unpublished name is not a reservation.
- In the repository’s [Pages settings](https://github.com/surendra1151/point-edit/settings/pages), select **GitHub Actions** as the source. The workflow uses the repository environment and GitHub’s deployment token. No external hosting credentials are needed.
- For a new beta number, run `node scripts/version.mjs 0.1.0-beta.2` with the desired version and `npm install --package-lock-only`. Update the changelog, release notes and commands below.
- Merge the reviewed code into main after CI passes, including all eight React/Vite install jobs. Use a fresh checkout of the exact merged commit. Review the Git diff and confirm a clean working tree. Keep local playground drafts, environment files and private planning documents out of the release.

## 2. Rehearse without publishing

```sh
npm ci
npm run beta:check
npm run typecheck
npm test
npm run size
npx playwright install chromium
npm run test:production
npm run examples:build
npm run docs:build
npm run test:onboarding
npm run docs:pages
node scripts/onboarding.mjs --pages
node scripts/e2e.mjs --retries=0
npm run test:consumer -- 18 5
npm run test:consumer -- 19 8
```

The beta check builds the library, packs all workspaces intended for distribution, rehearses npm publication offline, checks package files and writes sizes and integrity values to `dist/beta/manifest.json`. Review the archive contents. Consumer tests use local archives in temporary projects. Neither check proves registry ownership.

## 3. Publish the reviewed archives

From that same checkout use the exact files below, in order. Wait for each success. Stop on an error. Complete any npm approval prompts locally. Do not use a bare publish command or the latest tag.

```sh
npm publish ./dist/beta/point-edit-core-0.1.0-beta.2.tgz --access public --tag beta
npm publish ./dist/beta/point-edit-server-0.1.0-beta.2.tgz --access public --tag beta
npm publish ./dist/beta/point-edit-vite-plugin-0.1.0-beta.2.tgz --access public --tag beta
npm publish ./dist/beta/point-edit-react-0.1.0-beta.2.tgz --access public --tag beta
npm publish ./dist/beta/point-edit-0.1.0-beta.2.tgz --access public --tag beta
npm run beta:registry
```

On the first release npm also assigned latest when replacing its staging placeholder. The registry check warns in this case and fails if a stable version exists alongside a beta tagged latest. Keep publishing prereleases with the explicit beta tag.

If publication stops midway, compare `npm view PACKAGE@VERSION dist.integrity` with the manifest before resuming at the first missing package. Never overwrite an existing version. If contents differ, cut a new coordinated beta. Deprecate any broken version with a specific upgrade message.

## 4. Verify the public path and deploy

1. From a separate React + Vite starter, run `npx point-edit@beta init --dry-run`, then `npx point-edit@beta init` and `npx point-edit@beta doctor`. Start Vite, open Shift+D and confirm the default production build excludes the overlay.
2. Run [Publish beta documentation](https://github.com/surendra1151/point-edit/actions/workflows/pages.yml) on main. It checks all five public beta tags and deploys only `apps/docs/dist`. Check the [site](https://surendra1151.github.io/point-edit/), search, install instructions and example links.
3. Tag the exact tested commit and create a GitHub prerelease with the checked-in notes.

```sh
git tag v0.1.0-beta.2
git push origin v0.1.0-beta.2
gh release create v0.1.0-beta.2 --verify-tag --prerelease --title "Point-and-Edit 0.1.0-beta.2" --notes-file RELEASE-NOTES.md
```

For a docs regression, revert the affected docs commit through review and run the workflow again on main. The npm channel is independent of the website deployment.
