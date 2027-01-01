# Change with AI

Select something, then say what you want in the command bar.

1. Press <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>K</kbd> to jump to the bar.
2. Type a change, such as "make it stand out", and press <kbd>Enter</kbd>.
3. The page previews it. Your code hasn't changed yet.

![A previewed change with Keep, Before / after and Discard](/shots/preview.webp)

| Key | What it does |
| --- | --- |
| <kbd>K</kbd> | Keep it |
| <kbd>B</kbd> | Compare before and after |
| <kbd>X</kbd> | Discard it |

Kept changes wait under **Changes**, at the top of the inspector, until you [write them to your code](/guides/review-and-undo).

::: tip No key yet?
Try "make it stand out", "make it a pill", "make the text bigger" or "use a dark style". These have built-in demo answers. For anything else, [set up AI](/ai/setup).
:::

## Style changes and code changes

**Style changes** set classes, a few safe style properties, or text. These are previewed right away.

**Code changes** are for things styles can't do, such as a dropdown or a new field. Point-and-Edit tells you first, or you can ask for one directly:

```
/code make this a dropdown
```

The AI edits that component's file, and you see the diff and the checks before anything is written:

- It must parse, pass your TypeScript settings, and pass ESLint if you use it.
- It must follow the rules of React, stay accessible, and avoid unsafe code.
- Failed checks go back to the AI, up to four tries in all. If it still fails, nothing changes.
- If it writes out a button, field, menu or dialog that your project has a component for, it's asked once to use yours. If it keeps the plain one, you still get the change, with a note.

After writing, the page must still show the component. If it doesn't, the change is undone for you.

## Your data and pages

The AI looks up the hooks and stores your files share, and gets the ones that fit your request. Say what you mean in your project's words:

```
/code show the number of unread notes here
```

If you ask for a link, it gets the list of your pages. A link to a page that doesn't exist goes back to the AI once. If it stays, you see a note.

## Teach it your rules

Code changes follow your project's own instructions. The AI reads `AGENTS.md`, `CLAUDE.md`, matching skills in `.claude/skills/`, and any `.md` file in `.point-edit/skills/`.

## Matching elements

Keep a style change, and if other elements looked exactly the same, you're asked whether to update them too.

## Talk instead of typing

Hold <kbd>V</kbd> and speak. Your words fill the command bar, and nothing is sent until you press <kbd>Enter</kbd>. `/voice` reads answers aloud.

Voice uses your browser's own speech tools. Chrome sends the audio to Google. Firefox can't do it, so the microphone is hidden there.
