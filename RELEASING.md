# Publishing a version

Publishing is done by hand, by someone with access to the `point-edit` organization on npm. All four packages go out together, with the same version.

Before the first one: create the free `point-edit` organization on npm, and turn on two-factor sign-in for your account.

1. **Set the version** on a new branch, and write what changed in `CHANGELOG.md`, with the date:

   ```bash
   node scripts/version.mjs 0.1.0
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
   npm publish --dry-run -w @point-edit/core -w @point-edit/server -w @point-edit/vite-plugin -w @point-edit/react
   ```

4. **Publish**, in this order, since each needs the ones before it. A published version can't be changed, or its number used again:

   ```bash
   npm login
   npm publish -w @point-edit/core
   npm publish -w @point-edit/server
   npm publish -w @point-edit/vite-plugin
   npm publish -w @point-edit/react
   ```

5. **Tag it**, then try it in a new app:

   ```bash
   git tag v0.1.0 && git push origin v0.1.0
   ```

If a version turns out broken, publish a fixed one and mark the old one: `npm deprecate @point-edit/react@0.1.0 "Use 0.1.1"`.
