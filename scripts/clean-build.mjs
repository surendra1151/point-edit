import fs from "node:fs";
import path from "node:path";

// tsc leaves emitted modules behind after a source rename or deletion.
// Clean only these generated package outputs, never the release archives.
for (const name of ["core", "server", "vite-plugin", "react"]) {
  const output = path.resolve(import.meta.dirname, "..", "packages", name, "dist");
  fs.rmSync(output, { recursive: true, force: true });
}
