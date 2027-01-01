# Review, write and undo

Changes you **keep** collect under **Changes**, the button at the top of the inspector. Nothing is in your code yet.

![Changes lists a kept change with four ways to use it](/shots/changes.webp)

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
- <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Z</kbd> undoes the last edit made on the canvas. Add <kbd>Shift</kbd>, or press <kbd>Ctrl</kbd> + <kbd>Y</kbd>, to put it back.

::: warning Undo ends when the dev server restarts
Commit in Git before a longer session. If a write ever fails and can't be put back, the error shows where the backup is.
:::

## Style a library's part

A library draws its own `<Button>`, so there's no class or CSS of yours to change. The component has options for that, and the AI writes your change with them. This needs an [AI key](/ai/setup).

1. Preview the change and keep it.
2. In **Changes**, click **Write with AI**.
3. Check the diff. Only the options of that one component change, such as `p="md"` or `radius="lg"`. The AI reviewer's comments are advice here: they don't stop the change.
4. Click **Write**. The page is measured, and you're told if it doesn't come to what you kept.

If something is off, **Try another way** takes the change back and asks the AI again, with what the page showed.

## When it can't write a change

Some changes don't have one exact place in the code:

- class names put together while the app runs
- inline style values
- the small pieces inside a library's component
- a change to one copy of a repeated component

Point-and-Edit says so. Use **Send to editor** or **Send to agent** for those.
