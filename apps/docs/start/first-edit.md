# Your first edit

Find a CSS problem, fix it, and write the fix to your code. It takes about five minutes and needs no AI key.

We'll use the ticket example from the repository. To follow along in your own app, select any element instead.

## 1. Start the example

You need Git and Node 22.

```sh
git clone https://github.com/surendra1151/point-edit.git
cd point-edit
npm ci
npm run build
npm run dev -w examples/react-tailwind
```

Open the address Vite prints.

## 2. Open Dev Mode

Press <kbd>Shift</kbd> + <kbd>D</kbd>. You see the **canvas**, with your components as cards. Press <kbd>C</kbd> to switch to the **live page**.

## 3. Select the button

Click **Reserve a spot**. The label on the page shows its component and line, and the panel on the right shows its code.

![The button is selected, and the panel shows its code in App.tsx](/shots/ticket-1.webp)

## 4. Find the problem

Open the **Diagnose** tab. The button has both `p-2` and `p-6`, so one of them does nothing.

![Diagnose explains that p-6 wins over p-2 and offers to remove p-2](/shots/ticket-2.webp)

## 5. Preview the fix

Click **Remove p-2**. The page shows the change, but your file hasn't changed yet. Use **Before / after** to compare.

![A card on the page offers Keep, Before / after and Discard](/shots/ticket-3.webp)

Click **Keep**, or press <kbd>K</kbd>.

## 6. Write it to your code

Open the **Changes** tab and click **Apply to code**. You see the diff first.

![The diff shows the old and new class names in App.tsx](/shots/ticket-4.webp)

Click **Write 1 file**. The page reloads from the new code, and Point-and-Edit checks that the change is there.

## 7. Undo it

Click **Undo apply** to put the file back.

## What's next

- [Fix CSS problems](/guides/diagnose) lists everything Diagnose checks.
- [Change with AI](/guides/change-with-ai) is for when you'd rather describe the change.
- [Canvas and Live page](/guides/canvas) explains the two views.
