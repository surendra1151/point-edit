# Production builds

A normal `vite build` has none of Dev Mode in it. Your visitors download nothing extra, and your HTML has no file names in it.

## Check it

Build your app and search the output:

```sh
npm run build
grep -r "data-pe-id" dist
```

No results means there are no marks.

## Include it on purpose

For a private staging or review site:

```ts
pointEdit({ enabled: true, production: true })
```

There, people can inspect and preview changes, but nothing can be written to your files. AI is off until you add [an endpoint](/reference/ai-handler).

Add `tagInProduction: true` if you also want file names and lines. They show paths inside your project, never a path on your computer.

::: danger Keep it private
Anyone who can load the page can open Dev Mode. Put the site behind a sign-in.
:::
