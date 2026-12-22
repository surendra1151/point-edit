# Plugin options

Every option is optional. Pass them in `vite.config.ts`:

```ts
import pointEdit from "@point-edit/vite-plugin";

export default defineConfig({
  plugins: [pointEdit({ repoUrl: "https://github.com/acme/app" }), react()],
});
```

Put `pointEdit()` before `react()`.

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | `false` turns Point-and-Edit off everywhere |
| `production` | `boolean` | `false` | Includes Dev Mode in [production builds](/reference/production) |
| `network` | `boolean` | `false` | Lets [other computers](/teams/access#let-other-computers-in) in, with a token |
| `team` | `string` | `"developer"` | The [team](/teams/roles). `POINT_EDIT_TEAM` sets it per person |
| `teams` | `object` | | Changes teams or adds new ones |
| `ai` | `false` or `object` | | See [below](#ai) |
| `aiEndpoint` | `string` | | An [AI address](/reference/ai-handler) for production builds |
| `repoUrl` | `string` | | Your repository, for "View on GitHub" links |
| `branch` | `string` | `"main"` | The branch those links use |
| `tagInProduction` | `boolean` | `false` | Keeps the `data-pe-id` marks in production builds |

## ai

By default, the dev server reads [environment variables](/reference/environment). You can set these instead:

| Field | What it does |
| --- | --- |
| `apiKey` | The provider's key |
| `baseUrl` | The provider's address. Default: Groq |
| `model` | The model. Default: `openai/gpt-oss-120b` |
| `demo` | `false` turns off the demo answers |

`ai: false` turns off AI and direct edits on the canvas.

::: danger Keep keys out of the config
`vite.config.ts` is committed to Git. Put keys in `.env.local`.
:::
