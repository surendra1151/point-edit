# Environment variables

Put these in `.env.local`, next to your `vite.config.ts`, and restart the dev server. Make sure Git ignores that file.

| Variable | What it does |
| --- | --- |
| `POINT_EDIT_API_KEY` | Your [AI key](/ai/setup), for Groq or another provider. `GROQ_API_KEY` works too |
| `POINT_EDIT_BASE_URL` | Another provider's address. Default: `https://api.groq.com/openai/v1` |
| `POINT_EDIT_MODEL` | The model. Default: `openai/gpt-oss-120b` |
| `POINT_EDIT_REASONING` | How much the model thinks first: `off`, `low`, `medium` or `high`. Only for models that support it |
| `POINT_EDIT_CONTEXT_WINDOW` | The model's context size in tokens, if it's small |
| `POINT_EDIT_MODEL_2`, `POINT_EDIT_MODEL_3` | [Backup models](/ai/setup#add-backup-models). Every setting above takes the same ending |
| `POINT_EDIT_REVIEWER_MODEL` | Another model that reviews code. `POINT_EDIT_REVIEWER_BASE_URL`, `_API_KEY`, `_REASONING` and `_CONTEXT_WINDOW` set it up |
| `POINT_EDIT_TEAM` | Your [team](/teams/roles): `developer`, `design`, `product` or one you added |
| `POINT_EDIT_TOKEN` | The access token for [other computers](/teams/access#let-other-computers-in) |

## Set these in the terminal

These are read from the command that starts the dev server, not from `.env.local`:

| Variable | What it does |
| --- | --- |
| `POINT_EDIT_CLAUDE` | The full path of the `claude` command |
| `POINT_EDIT_CODEX` | The full path of the `codex` command |
| `LAUNCH_EDITOR` | The editor **Open in editor** uses, such as `code` |

```sh
LAUNCH_EDITOR=code npm run dev
```
