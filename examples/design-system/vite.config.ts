import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import pointEdit from "@point-edit/vite-plugin";

export default defineConfig({ plugins: [pointEdit({ enabled: true }), react()] });
