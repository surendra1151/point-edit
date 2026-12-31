import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import pointEdit from "@point-edit/vite-plugin";
import tailwind from "@tailwindcss/vite";

export default defineConfig({ plugins: [pointEdit({ enabled: true }), react(), tailwind()] });
