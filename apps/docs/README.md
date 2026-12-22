# Point-and-Edit documentation

From the repository root use Node 22, run `npm ci`, then `npm run docs`. The ticket is an interactive illustration. The [examples](../../examples) use the live editor.

Use `npm run docs:build` for the static site in apps/docs/dist. Serve that directory at the site root. Navigation uses URL fragments and supports back/forward without a rewrite rule.

For browser verification build the library, docs and examples, install Playwright Chromium and run `npm run test:onboarding`.
