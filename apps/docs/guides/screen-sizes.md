# Screen sizes

See and edit your app as it looks on a tablet or a phone, without leaving Dev Mode.

Click **Desktop**, **Tablet** or **Phone** at the top, with a page open. A component or an element opened by itself doesn't have them, and the inspector has **Screen sizes** there only for a part that already differs between them.

| Button | Width |
| --- | --- |
| **Desktop** | Your browser window, as it is |
| **Tablet** | 820 px |
| **Phone** | 390 px |

For another width, type it in the box beside the buttons, from 240 to 3840 px.

The menu next to it lists **your app's own layouts**, read from its styles: for example up to 767 px, 768 to 1023 px, and from 1024 px. Pick one to see it.

## It's the real layout

Your app loads once more, out of sight, in a frame that really is that wide. So everything that goes by the screen's width does what it does there:

- size rules in your styles, such as Tailwind's `md:`
- layouts your code picks, such as a menu button in place of links
- sizes that go by the window, such as `50vw`

## Edit at that size

Everything works as on the full page: [edit parts](/guides/edit-parts), [add elements](/guides/add-elements), and undo. What you have selected and haven't saved yet goes along when you change the size.

A change is made for **every** size, except the two below. The label beside the page's name says which.

## Change one size only

Select a part and look for **Applies to** in the **Design** tab. It goes by your app's own Tailwind breakpoints. With Tailwind's standard ones:

| Size | Width | Saved as, for example |
| --- | --- | --- |
| **Phone** | below 768 px | `max-md:w-72` |
| **Tablet** | 768 to 1023 px | `md:max-lg:w-72` |
| **Desktop** | 1024 px and wider | `lg:w-72` |

### Width and height

1. Show the page at the size you want to change.
2. Choose **Only Phone** (or Tablet, or Desktop) instead of **All sizes**.
3. Drag the part's edges.

The other sizes stay exactly as they were. The panel lists the size on each screen, and **Same as Desktop** takes a difference away again. When a part already differs by size, **Only** is chosen for you. **All sizes** replaces the differences.

### Everything else in Design

The same choice counts for the whole [Design](/guides/edit-parts#design) tab: colors, text size, border, corners, spacing, rows and columns. A value that already differs by size changes for the size you're looking at, and says so. Choose **All sizes** to make it the same everywhere.

### Show or hide

Under **Show on**, turn a part off for Phone, Tablet or Desktop. It stays in **[Layers](/guides/canvas#layers)** with a crossed-out eye, so you can always bring it back.

The eye in Layers is one switch for all sizes: off hides the part everywhere, on brings it back as it was.

::: warning Hidden isn't gone
A hidden part is only not shown. Its code still runs, and its text is still in the page for anyone who looks. Delete it if nobody needs it.
:::

### When it can't

- **Without Tailwind** these controls are off. Use the code editor, or ask the AI with `/code`. Tailwind has to be 3.2 or newer.
- **Classes worked out in code**, such as `className={wide ? "p-4" : "p-2"}`, aren't touched. You're told why.
- **Shared code** changes everywhere it's used, as with every edit. The message says in how many places.
- **Words** always change for all sizes, and so does replacing a gradient with a color.

The size is kept in the tab when the page reloads. **Preview** always has your window's width.

## Good to know

- **It loads afresh.** An open menu, a half-filled form or a sign-in kept only in memory isn't there. If your app opens another page because of that, a message says so. Your app also asks for its data a second time.
- **It's the width of a phone, not a phone.** Touch, the on-screen keyboard and Safari's own ways aren't there. Try those on a real one.
- **Some apps don't allow frames**, with an `X-Frame-Options` or `frame-ancestors` header, also on the dev server. You're told, and the page stays as wide as your window. Leave the header out in development to use this.
