# Troubleshooting

Start with this. It checks the usual setup mistakes:

```sh
npx point-edit@beta doctor
```

## Dev Mode doesn't open

- **Check that it's on.** Your Vite config needs `pointEdit({ enabled: true })`.
- **Restart the dev server** after you install or change the config.
- **Use `localhost`.** Dev Mode is off on other addresses and through tunnels. [Let other computers in](/teams/access#let-other-computers-in)
- **Check `<PointEdit />`** is rendered next to your app.
- **Click outside text fields** before you press <kbd>Shift</kbd> + <kbd>D</kbd>, or add `?pointedit` to the address.
- **Check your team.** `teams: { yourTeam: false }` turns it off.

## An element shows no file or line

- Check that `pointEdit(…)` comes **before** `react()` in your Vite config.
- It may be a small piece inside a library's component. Select the component around it with <kbd>↑</kbd>.

## AI doesn't answer

- Check that `POINT_EDIT_API_KEY` is in `.env.local`, next to `vite.config.ts`, and restart the dev server.
- Requests can be up to 500 characters. Send longer ones [to an agent](/ai/agents).
- With another provider, check `POINT_EDIT_BASE_URL` and `POINT_EDIT_MODEL`.
- If a new component says it needs Chromium, run `npx playwright install chromium`.

## A change can't be written

The message gives the reason. Usually the class name is put together while the app runs, or the style is in another file. Use **Send to editor** or **Send to agent**. [More about this](/guides/review-and-undo#when-it-can-t-write-a-change)

## The page went blank after an edit

Click **Undo**. If the dev server has restarted, use Git:

```sh
git diff
git restore path/to/File.tsx
```

`git restore` throws away all your uncommitted edits in that file, so look at the diff first.

## Undo doesn't work

Undo is refused if the file changed after the edit, and it ends when the dev server restarts. Use Git instead.

## Open in editor does nothing

Start the dev server with your editor's command, such as `LAUNCH_EDITOR=code npm run dev`. The command must work in your terminal.

## The microphone is missing

Your browser can't turn speech into text. Use Chrome, or type.

## Still stuck?

[Open an issue](https://github.com/surendra1151/point-edit/issues) with your React, Vite and Point-and-Edit versions, and what you saw. For a security problem, follow the [security policy](https://github.com/surendra1151/point-edit/blob/main/SECURITY.md) instead.
