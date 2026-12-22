# Design system

The **Design system** tab on the canvas lists every component, color, text size, weight, font, spacing and corner your code uses. It's read from your code, so there's nothing to set up. No AI is used.

![The Design system tab shows components and colors, with how often each is used](/shots/design.webp)

Click anything to see where it's used, with a link to each line.

## Approve what your team should use

Click **Approve** on a component or a value. Each approval is a small file in `.point-edit/design/`. Commit it, and your team reviews it like code. If an approved item changes later, its card says so until someone approves it again.

## Find near-duplicates

**Nearly the same** lists values that were probably meant to match, such as `#64748b` next to `slate-500`.

## Change a value everywhere

Click a value to edit it, replace it with another, or delete it. You see every file first, and you can undo it.

- **New color** (or text size, corner and so on) adds one to your theme.
- **Add to theme** names a value that's written out in the code.
- A value in use can only be deleted if you pick another to take its place.

It says which places it left alone, such as a color passed to a chart library. Adding and swapping named values needs a Tailwind v4 theme.
