# Edit parts directly

Some edits are quicker by hand. Open a component [at full size](/guides/canvas#a-card-at-full-size), select a part, and change it. No AI is used.

::: warning These are written at once
Each edit is checked and then saved to your file. Use **Undo** or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Z</kbd> to take it back.
:::

| To | Do this |
| --- | --- |
| **Change text** | Double-click the words. <kbd>Enter</kbd> saves, <kbd>Esc</kbd> cancels. |
| **Resize** | Drag an edge or corner. Sizes follow the Tailwind scale. |
| **Duplicate** | <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>D</kbd>. The copy goes right after it. |
| **Delete** | <kbd>Delete</kbd> or <kbd>Backspace</kbd>. It asks first. |
| **Rearrange** | Turn on **Move**, then drag the part to its new place. |

On the live page, a text edit is kept as a change like any other, and you apply it later.

## Move parts

**Move** is off at first, so nothing moves by accident. When you drag a part, its code moves too; it isn't placed by position. Its margins follow its new neighbors.

- **Copy or move…** sends a part to another component, with the imports it needs.
- **Tidy layout** asks the AI for better spacing and order. You review that one before it's written.

## Delete a whole component

Use the card's **⋯** menu. You can take it off the page and keep its file, or delete the file too. A file that something else uses is always kept.

## When an edit is refused

If a change would break the code, nothing is written and you see why. Items made from a list, and text that comes from data, have to be changed in the code.

If several copies on the page share the code, they all change, and the message says how many.

These edits need the `ai` option left on in the [plugin](/reference/plugin), even though they don't call the AI.
