# Your own agent (MCP)

Any agent that supports MCP can pick up changes you send from the page. Your dev server is the MCP server, and it prints the address when it starts.

## Connect

For Claude Code:

```sh
claude mcp add --transport http point-edit http://localhost:5173/__point-edit/mcp
```

For Cursor, Codex and others, add the same address as a **streamable HTTP** server. Change `5173` if your app uses another port.

## Use it

1. Keep a change and click **Send to agent**, or type `/agent` and a request.
2. Ask your agent to "apply the changes from Point-and-Edit".
3. When it's finished, the open page checks the result and tells the agent if something is missing.

Nothing is shared until you send it. **Cancel** or **Take back** withdraws it.

## Tools

| Tool | Input | What it does |
| --- | --- | --- |
| `list_changes` | `include`: `"open"` or `"all"` | Lists each change with its file, line, components and source |
| `complete_change` | `id`, `summary` | Marks one as done, and returns what the page shows |

Keep the page open while the agent works, so the result can be checked.

## From another computer

Turn on [`network`](/teams/access#let-other-computers-in) and send the token as a header:

```
Authorization: Bearer <token>
```
