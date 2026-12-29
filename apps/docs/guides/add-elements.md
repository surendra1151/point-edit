# Add elements

Drag new parts into a component, and Point-and-Edit writes the code. No AI is needed.

<video src="/clips/elements.mp4" controls muted loop playsinline preload="metadata" aria-label="A heading, a button and a StatCard are dragged into a new component"></video>

1. Open a component or a draft [at full size](/guides/canvas#a-card-at-full-size), or the whole page with **Open the whole page** in the toolbar.
2. Click **Add element**.
3. Drag a heading, text, button, link, field, image, badge, list, divider or box to where it goes.

![The Add to the page panel lists elements and your own components](/shots/palette.webp)

**Components**, further down the panel, lists your own components and drafts. Drag them in the same way.

## Layout blocks

**Row**, **Column**, **Grid** and **Section** hold other parts. Drop one in, then drop things into it. While it's empty, the canvas shows it with a dashed outline.

They're plain `div` and `section` elements with Tailwind classes, or inline styles in a project without Tailwind. To put a container around parts you already have, [group them](/guides/edit-parts#several-parts-at-once).

## Where it lands

A blue line shows the spot. The element joins the layout there, and it's saved to your file as soon as you let go.

- **Beside a part:** point at its left or right side. The line turns upright, and both go in a new row. In a row, its top or bottom puts one above the other. One **Undo** takes it all back.
- **On small screens,** a new row wraps. Two things that need the whole width go under each other there, unless you're editing at a [phone's width](/guides/screen-sizes).
- **Beside a whole box,** point at its very edge. A little further in is beside, or in, what the box holds.
- **In a list,** the line says how many places will change. Before the first item or after the last, it goes beside the whole list.
- **Exactly where you drop it:** hold <kbd>Alt</kbd>/<kbd>Option</kbd>. The distances are shown. These positions don't adjust on small screens, so use this only for things that really stand apart.

### What you see while dragging

- **The box it goes in,** with its size, and its space in color: green for padding, purple for the gap, yellow for the margin of the part next to it. The numbers are in the corner.
- **The space it will take,** as a blue dashed box, measured in your real layout.
- **Orange means it won't fit:** it would overlap something, stick out or be cut off. The corner says which. You can still drop it; a review opens first.
- **Striped areas can't take it.** Point at one and it turns red and says why: a button can't go straight into a list, the area is locked, or the part uses data that doesn't exist there. A drop there does nothing.

Press <kbd>Esc</kbd> while dragging to give up. Near the edge, the view scrolls on. **Undo**, or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Z</kbd>, takes a drop back; add <kbd>Shift</kbd> to put it back again.

A review opens first when the change reaches several files or places, or when it doesn't fit.

## How it looks

If your project has a component for it, such as its own Button, that's what you get. Otherwise the new element copies the classes of the most similar element nearby. If you'd rather describe it, type in the panel, and the AI writes it instead.

## The fit check

Before writing, the element is measured in your real layout. You're warned, in orange while you drag and again in the review, if it overlaps something, sticks out, is cut off, or pushes other parts together. Tick **Place it anyway** if that's what you want.

## Without dragging

Select a card, choose an element, and pick **before**, **after** or **inside**.
