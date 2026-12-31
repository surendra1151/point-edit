# Design system

**Styles**, on the left, lists every component, color, text size, weight, font, spacing and corner your code uses. It's read from your code, so there's nothing to set up. No AI is used.

![Components and colors, with how often each is used](/shots/design.webp)

Click anything to see where it's used, with a link to each line.

Whatever your app uses is part of the design system already, so there's nothing to approve. AI and the pick lists put what you use most first.

## Keep one of several similar values

When values are nearly the same, such as `#64748b` next to `slate-500`, **Styles** asks which to keep. Click **Keep this** on one, or **Pick another color**, and all of them change to it everywhere. You see every change before it's written. If the one you keep has no name, the name they share gets its value in your theme. If they're meant to be different, click **They're different** and it stops asking in this browser.

**Nearly the same**, at the top, shows only those values. This needs a Tailwind v4 theme with a name for at least one of them.

## Change a value everywhere

Click a value to edit it, replace it with another, or delete it. You see every file first, and you can undo it.

- **New color** (or text size, corner and so on) adds one to your theme.
- **Add to theme** names a value that's written out in the code.
- A value in use can only be deleted if you pick another to take its place.

It says which places it left alone, such as a color passed to a chart library. Adding and swapping named values needs a Tailwind v4 theme.
