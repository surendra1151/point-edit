#!/usr/bin/env node
// Stands in for Claude Code in the tests: the config points POINT_EDIT_CLAUDE here, so no real agent ever starts.
import fs from "node:fs";
import path from "node:path";

let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
const say = (event) => console.log(JSON.stringify(event));
const file = path.join(process.cwd(), "src/components/Settings.tsx");
const edit = (from, to) => {
  say({ type: "assistant", message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: file } }] } });
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(from, to));
};

if (prompt.includes("take your time")) {
  edit("p-2 p-6", "p-6");
  setInterval(() => {}, 1000); // until it's stopped
} else {
  // Long enough for the page to show it at work.
  setTimeout(() => {
    if (prompt.includes("remove classes p-2")) edit("p-2 p-6", "p-6");
    say({ type: "result", is_error: false, result: "Removed p-2 from the button." });
  }, 1500);
}
