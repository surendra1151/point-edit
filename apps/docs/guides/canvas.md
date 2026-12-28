# Canvas and Live page

Dev Mode has two views of the same app. Switch with **Canvas / Live page** in the bar, or press <kbd>C</kbd>.

- **Canvas** shows every component on the page as a card, joined in the order they are used.
- **Live page** is your running app, with the same tools on top.

<video src="/clips/canvas.mp4" controls muted loop playsinline preload="metadata" aria-label="From the canvas to a card at full size, then to the live page"></video>

## The canvas

![The canvas shows each component as a card in a tree](/shots/canvas.webp)

Cards are live copies, drawn with your page's own styles. A component that appears several times has one card with a count, such as "×4".

| To | Do this |
| --- | --- |
| Move around | Drag the background, or scroll |
| Zoom | Pinch, or <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + scroll |
| Fit everything | <kbd>Shift</kbd> + <kbd>1</kbd> |
| Find a card | Type in **Find a part…** |
| Open a component full size | Click its card |
| Open the whole page | The window button beside the zoom |
| Go to another page, or add one | **[Pages](/guides/pages)** |
| See it as on a tablet or phone | **[Screen sizes](/guides/screen-sizes)** |
| See more options | Open the card's **⋯** menu |

### Three tabs

- **Components:** your components.
- **Elements:** every button, heading, field, link and image, grouped by type.
- **[Design system](/guides/design-system):** all components, colors and sizes your code uses.

![The Elements tab groups buttons, headings, media and cards](/shots/elements.webp)

## A card at full size

Click a card to open the component at its real size. Click any part inside to select it.

![A component open at full size, with the inspector beside it](/shots/full-size.webp)

- **Zoom** with the mouse wheel, from 10% to 800%. Press <kbd>0</kbd> to fit it again.
- **Move around** by dragging. A click still selects.
- **On the page** shows the same part on the live page.

You can also [edit parts directly](/guides/edit-parts) here.

## Layers

Click **Layers** in the toolbar to see what's open as a tree, nested as in your code. With nothing open, it shows the page.

| To | Do this |
| --- | --- |
| Select a part | Click its row. <kbd>Shift</kbd> or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> adds [more parts](/guides/edit-parts#several-parts-at-once). |
| Reorder or nest | Drag the row: to the edge of another to go beside it, to the middle to go inside. |
| Name it | Double-click, or press <kbd>F2</kbd>. The name is written to your code as `data-layer`. |
| Lock it | Click the lock. Clicks on the picture pass through it, and canvas edits leave it alone. |
| Find one | Type a name, a tag or some of its text. |

Locks are kept in your browser only. They don't stop changes in your editor or by the AI.

## The live page

Point at anything to see its outline, and click to select it. Your app doesn't react to those clicks while Dev Mode is open.

Need to catch something that moves? Press <kbd>F</kbd> to **freeze** animations and videos. Press it again to go on.
