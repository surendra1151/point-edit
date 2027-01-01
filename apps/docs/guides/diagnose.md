# Fix CSS problems

**CSS Detective** looks at the selected element and explains what's wrong with its styles. It needs no AI.

Select an element. When something is wrong, the inspector has a **Problems** tab with their number. Open it, or type `/diagnose` for any element.

![Problems shows two problems, each with a button to fix it](/shots/diagnose.webp)

## Fix it

<video src="/clips/fix.mp4" controls muted loop playsinline preload="metadata" aria-label="Problems finds a problem, the fix is previewed, compared and kept"></video>

1. Click the fix, such as **Add flex**. The page previews it.
2. Use **Before / after** to compare.
3. Click **Keep**, or **Discard**.
4. [Apply it to your code](/guides/review-and-undo).

## What it checks

| Check | An example |
| --- | --- |
| Conflicting Tailwind classes | `p-2` and `p-6` on the same element |
| Classes with no CSS | A misspelled class |
| Styles overridden by other CSS | A stylesheet rule wins over your class |
| Styles that have no effect | `items-center` on an element that isn't flex or grid |
| Covered or trapped by z-index | A menu that stays behind another part |
| Flex text that won't truncate | Long text that pushes its row wider |
| Cut off by overflow | A tooltip clipped by its parent |
| Text contrast | Gray text that's hard to read |

Checks that find nothing are listed under **Passed**.

## What it doesn't catch

It looks at the page as it is right now, one element at a time. A problem that only shows at another screen size, or in another state, needs the page to be in that state first. Plain CSS padding that overrides Tailwind's `px-` or `py-` classes isn't reported yet.
