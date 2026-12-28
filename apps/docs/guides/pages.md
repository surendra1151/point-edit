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
3. Pick what to **start with**: a heading, text and a button; an empty page; or a copy of a page you have.
4. If your app has more than one place for pages, pick what it's **shown inside**, such as your layout or your login.
5. Pick a menu to **link to it from**, or leave that for later.
6. Give it a **browser tab title**, if you want one.
7. Click **See the change**, and write it when it looks right.

The page then opens on the canvas, so you can [add elements](/guides/add-elements) and [edit parts](/guides/edit-parts) right away. One undo takes back the page, its route and its link together.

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
- **Addresses with a part that changes**, such as `/products/:id`, can be opened but not added yet.
- **Login rules and redirects.** Set those in your code.
