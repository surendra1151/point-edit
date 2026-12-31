# Create components

Click **Add**, then **New component**, or type `/create a pricing card with three plans`.

For a single thing, such as a button or a badge, use [**New element**](/guides/add-elements#design-one-by-itself) instead.

![The command bar asks what to add, with a field to start blank](/shots/new-component.webp)

## Describe it

Say what you need, and where it goes if you know. The AI reads your page first, and asks one question at a time only if something is missing. Then it drafts the component, and you can keep talking: "make it denser", "put it below the stats".

This needs [an AI key](/ai/setup), and a browser for the checks. Install it once with `npx playwright install chromium`.

## It uses what your project has

The AI gets your own components and design values first, with real examples from your code. That includes packages your team shares in a monorepo, and the component library you use, whichever it is. The library's parts and their options are read from your imports and its types, and your theme is passed on too.

A new component comes with sample content, so it works on its own. To use your real data, ask for it: "a list of the app's unread notes". It then reads your store directly. If your data needs a provider or a request, the component takes it as props instead.

## It's checked before you see it

Each draft is checked for type errors, accessibility, unsafe code and values that don't match your design. Then it's drawn in a real browser at phone, tablet and desktop widths, and its buttons and fields are tried. If something fails, the AI is told what and where, and fixes it.

A draft that still has a problem is marked **Needs review**, with what to look at. The checks can't tell if it does what your business needs, so try it before you use it.

## Start blank

Type a name and click **Start blank** for an empty box, then [add elements](/guides/add-elements) to it. No AI is needed.

## Drafts

A new component is a **draft** first. It's shown with your page's real styles, and none of your own files change.

Each draft is a real component file in `.point-edit/drafts/`. Commit the folder to keep drafts, or open them in your editor.

| Action | What happens |
| --- | --- |
| Click its preview | Opens it full size, to select, style and move parts |
| **Try it** | Lets you use it like the real thing |
| **Create file** | Adds it to your code without using it anywhere yet |
| **Share** | Opens a pull request with only this draft |

## Put it on the page

Open any card's **⋯** menu and choose **Add beside…** or **Replace with…**. You can also drag the draft's link handle onto a card. You see every file that changes before anything is written.

Drop the handle on an element to connect them instead: **Show it on click** or **Open in a dialog**. The AI writes that part.

::: tip Tailwind and drafts
Tailwind also reads the drafts folder. To keep draft classes out of your production CSS, add this to your stylesheet, with the path from that file:

```css
@source not "../.point-edit";
```
:::
