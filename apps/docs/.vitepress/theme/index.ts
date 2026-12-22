import DefaultTheme from "vitepress/theme-without-fonts";
import "./style.css";

// Links to the old one-page site, such as /#install.
const MOVED: Record<string, string> = {
  start: "start/first-edit",
  install: "start/install",
  examples: "start/examples",
  inspect: "guides/inspect",
  compose: "guides/create-components",
  design: "guides/design-system",
  ai: "ai/setup",
  release: "reference/production",
  help: "help/troubleshooting",
};

export default {
  extends: DefaultTheme,
  enhanceApp({ siteData }) {
    if (import.meta.env.SSR) return;
    const { pathname, hash } = window.location;
    const to = MOVED[hash.slice(1)];
    if (to && pathname === siteData.value.base) window.location.replace(siteData.value.base + to);
  },
} satisfies typeof DefaultTheme;
