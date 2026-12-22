import fs from "node:fs";
import path from "node:path";

export function assertExcluded(dist) {
  const files = fs.readdirSync(dist, { recursive: true }).filter((file) => /\.(html|m?js|css)$/.test(file));
  if (!files.some((file) => /\.m?js$/.test(file))) throw new Error("Missing production JS");
  for (const file of files) {
    const code = fs.readFileSync(path.join(dist, file), "utf8");
    const marker = /data-pe-id|__point-edit|__POINT_EDIT__|PointEditOverlay|Open Dev Mode|data-pe-overlay/.exec(code);
    if (marker) throw new Error(`${file} includes editor marker ${marker[0]}`);
  }
  console.log("Production exclusion passed:", dist);
}

if (process.argv[1] === import.meta.filename) assertExcluded("apps/playground/dist");
