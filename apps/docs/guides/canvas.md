# The workspace

Dev Mode opens on your page. Click anything on it, change it on the right, and look at it in Preview.

| Where | What it's for |
| --- | --- |
| **Top** | **Edit** or **Preview**, and how the page is shown |
| **Left** | [Pages](/guides/pages), [Layers](#layers), [Add](/guides/add-elements) and [Styles](/guides/design-system) |
| **Middle** | The page: click, drag, resize, or double-click text |
| **Right** | What you can change about what's selected |
| **Bottom** | The command bar, to [ask for a change](/guides/change-with-ai) in words |

## The page

- **Click** a part to select it. **Drag** what's selected to move it, or pull its edge or corner to resize it.
- **Double-click** text to type over it.
- **Point between two parts** and press **+** to add something there. An empty box has a **+** in it.
- **Press <kbd>@</kbd>** to list everything you can add, next to what's selected.
- **Zoom** with the mouse wheel, from 10% to 800%. Press <kbd>0</kbd> to fit it again.
- **Move around** by dragging beside the page, or hold <kbd>Space</kbd> and drag.

**Desktop**, **Tablet** and **Phone** at the top show the page at [another size](/guides/screen-sizes).

## Make room

The left panel, the page and the right panel always fill the window together.

- **Maximize** one with the button in its title (two arrows). The other two get narrower. Press it again to go back.
- **Drag** the line between two of them to choose the width yourself, or select it and use the arrow keys.
- **Double-click** a line for the usual widths.

Dev Mode remembers them.

## Messages

What just happened shows at the top of the page, with **Undo** when there is something to undo. A line in it runs out, and then it closes. Keep the pointer on it to read on.

## The left side

Click an icon to open its panel, and again to fold it away. Dev Mode remembers which one you had open.

## Edit and Preview

**Preview** is only your app: it takes your clicks, and nothing of Dev Mode is in the way except a small bar at the top. Press <kbd>C</kbd> to switch.

Something only shows while you use the app, such as an open menu? Turn on **Select** in that bar, and click it. Press <kbd>F</kbd> to **freeze** animations and videos, and again to go on.

## All components as cards

**Components**, at the top, shows every component on the page as a card, joined in the order they are used. **Elements** shows every button, heading, field, link and image, grouped by type. The **✕** on the page view brings you here too, and **Page** goes back.

![Each component is a card in a tree](/shots/canvas.webp)

Cards are live copies, drawn with your page's own styles. A component that appears several times has one card with a count, such as "×4".

| To | Do this |
| --- | --- |
| Move around | Drag the background |
| Zoom | Mouse wheel, or pinch |
| Fit everything | <kbd>Shift</kbd> + <kbd>1</kbd> |
| Find a card | Type in **Find a part…** |
| Open a component full size | Click its card |
| Put a draft somewhere else | Drag its card by the top |
| Use a draft on the page | Drag its card onto a component's card |
| See more options | Open the card's **⋯** menu |

## A card at full size

Click a card to work on that component alone. It works the same as the page. **On the page** shows it in the running app.

![A component open at full size, with the inspector beside it](/shots/full-size.webp)

## Layers

**Layers**, on the left, shows what's open as a tree, nested as in your code. Parts have plain names, such as Button, Row or List. Each item of a list has its own row, with its first words. They share their code, so a new color or size on one changes them all; the text and order of each are its own when they come from a list in your code.

| To | Do this |
| --- | --- |
| Select a part | Click its row. <kbd>Shift</kbd> or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> adds [more parts](/guides/edit-parts#several-parts-at-once). |
| Reorder or nest | Drag the row: to the edge of another to go beside it, to the middle to go inside. |
| Name it | Double-click, or press <kbd>F2</kbd>. It's only for this list and your team, and changes nothing visitors see. It's written to your code as `data-layer`. |
| Lock it | Click the lock. Clicks on the picture pass through it, and edits leave it alone. |
| Hide or show it | Click the eye, on or off. Turning on something inside a hidden part shows that part too. For one screen size only, use [Show on](/guides/screen-sizes#show-or-hide). |
| Find one | Type a name, a tag or some of its text. |

Locks are kept in your browser only. They don't stop changes in your editor or by the AI.
