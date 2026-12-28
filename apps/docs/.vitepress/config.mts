import { defineConfig } from "vitepress";

const repo = "https://github.com/surendra1151/point-edit";
const page = (text: string, link: string) => ({ text, link });

export default defineConfig({
  title: "Point-and-Edit",
  description: "Point at any part of your running React app, see the code behind it, and change it.",
  lang: "en-US",
  outDir: "dist",
  cleanUrls: true,
  srcExclude: ["README.md"],
  // Dark first, like Dev Mode itself.
  appearance: "dark",
  head: [
    ["meta", { name: "theme-color", content: "#0a0a0a" }],
    ["meta", { property: "og:title", content: "Point-and-Edit" }],
    ["meta", { property: "og:description", content: "Your application is your editor. For React and Vite." }],
  ],
  // GitHub Pages serves the site from /point-edit/, so the icon needs the base too.
  transformHead: ({ siteData }) => [["link", { rel: "icon", type: "image/svg+xml", href: `${siteData.base}logo.svg` }]],
  themeConfig: {
    logo: "/logo.svg",
    search: { provider: "local" },
    outline: { level: [2, 3] },
    nav: [
      page("Guide", "/start/install"),
      page("Reference", "/reference/plugin"),
      page("Help", "/help/troubleshooting"),
      { text: "0.1 beta", items: [page("What's new", `${repo}/blob/main/CHANGELOG.md`), page("npm", "https://www.npmjs.com/package/point-edit")] },
    ],
    sidebar: [
      {
        text: "Get started",
        items: [page("What it is", "/start/what-is-it"), page("Install", "/start/install"), page("Your first edit", "/start/first-edit"), page("Example apps", "/start/examples")],
      },
      {
        text: "Guides",
        items: [
          page("Canvas and Live page", "/guides/canvas"),
          page("Inspect an element", "/guides/inspect"),
          page("Fix CSS problems", "/guides/diagnose"),
          page("Change with AI", "/guides/change-with-ai"),
          page("Edit parts directly", "/guides/edit-parts"),
          page("Edit the code", "/guides/edit-code"),
          page("Add elements", "/guides/add-elements"),
          page("Pages", "/guides/pages"),
          page("Screen sizes", "/guides/screen-sizes"),
          page("Create components", "/guides/create-components"),
          page("Design system", "/guides/design-system"),
          page("Review, write and undo", "/guides/review-and-undo"),
        ],
      },
      {
        text: "AI and agents",
        items: [page("Set up AI", "/ai/setup"), page("Claude Code and Codex", "/ai/agents"), page("Your own agent (MCP)", "/ai/mcp")],
      },
      {
        text: "Teams",
        items: [page("Team roles", "/teams/roles"), page("Send for review", "/teams/send-for-review"), page("Who can open it", "/teams/access")],
      },
      {
        text: "Reference",
        items: [
          page("Plugin options", "/reference/plugin"),
          page("PointEdit component", "/reference/component"),
          page("Environment variables", "/reference/environment"),
          page("Commands", "/reference/commands"),
          page("Keyboard shortcuts", "/reference/shortcuts"),
          page("Command-line tool", "/reference/cli"),
          page("AI handler", "/reference/ai-handler"),
          page("Apps without Tailwind", "/reference/without-tailwind"),
          page("Production builds", "/reference/production"),
        ],
      },
      { text: "Help", items: [page("Troubleshooting", "/help/troubleshooting"), page("Known limits", "/help/limits")] },
    ],
    editLink: { pattern: `${repo}/edit/main/apps/docs/:path`, text: "Edit this page on GitHub" },
    socialLinks: [{ icon: "github", link: repo }],
    footer: { message: "Released under the MIT License." },
  },
});
