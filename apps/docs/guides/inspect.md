# Inspect an element

Select anything on the canvas or the live page. The inspector shows where it comes from.

![The inspector shows the component chain, the source file and the code](/shots/inspect.webp)

| Part | What it tells you |
| --- | --- |
| **Component chain** | The components around this element. Click one to select it. |
| **Source** | The file and line. |
| **Code** | The component's code, with this element's lines marked. |

## Move the selection

- <kbd>↑</kbd> selects the parent, and <kbd>↓</kbd> the first child.
- `/select StatCard` selects a component by name.
- <kbd>Esc</kbd> clears the selection.

## Open it in your editor

Click **Open in editor** to jump to the line. **Auto** uses `LAUNCH_EDITOR` if you set it, then the editor that's running, then one that's installed. You can also pick VS Code, Cursor or Antigravity, or give an address template such as `zed://file/{path}:{line}:{column}`.

## One copy or all of them

A component can appear many times on a page. When it does, the inspector lets you choose whether a change is for **every copy** or **only this one**. You can also type `/all` or `/one`.

A change to only one copy usually belongs in the file that uses the component, so it goes to your editor or agent instead of being written for you.

## Ask about it

With something selected, type a question in the command bar, such as "why is this overflowing?". The answer comes from [CSS Detective](/guides/diagnose), so it works without an AI key. It describes the page as it is now; it can't tell who changed it or when.

## What can't be selected exactly

- A styled component from another file, or `styled(SomeComponent)`, selects the nearest component around it.
- What a `<canvas>` draws, such as a chart or a 3D scene, isn't made of page elements. You can select the canvas itself.
