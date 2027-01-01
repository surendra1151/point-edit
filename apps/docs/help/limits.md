# Known limits

Point-and-Edit is in beta. This is what it can't do yet.

## Where it runs

- **React and Vite only.** Next.js, Remix with other bundlers, Vue and Svelte aren't supported.
- **Tested** in Chromium on macOS and Linux, and in Firefox and Safari's engine on macOS.
- **Windows** isn't tested.

## What it can't select

- Shapes inside a `<canvas>` or a 3D scene.
- The small pieces inside a library's component. You get the whole component.

## What it can't write

- Class names put together while the app runs.
- Parts repeated from a list, and text that comes from data.
- Translated text whose key is put together while the app runs, or that has tags or plural rules inside it. Language files other than JSON, JavaScript and TypeScript.
- Styles of a library's component, without AI. With it, they're written through [the component's own options](/guides/review-and-undo#style-a-library-s-part). One copy out of several drawn from the same line, and the small pieces inside a component, still go to your editor or agent.
- Styles in a separate stylesheet. The AI or your editor can still change those files.

## Screen sizes

- Words change at every width. Colors, sizes, layout and what shows can differ.
- The **Design** tab needs Tailwind. Without it, use the code editor or ask the AI.
- It's the right width in your own browser, not a real phone. See [Screen sizes](/guides/screen-sizes#good-to-know).

## Known bugs

- After you resize a part, its canvas preview may not show the new size until you open it again. The code is right.
- The Problems tab doesn't report plain CSS padding that overrides Tailwind's `px-` and `py-` classes.

## New components

- The checks need Chromium on the dev computer.
- Without TypeScript, or with TypeScript 7, the AI learns a component library from your examples only, not its list of options. That goes for style changes to its parts too.
- A theme that needs a login or live data can't be loaded in the check. The draft says so.

## Undo

- It ends when the dev server restarts.
- A tab remembers its last 30 writes.
- A crash or power cut during a write to several files can leave some of them changed. Keep a Git commit to go back to.
