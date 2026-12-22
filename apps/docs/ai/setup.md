# Set up AI

AI is optional. It powers described changes, code changes and new components.

## Add your key

1. Get a key from [Groq](https://console.groq.com/keys), or another provider with an OpenAI-compatible API.
2. Put it in `.env.local`, next to your `vite.config.ts`:

```sh
GROQ_API_KEY=your-key
```

3. Check that Git ignores `.env.local`.
4. Restart the dev server.

The key stays in the dev server and never reaches the browser.

## Use another provider

Set its address and model too. The key keeps the same name:

```sh
GROQ_API_KEY=your-key
POINT_EDIT_BASE_URL=https://api.example.com/v1
POINT_EDIT_MODEL=its-model-name
```

The default is `openai/gpt-oss-120b` on Groq. The model must support structured JSON answers.

## Without a key

These work with no key at all:

- Inspecting, and [CSS Detective](/guides/diagnose) with its fixes
- [Editing parts](/guides/edit-parts), [the code editor](/guides/edit-code) and [adding elements](/guides/add-elements)
- The [design system](/guides/design-system)
- Writing changes, undo, and [Send for review](/teams/send-for-review)
- [Claude Code and Codex](/ai/agents), which use your own login

Four requests have built-in demo answers, so you can try the flow: "make it stand out", "make it a pill", "make the text bigger" and "use a dark style". They're labelled **demo answer**. Turn them off with `ai: { demo: false }`.

## What is sent

When you ask for a change, your request goes to your provider with details of the selected element, such as its classes, styles and text. Code changes and new components also send the source they need. Nothing is sent until you ask.

## Turn AI off

```ts
pointEdit({ ai: false })
```

This also turns off direct edits on the canvas, because they use the same part of the dev server.
