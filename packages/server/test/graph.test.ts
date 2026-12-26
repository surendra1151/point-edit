import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { projectGraph, readGraph, type ProjectGraph } from "../src/graph/graph";

const APP: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }`,
  "src/App.tsx": `import { lazy } from "react";
import { Card, Kit as Box } from "@/ui";
import * as Menu from "./ui/menu";
import Home from "./Home.js";
import { useGames } from "./hooks/useGames";
const Late = lazy(() => import("./Late").then((m) => ({ default: m.Late })));
export default function App({ Icon }: { Icon: any }) {
  const games = useGames();
  return <Card.Root><Home /><Late /><Menu.Item /><Box /><Icon /><Gone /></Card.Root>;
}`,
  "src/Home.tsx": `import { memo } from "react";\nimport { Card } from "./ui/card";\nfunction Home() { const Card2 = Card; return <><Card /><Card2 /></>; }\nexport default memo(Home);`,
  "src/Late.tsx": `import { Button } from "acme-kit";\nexport const Late = () => <Button />;`,
  "src/hooks/useGames.ts": `import { useQuery } from "queries";\nexport const useGames = () => useQuery("/games");`,
  "src/ui/index.ts": `export * from "./card";\nexport { Kit } from "acme-kit";`,
  "src/ui/card.tsx": `export function Card({ children }: any) { return <div>{children}</div>; }`,
  "src/ui/menu.tsx": `export const Item = () => <li />;`,
  "src/ui/card.test.tsx": `import { Card } from "./card";\nexport const T = () => <Card />;`,
};
let root: string;
const at = (file: string) => path.join(root, file);
const write = (file: string, code: string) => {
  fs.mkdirSync(path.dirname(at(file)), { recursive: true });
  fs.writeFileSync(at(file), code);
};
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-graph-")));
  for (const [file, code] of Object.entries(APP)) write(file, code);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const leads = (g: ProjectGraph, from: string) => Object.fromEntries((g.out.get(from) ?? []).map((e) => [e.name, e.to]));
const plain = (g: ProjectGraph) => ({
  files: [...g.files.values()].map((f) => [f.file, f.code]), nodes: [...g.nodes], edges: g.edges, out: [...g.out], into: [...g.into],
});

describe("the project's graph", () => {
  it("links what is rendered and used to where it's written", () => {
    expect(leads(projectGraph(root), "src/App.tsx#App")).toEqual({
      "Card.Root": "src/ui/card.tsx#Card", Home: "src/Home.tsx#Home", Late: "src/Late.tsx#Late", "Menu.Item": "src/ui/menu.tsx#Item",
      Box: "pkg:acme-kit#Kit", useGames: "src/hooks/useGames.ts#useGames", Icon: undefined, Gone: undefined,
    });
    expect(leads(projectGraph(root), "src/Home.tsx#Home")).toEqual({ Card: "src/ui/card.tsx#Card", Card2: undefined });
    expect(leads(projectGraph(root), "src/hooks/useGames.ts#useGames")).toEqual({ useQuery: "pkg:queries#useQuery" });
  });
  it("knows who uses a component, without tests", () => {
    expect(projectGraph(root).into.get("src/ui/card.tsx#Card")?.map((e) => e.from)).toEqual(["src/App.tsx#App", "src/Home.tsx#Home"]);
  });
  it("reads only what changed, and the same graph comes back when nothing did", () => {
    const first = projectGraph(root);
    expect(projectGraph(root)).toBe(first);
    write("src/Late.tsx", `export const Late = () => <p />;`);
    const second = projectGraph(root);
    expect(second.files.get("src/Home.tsx")).toBe(first.files.get("src/Home.tsx"));
    expect(second.out.get("src/Late.tsx#Late")).toBeUndefined();
  });
  it("drops a link when what it led to is renamed or deleted, and finds it again", () => {
    write("src/ui/card.tsx", `export function Panel() { return <div />; }`);
    expect(leads(projectGraph(root), "src/App.tsx#App")["Card.Root"]).toBeUndefined();
    fs.rmSync(at("src/ui/card.tsx"));
    expect(leads(projectGraph(root), "src/App.tsx#App")["Card.Root"]).toBeUndefined();
    write("src/ui/card/index.tsx", APP["src/ui/card.tsx"]);
    expect(leads(projectGraph(root), "src/App.tsx#App")["Card.Root"]).toBe("src/ui/card/index.tsx#Card");
  });
  it("sees an edit of the same length whose date was put back", () => {
    const { atime, mtime } = fs.statSync(at("src/ui/menu.tsx"));
    projectGraph(root);
    write("src/ui/menu.tsx", APP["src/ui/menu.tsx"].replace("Item", "Iten"));
    fs.utimesSync(at("src/ui/menu.tsx"), atime, mtime);
    expect(leads(projectGraph(root), "src/App.tsx#App")["Menu.Item"]).toBeUndefined();
  });
  it("follows new import paths", () => {
    projectGraph(root);
    write("tsconfig.json", "{}");
    expect(leads(projectGraph(root), "src/App.tsx#App")["Card.Root"]).not.toBe("src/ui/card.tsx#Card");
  });
  it("keeps what a half-typed file last said", () => {
    projectGraph(root);
    write("src/Home.tsx", "export default function Home() { return <Ca");
    const g = projectGraph(root);
    expect(g.files.get("src/Home.tsx")?.stale).toBe(true);
    expect(leads(g, "src/App.tsx#App").Home).toBe("src/Home.tsx#Home");
  });
  it("doesn't hang on files that export each other", () => {
    write("src/a.ts", `export * from "./b";\nexport { X } from "./b";`);
    write("src/b.ts", `export * from "./a";\nexport { X } from "./a";`);
    write("src/c.tsx", `import { X, Y } from "./a";\nexport const C = () => <><X /><Y /></>;`);
    expect(leads(projectGraph(root), "src/c.tsx#C")).toEqual({ X: undefined, Y: undefined });
  });
  it("comes to the same as reading everything anew, whatever changes", () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const names = ["Alpha", "Beta", "Gamma", "Delta"];
    const places = ["src/a.tsx", "src/b.tsx", "src/ui/a.tsx", "src/ui/index.ts", "src/deep/index.tsx", "src/c.ts"];
    const sources = ["./a", "./b", "../a", "@/ui", "@/deep", "./ui/a", "kit", "./index", "@/c"];
    const pick = <T,>(list: T[]) => list[next(list.length)];
    const file = () => [
      `import { ${pick(names)} } from "${pick(sources)}";`, `import * as All from "${pick(sources)}";`, `import Main, { ${pick(names)} as Other } from "${pick(sources)}";`,
      next(2) ? `export * from "${pick(sources)}";` : "", next(3) ? "" : `export { ${pick(names)} as Again } from "${pick(sources)}";`,
      `export default function Page() { const x = useThing(); return <><${pick(names)} /><All.${pick(names)} /><Main /><Other /></>; }`,
      `const Own = () => <${pick(names)} />;\nexport { Own as ${pick(names)} };`,
    ].join("\n");
    let kept = readGraph(root);
    let linked = 0;
    for (let i = 0; i < 400; i++) {
      for (let n = next(3); n >= 0; n--) {
        const [one, two] = [pick(places), pick(places)];
        const what = next(5);
        if (what === 0) fs.rmSync(at(one), { force: true });
        else if (what === 1 && fs.existsSync(at(one))) { fs.mkdirSync(path.dirname(at(two)), { recursive: true }); fs.renameSync(at(one), at(two)); }
        else if (what === 2 && next(6) === 0) write("tsconfig.json", next(2) ? "{}" : APP["tsconfig.json"]);
        else write(one, file());
      }
      kept = readGraph(root, kept);
      linked += kept.graph.edges.filter((e) => e.to?.startsWith("src/")).length;
      expect(plain(kept.graph)).toEqual(plain(readGraph(root).graph));
    }
    expect(linked).toBeGreaterThan(1000);
  }, 30_000);
});
