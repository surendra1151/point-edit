# Screen sizes

See and edit your app as it looks on a tablet or a phone, without leaving the canvas.

Click **Desktop**, **Tablet** or **Phone** in the canvas toolbar. The cards and the open page follow.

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

::: warning Changes apply to all sizes
A change you make at a phone's width is made for every width. The label beside the page's name says so. To change something for one size only, use your editor or ask the AI.
:::

The size is kept in the tab when the page reloads. The **Live page** always has your window's width.

## Good to know

- **It loads afresh.** An open menu, a half-filled form or a sign-in kept only in memory isn't there. If your app opens another page because of that, a message says so. Your app also asks for its data a second time.
- **It's the width of a phone, not a phone.** Touch, the on-screen keyboard and Safari's own ways aren't there. Try those on a real one.
- **Some apps don't allow frames**, with an `X-Frame-Options` or `frame-ancestors` header, also on the dev server. You're told, and the page stays as wide as your window. Leave the header out in development to use this.
