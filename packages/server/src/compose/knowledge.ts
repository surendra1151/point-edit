import { usesTailwind } from "../code/context.js";
import { reuseRule } from "../code/reuse.js";
import { projectKits } from "../design/kits.js";
import { findWrapper } from "../design/wrapper.js";
import { projectGraph, type NodeId, type ProjectGraph } from "../graph/graph.js";
import { assemble, LOOK_FIRST, pickComponents, readUi, stylingRule } from "./brief.js";
import { projectComponents } from "./catalog.js";
import { dataText, pagesText } from "./data.js";
import { kitComponents } from "./kitParts.js";

/** What the project has to build with, picked for one request. The same for a new component and for a change to one. */
export function projectParts(root: string, sample: string, topic: string) {
  const ui = readUi(root);
  const kit = kitComponents(root, ui, topic);
  const kits = ui.kits.map((k) => k.name);
  return { ui, kits, others: kit.others, catalog: [...projectComponents(root, sample), ...kit.lines], theme: findWrapper(root, kits) };
}

export const themeText = ({ theme, file }: { theme: string; file?: string }) =>
  theme && `The look of the whole app is set here (${file}), and components already get it. Refer to its names; never repeat its values:\n${theme}`;

/** An element's place in the code. */
export type CodeSpot = { file: string; line: number; component?: string };

const MOST = 6;
const said = (rows: string[]) => rows.slice(0, MOST).join("; ") + (rows.length > MOST ? `; and ${rows.length - MOST} more` : "");

/** The component an element is written in: the one around its line, else the one it's said to be in. */
function nodeAt(graph: ProjectGraph, { file, line, component }: CodeSpot): NodeId | undefined {
  const source = graph.files.get(file);
  const end = source?.code.split("\n").slice(0, line).join("\n").length ?? 0;
  const around = [...(source?.facts.defines.values() ?? [])].find((d) => d.kind !== "other" && d.line <= line && end <= d.end && end > d.start);
  const name = around?.name ?? component;
  return name && graph.nodes.has(`${file}#${name}`) ? `${file}#${name}` : undefined;
}

/** What a component is connected to: who renders it, what it's made of and where its data comes from. */
export function connections(graph: ProjectGraph, spot: CodeSpot): string {
  const id = nodeAt(graph, spot);
  const node = id && graph.nodes.get(id);
  if (!node) return "";
  const nameOf = (n: NodeId) => {
    const at = graph.nodes.get(n);
    const name = n.slice(n.indexOf("#") + 1);
    return name === "default" || !name ? (at?.file ?? n.split("#")[0]) : name;
  };
  const users = [...new Set((graph.into.get(id) ?? []).map((e) => e.from))].filter((n) => n !== id).map((n) => `${nameOf(n)} (${n.split("#")[0]})`);
  const made = (kind: "renders" | "uses") => {
    const from = new Map<string, Set<string>>();
    for (const e of graph.out.get(id) ?? []) {
      if (e.kind !== kind || !e.to || e.to === id || e.to.startsWith("pkg:react#")) continue;
      const place = e.to.startsWith("pkg:") ? e.to.slice(4).split("#")[0] : e.to.split("#")[0];
      from.set(place, (from.get(place) ?? new Set()).add(e.name));
    }
    return [...from].map(([place, names]) => `${[...names].slice(0, 12).join(", ")} (${place})`);
  };
  const [renders, uses] = [made("renders"), made("uses")];
  const given = [...new Set((graph.out.get(id) ?? []).filter((e) => e.kind === "renders" && !e.to).map((e) => e.name))];
  return [
    `${nameOf(id)} is in ${node.file}.`,
    users.length ? `Rendered by: ${said(users)}. ${users.length > 1 ? "A change to it shows in all of them." : ""}`.trim() : "",
    renders.length ? `Made of: ${said(renders)}.` : "",
    uses.length ? `Data and behavior from: ${said(uses)}. Go on using these; don't add another way to do the same.` : "",
    given.length ? `Decided while it runs: ${given.slice(0, MOST).join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}

const placesOf = (root: string, spots: CodeSpot[]) => {
  const graph = projectGraph(root);
  return [...new Set(spots.map((s) => connections(graph, s)).filter(Boolean))].slice(0, 5).join("\n\n");
};

/** For a change to code that's there: what it's connected to, what to build with, and the theme. */
export function changeKnowledge(root: string, spots: CodeSpot[], request: string, max = 11_500) {
  const parts = projectParts(root, spots[0].file, request);
  const here = new Set(spots.flatMap((s) => [...(projectGraph(root).files.get(s.file)?.facts.defines.keys() ?? [])]));
  // A file can't import what it defines itself.
  const reusable = pickComponents(parts.catalog.filter((line) => !here.has(line.split("(")[0])), parts.ui, request);
  return {
    catalog: parts.catalog,
    /** For the rules: how to style with the library this project is built with. */
    rule: [parts.kits.length ? stylingRule(usesTailwind(root), parts.kits) : "", reuseRule(root)].filter(Boolean).join("\n"),
    text: assemble([
      { tag: "connections", keep: 3, text: placesOf(root, spots) },
      { tag: "data_and_state", keep: 2.5, text: dataText(root, spots[0].file, request) },
      { tag: "pages", keep: 2.2, text: pagesText(root, request) },
      { tag: "components_to_reuse", keep: 2, text: reusable.length || parts.others ? [LOOK_FIRST, ...reusable, parts.others].filter(Boolean).join("\n") : "" },
      { tag: "theme", keep: 1, text: themeText(parts.theme) },
    ], max).text,
  };
}

/** For a style change alone: the same, without the parts to build with. */
export function styleKnowledge(root: string, spot: CodeSpot, max = 3500): string {
  const kits = projectKits(root);
  return assemble([
    { tag: "connections", keep: 2, text: placesOf(root, [spot]) },
    { tag: "theme", keep: 1, text: kits.length ? themeText(findWrapper(root, kits)).slice(0, 2500) : "" },
  ], max).text;
}
