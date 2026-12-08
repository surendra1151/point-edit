import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import pointEdit from "@point-edit/vite-plugin";

export default defineConfig({
  plugins: [pointEdit(), react(), tailwindcss()],
  resolve: {
    alias: {
      // Develop against the overlay's source so edits hot-reload without a package build.
      "@point-edit/react": path.resolve(__dirname, "../../packages/react/src/index.ts"),
    },
  },
  server: { port: 5180 },
});
