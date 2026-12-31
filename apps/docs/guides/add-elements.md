# Add elements

Drag new parts into a component, and Point-and-Edit writes the code. No AI is needed.

<video src="/clips/elements.mp4" controls muted loop playsinline preload="metadata" aria-label="A heading, a button and a StatCard are dragged into a new component"></video>

There are four ways, and each one selects the new part so you can change it right away:

- **On the page:** point between two parts, or at an empty box, and press **+**. Type what you want, then press <kbd>Enter</kbd>.
- **From the keyboard:** press <kbd>@</kbd>, also in the command bar. It goes after what's selected, or in it when it's an empty box.
- **From the left:** click **Add**, then drag a heading, text, button, link, field, dropdown, image, badge, list, divider or box to where it goes, or one of the [ready-made parts](#ready-made-parts). A click on one adds it after what's selected.
- **In your own words:** type `add a Save button below the table` in the command bar. Name the place by its text, its component or what it is, such as the header. Without a place, it goes by what's selected.

Its words are selected as soon as it's there: type your own and press <kbd>Enter</kbd>. When the change is shown for review first, for example because the code shows in several places, type them in the **Text** field there.

You can also describe something that isn't there. In the list, choose **Ask AI for…**. In the Add panel, type it in the box and press <kbd>Enter</kbd>: the panel says where it goes, and the AI writes it there. <kbd>Shift</kbd>+<kbd>Enter</kbd> starts a new line.

![The Add panel lists elements and your own components](/shots/palette.webp)

**Components**, further down the panel, lists your own components and drafts. Drag them in the same way.

## Design one by itself

To work on a button or badge before it's in your app, click **Add**, then **New element**. Pick a kind, start from the one you have selected, or describe it. It opens by itself, and you change its text, colors and size in the panel on the right as usual. Your app's code doesn't change.

When it's ready:

- **Add to…** takes it to the page. Click where it goes. It's written there like any other element, with no new file.
- **Keep as draft** puts it under **Drafts** in **Elements**, and in the Add panel, for later.

The draft stays after you add it, so you can use it again. Each place gets its own copy: changing the draft later doesn't change those. To have one that changes everywhere, save it as reusable.

Typing `add a button` in the command bar opens one the same way when nothing is selected, or when the place you name isn't on the page or is there more than once.

### Save as reusable

**Save as reusable** gives the element a file of its own, such as `SaveButton.tsx`. It's then under **Reusable** in the Add panel and under **Elements**, and you add it as often as you like.

- **Its look is shared.** Open it, or select it anywhere on a page, and change its color or size: it changes everywhere it's used.
- **Its words are not.** Each use has its own text, its own space around it and its own actions. An element with more in it than words, such as a button with an icon, shows the same words everywhere.
- **Places that look the same now** can use it too. The dialog lists them, and you see the change before anything is written.

The second time you add the same draft, the message on top offers to make it reusable. Undo takes the file away again, and the element is a draft like before.

An element that is only your own component, such as your `Button` with nothing set on it, can be used again already, so it isn't saved a second time.

## Ready-made parts

**Card**, **Accordion**, **Tabs**, **Modal** and **Tooltip** are several elements that already work together. They open, close and switch, also by keyboard, and you fill in the words. No AI is needed.

- **Your own component or library comes first.** When your project has a Dialog, Tabs or Card, in its own files or in a library it's built with, that's what you get, also when you haven't used that part yet.
- **Otherwise they're written out** as plain elements, in the look of your app: its cards, its buttons and the colors of its theme.
- **Tabs,** and a modal from some libraries, keep track of what's open, so they get a file of their own. You review that before it's written.

What's in a closed modal or a closed answer isn't on the canvas. Pick it in **Layers**, and change its words under **Text** on the right.

To have more in one, drop elements into it, or describe what you want: `add a card with our three prices` goes to the AI.

## Layout blocks

**Row**, **Column**, **Grid** and **Section** hold other parts. Drop one in, then drop things into it. While it's empty, it has a dashed outline and a **+**.

They're plain `div` and `section` elements with Tailwind classes, or inline styles in a project without Tailwind. To put a container around parts you already have, [group them](/guides/edit-parts#several-parts-at-once).

## Where it lands

A line shows the spot. The element joins the layout there, and it's saved to your file as soon as you let go.

- **In empty space:** below the other parts, it stays at the height you let go. It also stays as far across as you let go, measured from the nearer side. Close to the left, the center, the right or the edge of another part, it snaps there, and a line shows it. This is normal spacing, so the part stays in the layout. A large distance is only for larger screens, and phones get a small one. To change it, drag the part again.
- **In a row** with room left, it stays as far from the last part as you let go, or goes to the far side.
- **Beside a part:** point at its left or right side. The line turns upright, and both go in a new row. In a row, its top or bottom puts one above the other. One **Undo** takes it all back.
- **On small screens,** a new row wraps. Two things that need the whole width go under each other there, unless you're editing at a [phone's width](/guides/screen-sizes).
- **Beside a whole box,** point at its very edge. A little further in is beside, or in, what the box holds.
- **In a list,** the line says how many places will change. Before the first item or after the last, it goes beside the whole list.
- **Exactly where you drop it:** hold <kbd>Alt</kbd>/<kbd>Option</kbd>. It can go anywhere in the box, also over other parts. The distances are shown. These positions don't adjust on small screens, so use this only for things that really stand apart.

### What you see while dragging

- **The box it goes in,** with its size, and its space shaded: light for padding, dark for the gap, striped for the margin of the part next to it. The numbers are in the corner.
- **The space it will take,** as a dashed box, measured in your real layout.
- **Orange means it won't fit:** it would overlap something, stick out or be cut off. The corner says which. You can still drop it; a review opens first.
- **Striped areas can't take it.** Point at one and it turns red and says why: a button can't go straight into a list, the area is locked, or the part uses data that doesn't exist there. A drop there does nothing.

Press <kbd>Esc</kbd> while dragging to give up. Near the edge, the view scrolls on. **Undo**, or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Z</kbd>, takes a drop back; add <kbd>Shift</kbd> to put it back again.

A review opens first when the change reaches several files or places, or when it doesn't fit.

## How it looks

If your project has a component for it, such as its own Button, that's what you get. A component from the library your project is built with counts too, also one you haven't used yet. Otherwise the new element copies the classes of the most similar element nearby, and with nothing similar it uses the colors of your theme, such as `primary` and `border`. If you'd rather describe it, type in the panel first, then drag the element where it goes: the AI writes it instead.

## The fit check

Before writing, the element is measured in your real layout. You're warned, in orange while you drag and again in the review, if it overlaps something, sticks out, is cut off, or pushes other parts together. Tick **Place it anyway** if that's what you want.

## On the cards

With the [components shown as cards](/guides/canvas#all-components-as-cards), select one, choose an element, and pick **before**, **after** or **inside**.
