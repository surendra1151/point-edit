# Changelog

The CLI and four `@point-edit/*` packages share one version number. While it starts with 0, a new minor version (0.2.0) can change how things work; those changes are marked **Breaking**.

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
