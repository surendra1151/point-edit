# Pages

Click **Pages** in the canvas toolbar to see your app's pages, open one, add one, or change one you have. No AI is needed.

The list is read from your routes, in whichever of these ways your app sets them up:

- as elements: `<Route path="/about" element={<About />} />`
- as a list in code: `{ path: "/about", element: <About /> }`
- as a file for each page: `createFileRoute("/about")`

## Open a page

Type to find a page, then click it. It opens on the canvas, ready to edit.

A page that shows one of many, such as `/products/:id`, asks which one. The ones your current page links to are suggested.

The page is loaded anew, as when you type its address. If you have changes that aren't in your code yet, you're asked first, because another page drops them. If your app sends you somewhere else, such as to a login, a message says so.

## Add a page

1. Click **Pages**, then **New page**.
2. Give it a **name** and an **address**, such as "About us" and `/about-us`.
3. Pick what to **start with**: a heading, text and a button; an empty page; a copy of a page you have; or [a page for each item](#add-a-page-for-each-item).
4. If your app has more than one place for pages, pick what it's **shown inside**, such as your layout or your login.
5. Pick a menu to **link to it from**, or leave that for later.
6. Give it a **browser tab title**, if you want one.
7. Click **See the change**, and write it when it looks right.

The page then opens on the canvas, so you can [add elements](/guides/add-elements) and [edit parts](/guides/edit-parts) right away. One undo takes back the page, its route and its link together.

## Add a page for each item

One page can show any of your products, posts or people. Its address says which one: `/products/7`.

1. In **New page**, set **Start with** to **A page for each item**.
2. Pick the **data**. The list has what your app exports: something that gets one item by its id, or a list to find it in.
3. If items have more than one thing to tell them apart, pick what's **in the address**, such as `id` or `slug`.
4. Check **what it shows**. The picture, title, text and price are matched by name.
5. If your app shows a list of these items, you can **link each one** to its page: the whole item, or one of its texts.
6. Give it an id you have to **open it with**, then click **See the change**.

| When | The page |
| --- | --- |
| The data is still coming | Says it's loading |
| It couldn't be loaded | Says so, with a link back |
| No item has that id | Says it isn't found, with a link back |

Loading and errors are only shown when your data says so, as with a query hook or a request. A function that fails for an unknown id gives the "couldn't be loaded" message, which says the item may not exist.

Items that already have a link or a button in them can't be made a link as a whole. Link one of their texts, or add the link in your code.

::: tip
Data has to be exported from a file of your app, with an `id`, `slug` or similar for each item. If a store loads its data only when another page asks for it, the review tells you.
:::

## How it's written

Everything follows what's in your app already:

| Part | Follows |
| --- | --- |
| The page's file | Where your other pages are, and how they're named and exported |
| Its route | The route next to it, including loading it only when it's opened, and a login around it |
| Its link | The other links in that menu |
| Its heading, text and button | Your own components or styles, when you have them |

The route goes before one that would catch its address first, such as your "page not found". The change is type-checked before you can write it. If the link can't be added, the page still is, and a note says so.

A copied link keeps its neighbour's icon. Change it like any other part.

## Change its address

Click the **…** next to a page, then **Change address**.

Its route and the links to it change together. That includes links in lists and in a file of addresses, such as `paths.ts`. Pages under it move with it: `/shop/cart` goes along when `/shop` moves.

- **Links put together from pieces** may not be sure to lead there. They're listed with their file and line, and left as they are.
- **The old address stops working**, also for bookmarks and links on other sites. There's no redirect.
- **Only your app's code is searched**, not your tests or files such as a sitemap.
- A part such as `:id` stays in the address, because the page reads it.

## Set the browser tab title

Click the **…** next to a page, then **Browser tab title**.

It's written the way your other pages do it, such as with your own hook, `document.title` or a component like Helmet. If no page has a title yet, it's a `<title>` in the page, which needs React 19. On React 18, Dev Mode says so and changes nothing.

A title worked out in code, or set for the whole app in one place, isn't changed. You're told where it is.

## Delete a page

Click the **…** next to a page, then **Delete page**. You see what goes and which links lead to it, before anything is written.

| Part | What happens |
| --- | --- |
| Its route and its menu links | They go |
| Its file | It goes, unless something else uses it |
| Other links to it | Point them to another page, or leave them |

You can't delete the first page, or a page with others under it. Your team needs the `code` [ability](/teams/roles).

::: warning
You can undo this only until the dev server restarts. After that, it can't be undone here.
:::

## What it doesn't do

- **Install a router.** An app without routes is told so.
- **Guess.** When routes are worked out by code, nothing is written, and you're told to add the page in the code.
- **Next.js pages** are listed when they can be found, but new ones aren't added yet.
- **Addresses with two parts that change**, such as `/:shop/:id`, can be opened but not added.
- **Forms to add, change or delete an item**, and a backend to keep them in.
- **Login rules and redirects.** Set those in your code.
