# Review, write and undo

Changes you **keep** collect in the **Changes** tab. Nothing is in your code yet.

![The Changes tab lists a kept change with four ways to use it](/shots/changes.webp)

| Button | What it does |
| --- | --- |
| **Apply to code** | Writes it to your files, after you see the diff |
| **Send to agent** | Hands it to [Claude Code, Codex](/ai/agents) or [your own agent](/ai/mcp) |
| **Send to editor** | Copies a prompt for any AI tool, and opens the file |
| **Send for review** | Opens a [pull request](/teams/send-for-review) |

## Apply to code

Click **Apply to code**, or type `/apply`. You see the diff of every file.

![The diff of one file, with buttons to write it or cancel](/shots/diff.webp)

Click **Write** to save it. Only the characters that change are edited, so your formatting and comments stay. The files are all written, or none are.

The page then reloads, and Point-and-Edit checks that it shows each change.

![A message says the page reloaded and shows the change](/shots/written.webp)

## Undo

- **Undo apply** puts the files back, unless you've edited them since.
- <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Z</kbd> undoes the last edit made on the canvas.

::: warning Undo ends when the dev server restarts
Commit in Git before a longer session. If a write ever fails and can't be put back, the error shows where the backup is.
:::

## When it can't write a change

Some changes don't have one exact place in the code:

- class names put together while the app runs
- inline style values
- markup from a library
- a change to one copy of a repeated component

Point-and-Edit says so. Use **Send to editor** or **Send to agent** for those.
