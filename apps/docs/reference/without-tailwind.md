# Apps without Tailwind

Point-and-Edit works with plain CSS, CSS Modules, styled-components, Emotion and Linaria. Some edits are written as Tailwind classes, so those work differently.

| | Without Tailwind |
| --- | --- |
| Inspect and Diagnose | Works |
| Edit text; duplicate, move and delete parts | Works |
| Code editor, `/code`, agents | Works |
| Style changes | Written to a styled component in the same file, or by the AI through [a library part's own options](/guides/review-and-undo#style-a-library-s-part). Others go to your editor or agent |
| Resize by dragging | Not available |
| Change or hide a part on one screen size | Not available |
| Change spacing, text size and arrangement in the inspector | Not available |
| Add elements | Works. New elements start without classes |
| Design system | Lists what you use. Adding and swapping named values needs a Tailwind v4 theme |

## Style changes

If the element is a styled component written as CSS text **in the same file**, the change is written there, with the same diff and undo.

It's refused, with the reason, when:

- the styles are in another file or a stylesheet
- the value depends on a prop
- other elements share the styled component

You can ask for a code change instead:

```
/code make the padding larger
```

## Drafts with Linaria

Drafts are kept in `.point-edit/drafts/`. If your styling plugin only reads certain folders, such as Linaria's `include`, add that folder or drafts won't show.
