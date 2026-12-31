# Set up AI

AI is optional. It powers described changes, code changes and new components.

## Add your key

1. Get a key from [Groq](https://console.groq.com/keys), or another provider with an OpenAI-compatible API.
2. Put it in `.env.local`, next to your `vite.config.ts`:

```sh
POINT_EDIT_API_KEY=your-key
```

3. Check that Git ignores `.env.local`.
4. Restart the dev server.

The key stays in the dev server and never reaches the browser. A key you already have in `GROQ_API_KEY` still works.

**To create components**, install the browser that checks them, once on your computer:

```sh
npx playwright install chromium
```

## Use another provider

Set its address and model too:

```sh
POINT_EDIT_API_KEY=your-key
POINT_EDIT_BASE_URL=https://api.example.com/v1
POINT_EDIT_MODEL=its-model-name
```

The default is `openai/gpt-oss-120b` on Groq. The model must support structured JSON answers. For Claude, use `https://api.anthropic.com/v1`.

## Add backup models

If the first model is busy or its answer is refused, the next one is tried. You can add two:

```sh
POINT_EDIT_MODEL_2=second-model
POINT_EDIT_MODEL_3=third-model
POINT_EDIT_BASE_URL_3=https://other-provider.example/v1
POINT_EDIT_API_KEY_3=other-key
```

A backup on the same address uses the same key. Another address needs its own key. Every provider you add may get your project's code, and may charge you.

## Without a key

These work with no key at all:

- Inspecting, and [CSS Detective](/guides/diagnose) with its fixes
- [Editing parts](/guides/edit-parts), [the code editor](/guides/edit-code) and [adding elements](/guides/add-elements)
- The [design system](/guides/design-system)
- Writing changes, undo, and [Send for review](/teams/send-for-review)
- [Claude Code and Codex](/ai/agents), which use your own login

Four requests have built-in demo answers, so you can try the flow: "make it stand out", "make it a pill", "make the text bigger" and "use a dark style". They're labelled **demo answer**. Turn them off with `ai: { demo: false }`.

## What is sent

When you ask for a change, your request goes to your provider with details of the selected element, such as its classes, styles and text. Code changes and new components also send the source they need, such as your components, styles, theme and project rules. Text that looks like a key is removed. Nothing is sent until you ask.

## Turn AI off

```ts
pointEdit({ enabled: true, ai: false })
```

This also turns off direct edits on the canvas, because they use the same part of the dev server.
