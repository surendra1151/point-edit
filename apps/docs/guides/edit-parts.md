# Edit parts directly

Some edits are quicker by hand. Open a component [at full size](/guides/canvas#a-card-at-full-size), select a part, and change it. No AI is used.

::: warning These are written at once
Each edit is checked and then saved to your file. Use **Undo** or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Z</kbd> to take it back, and <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> to do it again.
:::

| To | Do this |
| --- | --- |
| **Change text** | Double-click the words. <kbd>Enter</kbd> saves, <kbd>Esc</kbd> cancels. |
| **Resize** | Drag an edge or corner. Sizes follow the Tailwind scale. |
| **Duplicate** | <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>D</kbd>. The copy goes right after it. |
| **Delete** | <kbd>Delete</kbd> or <kbd>Backspace</kbd>. It asks first. |
| **Rearrange** | Turn on **Move**, then drag the part to its new place, or drag it in [Layers](/guides/canvas#layers). |
| **Group** | <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>G</kbd>. Add <kbd>Shift</kbd> to ungroup. |

On the live page, a text edit is kept as a change like any other, and you apply it later.

## Change translated text

When your app keeps its text in language files, as in `t("cart.title")`, double-click the words as usual, on the live page or the canvas. A review opens before anything is written:

- **The language on the page** changes, in its own file. You see which file.
- **Other languages** stay as they are. You can type over them there, or press **Translate with AI** and check the result. That needs an [AI model](/ai/setup).
- **Other places** that show the same text are listed, since they change too.
- **Values** the app fills in, like the 3 in "3 items", have to stay in the text.

It works with JSON, JavaScript and TypeScript language files, whichever translation library reads them. If the page loads its language files over the network, reload it to see the change. **Undo** works as for other edits.

## Move parts

**Move** is off at first, so nothing moves by accident. When you drag a part, its code moves too; it isn't placed by position. Its margins follow its new neighbors. It's saved as soon as you drop it; <kbd>Esc</kbd> gives up a drag.

- **Copy or move…** sends a part to another component, with the imports it needs.
- **Tidy layout** asks the AI for better spacing and order. You review that one before it's written.

## Several parts at once

Hold <kbd>Shift</kbd> or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> and click more parts, on the picture or in [Layers](/guides/canvas#layers). Click one again to leave it out. You can then move, duplicate, delete or group them, and one **Undo** takes it all back.

- **Group** puts a container around them that keeps the row or column they were in.
- **Ungroup** takes a plain container away and leaves what's in it. It's refused when something would be lost, such as a click handler or an `id`.
- The parts have to be written in the same file.

## Delete a whole component

Use the card's **⋯** menu. You can take it off the page and keep its file, or delete the file too. A file that something else uses is always kept.

## When an edit is refused

If a change would break the code, nothing is written and you see why. Items made from a list, and text that comes from data (other than [language files](#change-translated-text)), have to be changed in the code.

If several copies on the page share the code, they all change, and the message says how many.

These edits need the `ai` option left on in the [plugin](/reference/plugin), even though they don't call the AI.
