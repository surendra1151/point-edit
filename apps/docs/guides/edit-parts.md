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
| **Change a setting** | Use [Settings](#settings) in the inspector. |
| **Make it do something** | Use [Actions](#actions) in the inspector. |
| **Group** | <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>G</kbd>. Add <kbd>Shift</kbd> to ungroup. |

On the live page, a text edit is kept as a change like any other, and you apply it later.

## Change translated text

When your app keeps its text in language files, as in `t("cart.title")`, double-click the words as usual, on the live page or the canvas. A review opens before anything is written:

- **The language on the page** changes, in its own file. You see which file.
- **Other languages** stay as they are. You can type over them there, or press **Translate with AI** and check the result. That needs an [AI model](/ai/setup).
- **Other places** that show the same text are listed, since they change too.
- **Values** the app fills in, like the 3 in "3 items", have to stay in the text.

It works with JSON, JavaScript and TypeScript language files, whichever translation library reads them. If the page loads its language files over the network, reload it to see the change. **Undo** works as for other edits.

## Settings

Select a component on the canvas. The **Inspect** tab lists its settings, read from its own types: menus for choices, checkboxes, text and numbers. This works for your own components and for a library's. Plain elements list their own, such as a link's address or a field's placeholder.

- **Only this one** changes the place you selected. **All N places** changes every use in your project, and opens a review when that's several files.
- The arrow next to a setting takes it away, so the default counts again.
- A value worked out in code, such as `total * 2`, is shown but can't be changed here.

### Text in a shared component

Text written inside a component changes in every place that uses it. The message then offers **Only this one**: it undoes that, gives the component a setting for the text, and uses yours in this place only. You review it first.

Resizing still applies to every place, because the size is in the component's own code.

## Lists

Select an item of a list. When the list is written in your code, the inspector shows which item it is and the values it's made from.

- **Change** a value there, or double-click its text.
- **Add, delete or move** the item with the buttons beside its name, or drag it past the others. The data in your code changes, not the code that shows it.
- **Repeat as a list**, in the toolbar, makes the selected part a list of three. Select several alike parts first to make them the items of one list.

A list that comes from a server, or that code sorts or filters, can't be changed in every way. You're told why.

## Actions

Select a button, a link, a field or a form on the canvas and press **Add an action** in the inspector. Pick what happens when it's clicked, changed or submitted:

| Action | What you pick |
| --- | --- |
| **Go to a page or link** | One of your app's pages, a web address, or `#part` for a place on the page. It uses the router your app uses. |
| **Open or close a part** | A part of the same component, or one around it. It can open in a dialog over the page. In a list, only the item you click opens. |
| **Change a value** | Set it, switch it on or off, or add to it. |
| **Keep what's entered** | For a field: the value that holds what's typed, ticked or picked. |
| **Run something the app has** | A function of the component, or one your hooks and stores share, such as `addToCart`. It can be given one thing, such as the `id` of the list item. |

On the canvas a click still selects, so try actions on the live page. What the part did before stays, and new steps come after it.

Actions are ordinary React code, written without AI and checked before they're saved. When one can't be added safely, nothing is written and the message says why. Do it in the code editor then, or ask the AI. Changes that go over several files open a review first.

### Show a part only sometimes

Under **Shows**, press **Show only when…** and pick a value: on or off, equal to something, filled or empty. **Always show** takes the condition away.

### Values

**Values** are what a component keeps in mind (React state), such as whether a menu is open. Add one, choose what it starts as, and use it as a part's text or in one of its settings. You can delete a value once nothing uses it.

::: tip
A part that starts hidden isn't on the canvas. Let its value start as on, edit the part, then turn it off again.
:::

This doesn't connect to a server or a database, and it doesn't build formulas or actions with several conditions. Ask the AI for those.

## Make component

Select a part and press **Make component** in the toolbar. Give it a name, and its code moves to a file of its own with the imports it needs. What it uses from around it, such as a value or a click handler, is passed in as settings.

Select several alike parts to get one component used several times. What differs between them becomes its settings. You always review the change before it's written.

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

If a change would break the code, nothing is written and you see why. A list or text that comes from a server has to be changed where it's kept.

If several copies on the page share the code, they all change, and the message says how many.

These edits need the `ai` option left on in the [plugin](/reference/plugin), even though they don't call the AI.
