# Claude Code and Codex

Some changes are too big for a quick edit. Hand them to a coding agent, along with the exact component, file and line, so you don't have to explain where it is.

You need the `claude` or `codex` command installed and signed in on your computer. It uses your own plan.

## Send a change

Select a part and type your request:

```
/agent add a filter for region
```

Or keep a change and click **Send to agent** in the **Changes** tab.

Then click **Claude Code** or **Codex** to start it. Tick **Start Claude Code whenever I send to agent** to skip this step next time.

![A sent change waits for an agent, with buttons to start Claude Code or Codex](/shots/agent.webp)

The panel shows what it's doing. **Stop** ends it.

## When it's done

- You see the diff of the files it edited.
- The page is checked for the change.
- **Undo its edits** puts the files back, unless you've edited them since.

If you stop it half way, what it changed stays there for you to review or undo.

## What the agent can do

| | Claude Code | Codex |
| --- | --- | --- |
| Edit files in your project | Yes | Yes |
| Run commands | No | Yes, in its own sandbox |
| Use the web or network | No | No |
| Open `.env` files | No | Not blocked |

It stops after 10 minutes, and one runs at a time. Only the computer running the dev server can start it.

If Codex changes a file without reporting it, the panel lists that file as not covered by Undo.

## If the command isn't found

Give its full path when you start the dev server:

```sh
POINT_EDIT_CLAUDE=/full/path/to/claude npm run dev
```

Use `POINT_EDIT_CODEX` for Codex.
