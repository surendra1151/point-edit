# Changelog

The CLI and four `@point-edit/*` packages share one version number. While it starts with 0, a new minor version (0.2.0) can change how things work; those changes are marked **Breaking**.

## Unreleased

- **A new Design tab.** On the canvas the inspector now has **Design**, **Behavior** and **Code**. Design has a part's text, color, size, weight, background, border, corners, shadow, width, height and spacing in one place, starting with your app's own colors. No AI, and for all screen sizes or only one. It needs Tailwind.
- **Copy style and Paste style.** Give one button the look of another, also on hover. Two uses of the same component copy their settings instead, such as the variant.
- **Problems shows only when there is one.** It replaces the Diagnose tab; `/diagnose` still works. **Changes** and **History** are now one button at the top of the inspector.
- **A typed width or height is kept exactly.** Dragging still goes by your theme's steps.
- **Every component counts, also in a large set.** With more than about 300 names, those late in the alphabet, such as Tabs and Tooltip, were never offered to the AI or the chat. A part made of others that isn't used yet, such as a pagination, was left out too.
- **Fixed: good drafts were refused at random in projects with their own font files.** A blocked font or picture counted as "Render failed or timed out", so the AI went on fixing what wasn't broken.
- **Notifications use your library.** The AI now also knows which function shows one, not only where they appear.
- **Fixed: the page could keep old code when a file was saved twice in a moment,** such as by a formatter on save. The dev server left out the second change, mostly on Linux.
- **Fixed: the second of two quick changes to a draft could be left out,** with "That part was just redrawn".
- **A part picked right after opening a draft stays picked.** The whole draft was selected instead at times.
- **A panel that opens just after the canvas no longer covers its cards.**
- **Making a component no longer reloads the page now and then,** which closed the draft that was open.
- **Asking for something similar twice is faster.** When another draft has the name, the new one gets a number instead of being written all over again.
- **More is noticed in a new component:** a Close button that doesn't close, a button inside a button, and a loading placeholder drawn by hand where you have one. A field that only takes digits is no longer called broken.
- **Fixed: Dropdown in Add missed your own component** when its file also has one for the options.
- **Card, Accordion, Tabs, Modal and Tooltip in Add.** Ready-made and working, also by keyboard, with no AI. You get your own component or your library's when there is one, even if you haven't used it yet. Otherwise they're written in the look of your app. "Add a modal below the table" works in the command bar too.
- **New elements use your theme.** With nothing similar to copy, a new heading, text or link now takes your theme's colors, not a fixed gray and indigo.
- **Fixed: a new element as a draft didn't use your component library.** It fell back to plain elements for libraries installed as a package.
- **The AI knows every part of your library.** It used to hear about the first few by name. It now also knows which one everyday words mean ("frequently asked questions" is an accordion, "a dropdown to pick a country" is a select), and has a short guide for building about 30 kinds of elements where you have none.
- **More hand-built copies are caught.** When the AI writes its own accordion, tooltip, slider, checkbox, date field, breadcrumb or others though your project has one, it's asked to use yours. Components in your own `ui` folder count before their first use.
- **Change the words of something closed.** Pick what's in a closed modal or accordion in Layers, and there's a **Text** field on the right.
- **Fixed: a second quick change to a dropdown's options was sometimes refused.** The list now waits until the first one is really in the code.
- **Fixed: a new draft's words weren't always ready to type over** when it was drawn again at that moment.
- **Fixed: a wrong "sticks out" warning** for what's in a closed part or waits to fade in.
- **Design one element by itself.** **New element** in Add opens a button, badge, field or other element as a draft: a basic one, one like what's selected, or one you describe. Keep it as a draft under Elements, or use **Add to…** and click where on the page it goes. It's written there as a normal element, with no new file.
- **Save an element as reusable.** It gets a file of its own and shows under **Reusable** in Add. Change its look once, and it changes everywhere; each use keeps its own words and actions. Places that look the same can use it too. It's offered the second time you add the same element.
- **Dropdown in Add.** A ready-made one with the look of your app's dropdowns or fields, or your own Select component. Select it to rename, reorder, add or delete its **Options** in the inspector, also for dropdowns you already have. "Add a dropdown with Red, Green and Blue" needs no AI.
- **Fixed: a new button, field or dropdown could be as tall as the card beside it.** A grid or a row stretches what's in it. It now keeps its own height there, also when you move one there.
- **Fixed: the inspector could close after Save as reusable** when the page took a moment to redraw.
- **Fixed: a new element could be missing on phones.** It copied the look of a similar one together with where that one is hidden. Now it shows on every screen size.
- **Fixed: a new dropdown could open far below its button.** It happened where a grid or a row stretches the component, and the checks only tried it by itself. A menu that opens away from its button is now sent back to the AI with what to change. A dropdown is also asked to look like a field, with an arrow, not like a main button.
- **"Add a button" adds a button.** In the command bar it used to start a new component. It now goes where you say ("below Save changes") or by what's selected, and otherwise opens as a draft. Simple ones need no AI.
- **Type a new element's text right away.** After you add a heading, text, button, link, badge or box, its words are selected on the page: type over them. When the change is shown for review first, there's a **Text** field, and the code follows what you type.
- **Drop next to a narrow part.** The empty space beside a button, field or other narrow part now puts what you drag next to it, not above or below.
- **Screen sizes are only for a page.** A component or an element opened by itself has no Desktop, Tablet and Phone switch. The inspector has **Screen sizes** there only for a part that already differs between them.
- **Fixed: the page could miss a file's update**, and then every change was refused until you reloaded. It now gets the file again by itself. A change asked for from older code is never written.
- **Fixed: a change could land on the neighbor.** When two parts had just traded places, such as after an undo, the next change could go to the other one.
- **Fixed: a new element wasn't always the one selected** after it was added next to another of its kind.
- **Fixed: a button or other element opened by itself seemed to move, but didn't.** Dragging only slid the view, and Move did nothing. Move is now disabled there, and a drag offers to show it on the page, selected, to move it there.
- **Panels change size.** Maximize the left panel, the page or the right panel, and the other two make room for it. Or drag the line between them.
- **Messages show at the top** and close by themselves, with a line that shows how long they stay. The pointer on one holds it.
- **Fixed: what you describe in Add wasn't sent.** Press Enter or **Add it with AI**, and it goes where the panel says. The AI is now asked for what you wrote, not for a box.
- **`?pointedit` goes straight to the canvas.** Your app no longer shows for a moment first, on opening or on a reload.
- **No more Approve buttons in the design system.** What your app uses is already part of it. AI and the pick lists now put the most used values and components first. Old files in `.point-edit/design/` are ignored, and you can delete them. The MCP tools no longer return `approved`.
- **Similar values are put together, to keep one.** Keep one, or pick another value for all of them, and they change everywhere after a review. Or say they're different, and it stops asking.
- **Breaking: it's off until you turn it on.** Set `pointEdit({ enabled: true })` in your Vite config to get the Dev Mode button, Shift+D and `?pointedit`. Before, it was on as soon as it was installed. `point-edit init` writes the setting for you, `point-edit doctor` says when it's missing, and the dev server prints the address to open.

### One workspace

- **The page opens first**, in the middle. Click a part to select it, drag it to move it, pull its corner to resize it, double-click its text to change it. The board of components is a tab beside it.
- **Edit and Preview** replace Canvas and Live page. Preview is only your app; turn on **Select** there to pick something that only shows while you use it.
- **Pages, Layers, Add and Styles** share one place on the left, one at a time, and fold to a strip of icons.
- **+ on the page**, between two parts or in an empty box, and **@** anywhere list what you can add. What you add is selected, ready to change.
- With a page or component open, a click on an element in Add puts it after what's selected.
- **Code** has a tab of its own in the inspector.
- Layers have plain names, such as Button or Row, instead of tags.
- **Draft cards** can be dragged anywhere on the board, and onto a component's card to use them there.
- Alt+Up and Alt+Down move a part past its neighbor. The arrow buttons are gone.
- A new badge copies the look of a badge, not of any small text.

### Look

- A new look in black, white and gray, with raised panels and a small picture of each element you can add. Color only marks warnings and errors. Outlines have a dark line with a white edge, so they show on light and dark apps.
- The inspector says what you selected in plain words, such as Button “Save”, in Welcome.
- **Breaking:** Dev Mode has its own address, `?pointedit`. Opening it adds that to the address and closing it takes it away, so the plain address is always just your app, also after a refresh.
- The mouse wheel zooms the canvas too, as in an open preview. Hold Shift, scroll sideways or drag the background to move it.
- Closing the inspector on the canvas leaves the open preview as it is.

### AI

- When the first model's account has no credits left, the next model you set up answers instead. Without another, the message says that credits ran out.

### Fixed

- **The eye in Layers switches a part off and on**, on every row. Off hides it on all screen sizes; on brings it back as it was. It was only a sign before.
- **Layers show every item of a list**, such as each link of a menu, by its first words. There was one row for all of them, which always picked the first.
- The page view has a **✕**, which goes to the canvas with all components.
- The picture on the canvas shows a change right away. It waited 0.7 seconds before.
- The outline around a part of a sticky sidebar or a fixed banner is where the part is, also when the page was scrolled before editing.
- Changes made faster than the page can show them are no longer lost. The next one waits for the page instead of saying "The file changed since the page showed it".
- Duplicating the link of a menu item adds one item to its list. It used to add a second link to every item.

### Drag and drop

- Dropping or moving something on the canvas is checked and saved at once. The review still opens when it changes several files, shows in several places, or doesn't fit.
- A place HTML doesn't allow, such as text straight in a list, a button in a button or a box in a paragraph, can't be dropped on. The dev server refuses it too.
- **Drop on any side:** at the left or right of a part, both go in a new row; at the top or bottom of a part in a row, in a new column. The row wraps or stacks on small screens.
- **Guides while dragging:** the size of the box something goes in, with its padding, gap and margins shaded, and the space it will take. It turns orange before the drop if it would overlap something, stick out or be cut off.
- **Places that can't take it are striped:** a list for a button, a locked layer, a component inside itself, or where the data a part uses doesn't exist. Point at one to read why. A drop there does nothing.
- Dropped next to something a list makes, a part goes beside the whole list or into every item, and the line says which. Next to something shown on a condition, it goes outside the condition.
- New buttons, fields, headings and so on use your project's own component when it has one.
- **Redo:** Cmd/Ctrl+Shift+Z, or Ctrl+Y.
- The view scrolls on while you drag near its edge, and Esc gives up a drag.
- **Breaking:** a drop joins the layout. Hold Alt/Option to place it exactly where you drop it, also over other parts.
- **Empty space:** a part dropped below the others stays where you let go, up and down and across, and snaps to the sides, the center and the edges of other parts, with a guide line. In a row with room left it does too. It's normal spacing in the layout, not a fixed position, and a large distance is only for larger screens.
- A copy gets an `id` and `name` of its own, and leaves the `ref` and `key` behind. Files with Windows line endings keep them.

- **Layout blocks:** Row, Column, Grid and Section. An empty one shows a dashed outline on the canvas until something is in it.
- Hand-written components in a row, such as three cards, can be dropped between.
- A drop released over a resize handle is no longer lost.

### Layers and groups

- **Layers** shows what's open as a tree. Search it, drag to reorder or nest, and double-click to name a layer. Names are kept in your code as `data-layer`.
- **Lock** a layer so canvas edits can't change it. Locks are kept in your browser, not in the code.
- **Select several parts** with Shift or Cmd/Ctrl and move, duplicate or delete them in one step, with one undo.
- **Group** with Cmd/Ctrl+G and **ungroup** with Cmd/Ctrl+Shift+G. Ungrouping is refused when the container does something that would be lost.

### Settings, lists and new components

- **Settings** of the part you select on the canvas are in the inspector: a choice from a menu, a switch, text or a number. They come from the component's own types, so a library's components have them too. A value worked out in code is shown, not changed.
- Change a setting in **only this one** or in **all N places**.
- When text you type changes in every copy, **Only this one** in the message changes it in that place instead. The component gets a setting for it, and you review the change first.
- **List items** made from data in your code can be changed, added, deleted and reordered on the canvas. The change goes to the data. A list that comes from a server, or is sorted or filtered in code, says what can't be done and why.
- **Repeat as a list** makes a part a list of three, or several alike parts the items of one list.
- **Make component** moves a part to a component in its own file. Several alike parts become one component, and what differs between them becomes its settings.

### Actions and state

- **Actions** in the inspector make a button, link, field or form do something without AI: go to a page or link, open or close a part (also in a dialog, or for one item of a list), change a value, keep what's typed, or run a function the app has. What it did before stays, and the new step comes after it.
- **Shows only when:** a part can depend on a value: on or off, equal to something, filled or empty.
- **Values** lists the state of the component a part is in. Add one, choose what it starts as, show it as text or in a setting, and delete it once nothing uses it.
- It's ordinary React in your component, type-checked before it's saved. A change over several files is reviewed first. What can't be written safely isn't, and it says why.

### Data and forms

- **Connect data** fills a list, or the texts and pictures of a part, from what your app has already: a hook, a store, a request function or an exported list. Fields are matched by name and you can change them, sort by one, and show only the first few. Sample items make way for the real ones, and you review the change first.
- Views for **loading**, **couldn't be loaded** and **nothing here yet** come with it, and are parts to edit like any other. **Preview** shows each one on the canvas without changing your code.
- **Make it a form** gives fields a name and rules (filled in, an email address, shortest and longest, smallest and largest, your own message) and sends them to a function your app has. The button waits while it's sending, what's typed stays when it fails, and a message says how it went.
- Data is loaded the way your app does it elsewhere, or with plain React. Nothing is installed, and no server, database or web address is made. When types don't fit, nothing is written and the message says why.

### Pages

- **Pages** in the canvas toolbar lists your app's pages, read from its routes. Search them and click one to open it. A page such as `/products/:id` asks which one.
- **New page** makes a page with a name and an address: empty, with a heading, text and a button, or as a copy of another. Pick the layout or login it's shown inside, and a menu to link to it from.
- **A page for each item**, such as `/products/:id`: pick the data, what goes in the address and what to show. It uses a hook or function that gets one item, or finds it in a list you export. Loading, error and "not found" messages come with it, and a list you have can link each item to its page.
- The file, the route and the link are written like the ones your app has, and you review them first. The page then opens on the canvas, and one undo takes all of it back.
- Works with routes written as elements, as a list, or as a file for each page. An app without a router is told so: none is installed.
- **Change a page's address:** its route, the pages under it and the links to it change together. Links that may lead there are listed for you to look at.
- **Browser tab title:** set it for a new page or one you have, written the way your app does it, else with React 19's `<title>`.
- **Delete a page** with its route, its menu links and its file, after a warning that lists what leads to it. Other links can point to another page.

### Screen sizes

- **Desktop, Tablet and Phone** in the canvas toolbar show your app at that width, or at any width you type. It's loaded in a frame that really is that wide, so size rules in your styles and in your code both apply.
- **Your app's own layouts** are listed by the widths where its styles change.
- Editing, adding, moving and undo work the same there. Changes apply to all sizes unless you choose one, and a label says which.
- **One size only:** a part's width and height can change for Phone, Tablet or Desktop alone. It's saved as a normal Tailwind class such as `max-md:w-72`, by your own breakpoints, and every other size stays as it was.
- **Layout** in the inspector changes padding, margin, gap, text size and alignment, rows and columns, and the number of columns of a grid. It lists your own theme's steps, for all sizes or one.
- **Show or hide** a part per size. A hidden part stays in Layers with a mark.
- Resizing a part that has a class such as `md:w-64` changes the class that counts at this size. It used to add one that was overruled.
- What's selected and what's previewed go along to another size, and the size stays after a reload.
- An app that can't be opened in a frame, or that opens another page there, says so.

### Other changes

- Quick changes to one part add up, and no longer wait two seconds for each other or ask to select the part again.
- The canvas picture follows when a change needs a Tailwind class your app didn't use before. It could keep the old look.
- A Tailwind class tried earlier could override your app's responsive classes on the page, such as `flex-col` over `md:flex-row`. It no longer does.
- What was undone can still be put back after the page reloads.
- A reviewed change or an undo is no longer forgotten when the app reloads itself before the dev server answers.
- A page loaded right after a change always has the new code.
- What's selected and open on the canvas also stays so after a change you reviewed.
- After an edit or undo that makes React rebuild a component, what was selected and open on the canvas stays so.
- Cmd/Ctrl+Z works right after ticking a box or picking from a menu in the inspector.
- A component open at full size stays open when an edit or undo redraws the part you had selected.
- For a style change to a library's component, the AI reviewer's comments are shown as notes. It could turn down a right answer over how it thought the page would look, and then its correction too. The code checks still have to pass, and the page is still measured afterwards.

## 0.1.0-beta.3

**Before you update:** new AI components are tried in Chromium first. Install it once with `npx playwright install chromium`. `@point-edit/server` now brings `playwright` and `esbuild` with it.

### New components

- The AI writes them from your project: your own components and how you use them, your component library's options, your theme, and the place on the page they go to. Any component library works.
- They're checked before you see them: types, React rules, unsafe code, accessibility and design values. Then they're drawn in Chromium at four widths, and their buttons, fields, tabs and dialogs are used. What fails goes back to the AI. A draft that still fails is marked **Needs review**.
- Checks find buttons that do nothing, a Delete that removes nothing, a component that doesn't begin as you asked, and an example from your request typed in as fixed text.

### Component libraries, text and code changes

- Changes to existing code know the project as well as new components do: the component library's parts, the theme, and what the component is connected to (who renders it, what it's made of and the hooks it uses).
- What a library's part accepts is listed without plain CSS values, so choices such as `variant` and `size` show.
- Every AI answer has a set format, for Claude models too. Code changes and the chat only asked for JSON in words, and failed with "not valid JSON".
- The AI reviewer can't block a code change over types, imports or props once the project's own type check has passed. It's shown as a warning.
- When the AI writes out a button, field, menu or dialog that the project has a component for, it's asked once to use that. If it keeps the plain one, the change is still offered, with a note. Only where the project has a clear habit.
- For a code change, the AI sees the hooks and stores your files share that fit the request: what they give, how to import them, and a real use. For links it sees your pages. A new component uses them only when you ask for your app's own data.
- The AI reviewer sees those hooks and pages too. When it asks for changes but names only warnings, it's asked once to decide.
- A link to a page that doesn't exist, or a package your project keeps behind a file of its own, goes back to the AI once. A blocked request now says what the project loads its data with.
- Elements from a component library (Mantine, Chakra, MUI, Ant Design or any other) can be selected. A click on a library's button selects that button, with the line it's written on, and its text can be typed over.
- A style change to a library's component can be written to your code. Keep it, then choose **Write with AI**: the AI uses only that component's own options, such as `p="md"`, read from the library's types and your theme. You review it first. Afterwards the page is measured, and if it doesn't come to what you kept, it says so and can try another way.
- Text kept in language files can be typed over on the page and the canvas. You review it first: it's written to the file of the language you see, the other languages stay unless you change them or have the AI translate them, and other places with the same text are listed.
- Projects with more than 300 component files are read whole.

### AI setup

- Up to two backup models, and settings for reasoning and context size. Claude models work through Anthropic's own API.
- The key is now called `POINT_EDIT_API_KEY`. `GROQ_API_KEY` still works.
- `mcpDesign: true` lets a coding agent read your design values and components.
- `point-edit verify <url>` compares a page with screenshots you approved.

### Fixed

- Canvas previews match the page in more projects: dark themes set on `<html>`, styles that depend on a wrapper, inherited text settings, percentage sizes and your library's theme.
- An open dialog no longer blocks typing in Dev Mode.
- Dev Mode opens in apps that redraw all the time, such as 3D scenes.
- The dev server starts when the project has another version of the MCP library, and with a Vite config that loads as CommonJS.
- Double-clicking very small text on the canvas edits it.
- `point-edit init` keeps each file's quotes, semicolons and indentation.

## 0.1.0-beta.2

- Edits work in apps with TypeScript 7.1, which new Vite apps come with. They failed with "Cannot read properties of undefined (reading 'fileExists')".
- The type check reads the tsconfig that covers the file. In apps made from Vite's template it used one without settings, so adding an element was refused and real type errors were missed.
- In a draft, elements and components can go before or after one of your components. It failed with "is in a hidden folder".
- The hover outline goes away when the pointer leaves the page. It stayed over the last element.
- In the change review, the red and green rows reach the end of long lines.

## 0.1.0-beta.1

- Added the point-edit setup CLI, searchable docs, and working examples for React, Tailwind and shared components.
- The playground uses its source alias only in development. Automated consumer checks install the actual package tarballs.
- Mixed files and changes made during review require explicit selection. A new dev server invalidates stale undo entries.
- Specific CSS questions prioritize related findings. Cached component scans use a set for file membership checks.

The first version:

- **Inspect** any element of a running React app: its component, source line, code and styles, on the page or on a canvas of every component.
- **Change it** with AI or by hand: preview, compare, review the diff, write it to the code, undo.
- **Edit the code** in the panel, with checks before each save.
- **New components** in a conversation with the AI, drafts, moving and duplicating parts, and a design system read from the code.
- **Diagnose** why a style doesn't apply or a layout breaks.
- **Hand over** to Claude Code, Codex or another agent over MCP, or send the changes for review as a pull request.
- **Safe writes:** multi-file changes are staged before writing. If a write fails, Point-and-Edit attempts to restore the original files.
- **Access:** only the computer running the dev server, unless `network` is on. Teams see the tools they need. Production builds leave Dev Mode out unless `production` is on.
