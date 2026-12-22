# Example apps

The repository has three small apps with Dev Mode set up, and a larger demo dashboard. None of them needs an AI key.

```sh
git clone https://github.com/surendra1151/point-edit.git
cd point-edit
npm ci
npm run build
```

Use Node 22. Then start one:

| App | Command | Try this |
| --- | --- | --- |
| [Launch checklist](https://github.com/surendra1151/point-edit/tree/main/examples/react-vite), plain CSS | `npm run dev -w examples/react-vite` | Select the heading and find it in `App.jsx`. |
| [Event ticket](https://github.com/surendra1151/point-edit/tree/main/examples/react-tailwind), Tailwind | `npm run dev -w examples/react-tailwind` | Fix the button's padding: [your first edit](/start/first-edit). |
| [Component gallery](https://github.com/surendra1151/point-edit/tree/main/examples/design-system), shared components | `npm run dev -w examples/design-system` | Open **Design system** and find the three uses of `Action`. |
| [Acme Console](https://github.com/surendra1151/point-edit/tree/main/apps/playground), a full dashboard | `npm run dev` | Follow the "Try Point-and-Edit" checklist on the page. |

Edits here change the example's real files. Run `git diff` to see them.
