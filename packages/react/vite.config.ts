import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Library build: ESM, React and lucide-react left to the consumer, overlay
// code-split into its own lazy chunk, CSS inlined as a string for the shadow root.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // Preserve the draft preview’s @vite-ignore for downstream Vite dev servers.
    minify: false,
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      fileName: "index",
    },
    rollupOptions: {
      // Every entry point of React, react-dom/client included: a bundled copy is this repo's
      // version, and it breaks in an app on another one.
      external: [/^react(-dom)?(\/|$)/, "lucide-react"],
    },
    sourcemap: true,
  },
});
