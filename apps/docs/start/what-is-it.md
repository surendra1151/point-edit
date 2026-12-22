# What it is

Point-and-Edit adds a **Dev Mode** to your React app while you develop. You click a part of the page, and it shows the component and the line of code that made it. From there you can change it and write the change to your files.

It answers three questions quickly:

- **Where is this in the code?** Select it to see the file and line.
- **Why does it look like that?** [CSS Detective](/guides/diagnose) checks the usual causes.
- **How do I change it?** Describe it, edit it by hand, or [send it to your coding agent](/ai/agents).

![Dev Mode on the live page, with a card selected and the inspector open](/shots/live.webp)

## How it works

There are two parts:

1. **A Vite plugin** marks each HTML element with its file and line while your dev server runs. It also reads and writes your files when you ask.
2. **A React component**, `<PointEdit />`, shows Dev Mode on top of your app. Its styles are kept apart from yours.

Your page stays your real page. There is no separate design file to keep in step.

## What you need

| | |
| --- | --- |
| React | 18 or 19 |
| Vite | 5 or newer |
| Node | 18 or newer (22 is what we test with) |
| Tailwind | Optional. [What changes without it](/reference/without-tailwind) |
| AI key | Optional. [What works without one](/ai/setup#without-a-key) |

## Is it safe to add?

- **Production:** a normal build leaves Dev Mode out, code included. [Production builds](/reference/production)
- **Access:** only the computer running the dev server can use it. [Who can open it](/teams/access)
- **Your code:** AI changes are previewed first, and you review the diff before they are written. Edits you make directly on the canvas are written at once and can be undone. [Review, write and undo](/guides/review-and-undo)

::: warning It's a beta
Commit your work in Git before you start. Undo lasts until the dev server restarts.
:::
