# Create components

Click **New component** on the canvas, or type `/create a pricing card with three plans`.

![The command bar asks what to add, with a field to start blank](/shots/new-component.webp)

## Describe it

Say what you need, and where it goes if you know. The AI reads your page first, and asks one question at a time only if something is missing. Then it drafts the component, and you can keep talking: "make it denser", "put it below the stats".

This needs [an AI key](/ai/setup).

## Start blank

Type a name and click **Start blank** for an empty box, then [add elements](/guides/add-elements) to it. No AI is needed.

## Drafts

A new component is a **draft** first. It's shown on the canvas with your page's real styles, and none of your own files change.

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
