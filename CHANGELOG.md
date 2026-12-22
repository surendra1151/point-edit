# Changelog

The CLI and four `@point-edit/*` packages share one version number. While it starts with 0, a new minor version (0.2.0) can change how things work; those changes are marked **Breaking**.

## 0.1.0-beta.2

- Edits work in apps with TypeScript 7.1, which new Vite apps come with. They failed with "Cannot read properties of undefined (reading 'fileExists')".
- The type check reads the tsconfig that covers the file. In apps made from Vite's template it used one without settings, so adding an element was refused and real type errors were missed.
- In a draft, elements and components can go before or after one of your components. It failed with "is in a hidden folder".
- The hover outline goes away when the pointer leaves the page. It stayed over the last element.
- In the change review, the red and green rows reach the end of long lines.

## 0.1.0-beta.1

- Added the point-edit setup CLI, searchable docs, and working examples for React, Tailwind and shared components.
- The playground uses its source alias only in development. Automated consumer checks install the actual package tarballs.
- Mixed files and changes made during review require explicit selection. A new dev server invalidates stale undo entries.
- Specific CSS questions prioritize related findings. Cached component scans use a set for file membership checks.

The first version:

- **Inspect** any element of a running React app: its component, source line, code and styles, on the page or on a canvas of every component.
- **Change it** with AI or by hand: preview, compare, review the diff, write it to the code, undo.
- **Edit the code** in the panel, with checks before each save.
- **New components** in a conversation with the AI, drafts, moving and duplicating parts, and a design system read from the code.
- **Diagnose** why a style doesn't apply or a layout breaks.
- **Hand over** to Claude Code, Codex or another agent over MCP, or send the changes for review as a pull request.
- **Safe writes:** multi-file changes are staged before writing. If a write fails, Point-and-Edit attempts to restore the original files.
- **Access:** only the computer running the dev server, unless `network` is on. Teams see the tools they need. Production builds leave Dev Mode out unless `production` is on.
