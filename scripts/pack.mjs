import fs from "node:fs";
import { execFileSync } from "node:child_process";

fs.mkdirSync("dist/beta", { recursive: true });
execFileSync("npm", ["pack", "--pack-destination", "dist/beta", "--silent",
  "-w", "@point-edit/core", "-w", "@point-edit/server", "-w", "@point-edit/vite-plugin",
  "-w", "@point-edit/react", "-w", "point-edit"], { stdio: "inherit" });
