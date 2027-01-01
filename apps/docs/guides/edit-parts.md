# Edit parts directly

Some edits are quicker by hand. Select a part of the page and change it. No AI is used.

::: warning These are written at once
Each edit is checked and then saved to your file. Use **Undo** or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Z</kbd> to take it back, and <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> to do it again.
:::

| To | Do this |
| --- | --- |
| **Change text** | Double-click the words. <kbd>Enter</kbd> saves, <kbd>Esc</kbd> cancels. |
| **Resize** | Drag an edge or corner. Sizes follow the Tailwind scale. |
| **Change spacing, text size or arrangement** | Use [Layout](#design) in the inspector. |
| **Duplicate** | <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>D</kbd>. The copy goes right after it. |
| **Delete** | <kbd>Delete</kbd> or <kbd>Backspace</kbd>. It asks first. |
| **Rearrange** | Drag what's selected to its new place, or drag it in [Layers](/guides/canvas#layers). With **Move** on, anything can be dragged. Opened by itself, such as a button from **Elements**, a part has nowhere to go, so **Move** is off. Drag it anyway and press **Move it on the page** to go there with it selected. |
| **Change a setting** | Use [Settings](#settings) in the inspector. |
| **Make it do something** | Use [Actions](#actions) in the **Behavior** tab. |
| **Show your app's data** | Use [Connect data](#connect-data) in the **Behavior** tab. |
| **Send a form** | Use [Forms](#forms) in the inspector. |
| **Group** | <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>G</kbd>. Add <kbd>Shift</kbd> to ungroup. |

With **Select** in Preview, a text edit is kept as a change like any other, and you apply it later.

## Change translated text

When your app keeps its text in language files, as in `t("cart.title")`, double-click the words as usual, on the page. A review opens before anything is written:

- **The language on the page** changes, in its own file. You see which file.
- **Other languages** stay as they are. You can type over them there, or press **Translate with AI** and check the result. That needs an [AI model](/ai/setup).
- **Other places** that show the same text are listed, since they change too.
- **Values** the app fills in, like the 3 in "3 items", have to stay in the text.

It works with JSON, JavaScript and TypeScript language files, whichever translation library reads them. If the page loads its language files over the network, reload it to see the change. **Undo** works as for other edits.

## Settings

Select a component on the canvas. The **Design** tab lists its settings, read from its own types: menus for choices, checkboxes, text and numbers. This works for your own components and for a library's. Pictures and fields list theirs there too, such as a placeholder. For other plain elements they're at the end of **Behavior**, such as a link's address.

- **Only this one** changes the place you selected. **All N places** changes every use in your project, and opens a review when that's several files.
- The arrow next to a setting takes it away, so the default counts again.
- A value worked out in code, such as `total * 2`, is shown but can't be changed here.

### Options of a dropdown

Select a dropdown to see its **Options**. Type over one, move it up or down, delete it, or click **Add an option**. The first one shows until someone picks, so make it something like "Choose a size" if nothing should be picked at first.

Each option keeps its own value in the code. When code works the options out, such as from a list, the panel says so and you change them under **Code**.

### Text in a shared component

Text written inside a component changes in every place that uses it. The message then offers **Only this one**: it undoes that, gives the component a setting for the text, and uses yours in this place only. You review it first.

Resizing and layout changes still apply to every place, because they're in the component's own code.

## Design

Select a part on the canvas. The **Design** tab shows what fits it:

| Section | What you can change |
| --- | --- |
| **What it says** | Its text. |
| **Text** | Color, size, weight and alignment. |
| **Background and border** | Background, border, corners and shadow. Set all sides at once or each by itself. |
| **Size and spacing** | Width, height, padding and margin. A width can be a number, fill the room, or fit what's in it. |
| **What's in it** | For rows, columns and grids: direction, columns, alignment and gap. |

**Colors** start with the ones in your app. **More colors** has the rest of your theme, and you can type or pick any other.

The menus list your own theme's steps, with their size in pixels. Changes are saved as normal Tailwind classes, for every screen size or [only one](/guides/screen-sizes#change-one-size-only).

- **"Not set here"** means the value comes from somewhere else, such as a stylesheet or the box around it.
- **Something else sets it too:** the change is in your code, but another style wins, such as one written on the element itself.
- **Space from the box around it:** when that box spaces its parts, with `space-y-4` for example, you can select it from there.
- **A library's components** don't have this section. Use their [Settings](#settings).
- **Without Tailwind**, or when the classes are worked out in code, use the code editor or ask the AI with `/code`.

### Copy a style to another part

1. Select the part that looks right and press **Copy style**.
2. Select the other one and press **Paste style**.

It takes the colors, type, padding, border, corners and shadow, also those for hover. Its words, size, margin and place stay. For two uses of the same component, such as two of your `<Button>`s, its settings are copied instead: the variant and the size.

The keys are <kbd>Alt</kbd>+<kbd>Cmd</kbd>/<kbd>Ctrl</kbd>+<kbd>C</kbd> and <kbd>V</kbd>. The style stays copied when you go to another page.

## Lists

Select an item of a list. When the list is written in your code, the inspector shows which item it is and the values it's made from.

- **Change** a value there, or double-click its text.
- **Add, delete or move** the item with the buttons beside its name, or drag it past the others. The data in your code changes, not the code that shows it.
- **Repeat as a list**, in the toolbar, makes the selected part a list of three. Select several alike parts first to make them the items of one list.

A list that comes from a server, or that code sorts or filters, can't be changed in every way. You're told why.

## Actions

Select a button, a link, a field or a form and press **Add an action** in the **Behavior** tab. Pick what happens when it's clicked, changed or submitted:

| Action | What you pick |
| --- | --- |
| **Go to a page or link** | One of your app's pages, a web address, or `#part` for a place on the page. It uses the router your app uses. |
| **Open or close a part** | A part of the same component, or one around it. It can open in a dialog over the page. In a list, only the item you click opens. |
| **Change a value** | Set it, switch it on or off, or add to it. |
| **Keep what's entered** | For a field: the value that holds what's typed, ticked or picked. |
| **Run something the app has** | A function of the component, or one your hooks and stores share, such as `addToCart`. It can be given one thing, such as the `id` of the list item. |

While editing, a click selects, so try actions in Preview. What the part did before stays, and new steps come after it.

Actions are ordinary React code, written without AI and checked before they're saved. When one can't be added safely, nothing is written and the message says why. Do it in the code editor then, or ask the AI. Changes that go over several files open a review first.

### Show a part only sometimes

Under **Shows**, press **Show only when…** and pick a value: on or off, equal to something, filled or empty. **Always show** takes the condition away.

### Values

**Values** are what a component keeps in mind (React state), such as whether a menu is open. Add one, choose what it starts as, and use it as a part's text or in one of its settings. You can delete a value once nothing uses it.

::: tip
A part that's hidden now isn't in the picture. Pick it in **Preview**, under **Shows**, to see and edit it. Only this tab shows it; your code stays as it is.
:::

Formulas and actions with several conditions aren't built here. Ask the AI for those.

## Connect data

Select a list, or a part with a text or picture in it, and press **Connect data** in the **Behavior** tab. It fills the part from what your app has already:

| Source | Example |
| --- | --- |
| A hook | `useProducts()` |
| A store | `useCart((state) => state.lines)` |
| A request function | `getProducts()` |
| A list a file exports | `export const PLANS = [...]` |

1. Pick the **Data**. Sources that can't be used here say why.
2. Check **What shows where**. Fields are matched by name; change any of them, or keep the text as it is.
3. For a list, choose how many to show and what to sort by.
4. Keep the views you want: loading, couldn't be loaded, and nothing here yet.
5. Press **Look at the change**, then **Write**.

Sample items in the list make way for the real ones. Data is loaded the way your app does it elsewhere, or with plain React when it doesn't yet.

The views are parts like any other. Pick one in **Preview** to see it and edit it.

Sources are found by their TypeScript types, so a function without types may not be listed. Loading more pages isn't built here.

## Forms

Select a form, or a box with the fields in it, and press **Make it a form** (**Set up the form** when it is one already).

- **Fields** get a name, and rules: has to be filled in, is an email address, shortest and longest, smallest and largest, and your own words for when it's wrong.
- **Send it to** a function your app has, such as `saveContact`. Fields are matched to what it asks for.
- The button is off while it's sending, so a double click sends once. A message says how it went, and screen readers read it out.
- When it works, the form is cleared, goes to a page or stays as it is. When it fails, what was typed stays.

You review the change before it's written. Try the form in Preview.

Forms use plain React and the browser's own rules, also in an app with a form library. Fields that a form library or your code sets up are left alone. File uploads and forms in several steps aren't built here.

::: warning
This doesn't make a server, a database or a web address. The rules help the person filling it in; your server still has to check what it gets. Don't put secret keys in code the page loads.
:::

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
