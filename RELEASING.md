# Publishing a version

Publishing is done by hand, by someone with access to the `point-edit` organization on npm. All five packages go out together, with the same version.

These examples use the beta channel. Confirm the entire consumer matrix passes in CI. Reserve the latest tag for a stable release.

Check publishing access for the unscoped `point-edit` CLI separately. Before the first one: create the free `point-edit` organization on npm, and turn on two-factor sign-in for your account.

1. **Set the version** on a new branch, and write what changed in `CHANGELOG.md`, with the date:

   ```bash
   node scripts/version.mjs 0.1.0-beta.1
   npm install
   ```

2. **Merge it** as a pull request, once its checks pass. Then get that exact code:

   ```bash
   git switch main && git pull && git status
   ```

   `git status` should list no changes: what's on your disk is what gets published.

3. **Build, test and rehearse.** The last command publishes nothing; it lists what would go out:

   ```bash
   npm ci && npm run build && npm run typecheck && npm test && npm run size
   npx playwright install chromium
   npm run docs:build && npm run examples:build && npm run test:onboarding
   npm run test:production
   node scripts/e2e.mjs --retries=0
   npm run test:consumer -- 18 5
   npm run test:consumer -- 19 8
   npm publish --tag beta --dry-run -w @point-edit/core -w @point-edit/server -w @point-edit/vite-plugin -w @point-edit/react -w point-edit
   ```

4. **Publish**, in this order, since each needs the ones before it. A published version can't be changed, or its number used again:

   ```bash
   npm login
   npm publish --tag beta -w @point-edit/core
   npm publish --tag beta -w @point-edit/server
   npm publish --tag beta -w @point-edit/vite-plugin
   npm publish --tag beta -w @point-edit/react
   npm publish --tag beta -w point-edit
   ```

5. **Tag it**, then try it in a new app:

   ```bash
   git tag v0.1.0-beta.1 && git push origin v0.1.0-beta.1
   ```

If a version turns out broken, publish a fixed one and mark the old one: `npm deprecate @point-edit/react@0.1.0-beta.1 "Use 0.1.0-beta.2"`.
