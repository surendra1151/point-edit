# Team roles

Developers, designers and product people can each see only the tools they need.

## Set your team

Each person adds one line to their own `.env.local`, then restarts the dev server:

```sh
POINT_EDIT_TEAM=design
```

Use `developer`, `design` or `product`. Without it, you're a developer.

## What each team can do

| | Developer | Design | Product |
| --- | :---: | :---: | :---: |
| Inspect, and preview AI changes | ✓ | ✓ | ✓ |
| Change text in the code | ✓ | ✓ | ✓ |
| Change styles and sizes in the code | ✓ | ✓ | – |
| Move, duplicate and delete parts; create components | ✓ | ✓ | – |
| Add to and edit the design system | ✓ | ✓ | – |
| See the code | ✓ | ✓ | – |
| Edit the code, AI code changes, and delete pages | ✓ | – | – |
| Send to an agent | ✓ | – | – |
| [Send for review](/teams/send-for-review) | ✓ | ✓ | ✓ |

Tools a team can't use are hidden, and the dev server refuses them too.

## Change a team or add one

List what each team may do:

```ts
pointEdit({
  enabled: true,
  teams: {
    marketing: ["preview", "text", "review"],
    product: false, // no Dev Mode for this team
  },
});
```

| Ability | Allows |
| --- | --- |
| `preview` | Previewing and keeping changes |
| `text` | Writing text changes |
| `style` | Writing style and size changes |
| `canvas` | Moving, duplicating and deleting parts, new components and pages, and a page's address and title |
| `design` | Changing the design system |
| `code:read` | Seeing the code |
| `code` | The code editor, AI code changes and deleting pages |
| `agent` | Sending to an agent |
| `review` | Sending for review |

::: warning Roles aren't a lock
Anyone with the code can change their own `.env.local`. Protect your main branch with [pull request reviews](/teams/send-for-review#make-review-required).
:::
