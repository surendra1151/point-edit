# Try the real overlay

Use Node 22. From the repository root, run `npm ci` and `npm run build`, then pick one app.

| App | Command | First exercise |
| --- | --- | --- |
| [Plain React + CSS](react-vite) | `npm run dev -w examples/react-vite` | Toggle a task, then inspect the heading and find App.jsx. |
| [Tailwind](react-tailwind) | `npm run dev -w examples/react-tailwind` | Select Reserve a spot and preview a fix for the padding conflict in Diagnose. |
| [Shared components](design-system) | `npm run dev -w examples/design-system` | Find Action in Design system and compare its three usages. |

Open the printed local URL. Press Shift+D for Dev Mode and C from the canvas for the live page. No key is needed. Edits here can change the actual example files. Review the diff and undo before restarting Vite.

Run `npm run examples:build` to build all three production apps. To copy one outside this workspace before publication, use the [CLI's local install](../packages/cli/README.md#before-publication) from the copied app.
