import { OWN_PARTS, patternFor } from "../code/patterns.js";
import { words } from "../code/retrieve.js";
import { readKit } from "../design/kits.js";
import type { ProjectUi } from "./brief.js";

/** The parts of a library worth a look for this request, besides the ones the project uses. */
function fitting(names: string[], topic: string): string[] {
  const pattern = patternFor(topic);
  const base = pattern && OWN_PARTS[pattern.name] ? names.filter((n) => OWN_PARTS[pattern.name].test(n)) : [];
  // With a dialog come its title and actions.
  const family = names.filter((n) => base.some((b) => n !== b && n.startsWith(b) && /^[A-Z]/.test(n.slice(b.length)))).slice(0, 8);
  const said = words(topic);
  const named = names.filter((n) => [...words(n)].every((w) => said.has(w) || said.has(`${w}s`))).slice(0, 6);
  return [...new Set([...base.slice(0, 2), ...family, ...named])];
}

/** A line for each part of the project's libraries, as for its own components. Adds to `ui` what their types say. */
export function kitComponents(root: string, ui: ProjectUi, topic: string): { lines: string[]; others: string } {
  const lines: string[] = [];
  const others: string[] = [];
  for (const kit of ui.kits) {
    const most = [...kit.parts.keys()].sort((a, b) => (ui.uses.get(b)?.files ?? 0) - (ui.uses.get(a)?.files ?? 0)).slice(0, 30);
    const taken = new Set(ui.files.flatMap((f) => [...f.defines]));
    const pick = (names: string[]) => [...most, ...fitting(names, topic).filter((n) => !kit.parts.has(n) && !taken.has(n))];
    const usedProps = (part: string) => ui.files.filter((f) => f.renders.has(part)).slice(0, 20).flatMap((f) => [...f.code.matchAll(new RegExp(`<${part}(?:\\.\\w+)?\\s[^>]*`, "g"))].map(([m]) => m)).join(" ");
    const types = readKit(root, kit.name, pick, usedProps);
    const names = types ? pick(types.names) : most;
    for (const name of names) {
      const its = types?.parts.get(name);
      const said = its?.required.length ? `required: ${its.required.join(", ")}` : "props";
      lines.push(`${name}(${said}) — ${kit.parts.get(name) ?? `import { ${name} } from "${kit.name}";`}`);
      const more = [its?.options, its?.parts.length && `parts: ${its.parts.join(", ")}`].filter(Boolean).join("; ");
      if (more) ui.options.set(name, more);
      if (!kit.parts.has(name)) kit.parts.set(name, `import { ${name} } from "${kit.name}";`);
    }
    ui.files.push({ file: kit.name, code: "", tags: new Set(), renders: new Set(), defines: new Set(names), shared: true });
    const rest = types?.names.filter((n) => !names.includes(n) && !taken.has(n) && !types.names.some((b) => b !== n && n.startsWith(b) && /^[A-Z]/.test(n.slice(b.length)))) ?? [];
    if (rest.length) others.push(`Also in ${kit.name}: ${rest.slice(0, 70).join(", ")}`);
  }
  return { lines, others: others.join("\n") };
}
