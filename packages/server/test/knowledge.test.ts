import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApplyService, styleKnowledge, suggestCodeChange } from "../src/index";
import { changeKnowledge, connections } from "../src/compose/knowledge";
import { projectGraph } from "../src/graph/graph";

const APP: Record<string, string> = {
  "package.json": JSON.stringify({ dependencies: { react: "19", "acme-kit": "1", queries: "1" } }),
  "src/main.tsx": `import { AcmeProvider } from "acme-kit";\nimport { theme } from "./theme";\nimport { Home } from "./Home";\nrender(<AcmeProvider theme={theme}><Home a="1" /></AcmeProvider>);`,
  "src/theme.ts": `export const theme = { primary: "plum" };`,
  "src/Home.tsx": `import { Button, Text } from "acme-kit";\nimport { GameCard } from "./GameCard";\nexport function Home({ a }: { a: string }) { return <><Text>{a}</Text><GameCard id="1" Icon={null} /><Button tone="loud">Go</Button></>; }`,
  "src/Search.tsx": `import { Button } from "acme-kit";\nimport { GameCard } from "./GameCard";\nexport function Search({ a }: { a: string }) { return <><GameCard id={a} Icon={null} /><Button tone="calm">Go</Button></>; }`,
  "src/Score.tsx": `export function Score({ value }: { value: number }) { return <b>{value}</b>; }`,
  "src/useGames.ts": `import { useQuery } from "queries";\nexport const useGames = () => useQuery("/games");`,
  "src/GameCard.tsx": `import { useState } from "react";
import { Card, Text } from "acme-kit";
import { Score } from "./Score";
import { useGames } from "./useGames";
const LIMIT = 3;
export function GameCard({ id, Icon }: { id: string; Icon: any }) {
  const [open] = useState(false);
  const { remove } = useGames();
  return (
    <Card>
      <h2 onClick={remove}>{id}</h2>
      <Text><Icon /></Text>
      <Score value={LIMIT} />
    </Card>
  );
}
`,
  "node_modules/acme-kit/package.json": JSON.stringify({ name: "acme-kit" }),
};
let root: string;
const write = (file: string, code: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), code);
};
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-known-")));
  for (const [file, code] of Object.entries(APP)) write(file, code);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});
const spot = { file: "src/GameCard.tsx", line: 11, component: "GameCard" };

describe("what the AI is told about the code it changes", () => {
  it("says who renders the component, what it's made of and where its data comes from", () => {
    expect(connections(projectGraph(root), spot)).toBe(`GameCard is in src/GameCard.tsx.
Rendered by: Home (src/Home.tsx); Search (src/Search.tsx). A change to it shows in all of them.
Made of: Card, Text (acme-kit); Score (src/Score.tsx).
Data and behavior from: useGames (src/useGames.ts). Go on using these; don't add another way to do the same.
Decided while it runs: Icon.`);
  });
  it("goes by the line, and says nothing about a place that isn't there", () => {
    const graph = projectGraph(root);
    expect(connections(graph, { ...spot, component: "Wrong" })).toContain("GameCard is in");
    expect(connections(graph, { file: "src/Gone.tsx", line: 1, component: "Gone" })).toBe("");
    expect(connections(graph, { file: "../../etc/passwd", line: 1 })).toBe("");
  });
  it("offers the library's parts and the theme, never the file's own component", () => {
    const { text, rule } = changeKnowledge(root, [spot], "add a delete button to the game card");
    expect(rule).toContain("built with acme-kit");
    expect(text).toContain(`Button(props) — import { Button } from "acme-kit";`);
    expect(text).toContain(`primary: "plum"`);
    expect(text).not.toContain("GameCard(");
  });
  it("is up to date for the next request", () => {
    changeKnowledge(root, [spot], "x");
    fs.rmSync(path.join(root, "src/Search.tsx"));
    write("src/Score.tsx", `export function Points({ value }: { value: number }) { return <b>{value}</b>; }`);
    const { text } = changeKnowledge(root, [spot], "show the points");
    expect(text).not.toMatch(/Search|Score \(|Score\(/);
    expect(text).toContain("Points(");
  });
  it("goes with a code change", async () => {
    const mock = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}", { status: 500 }));
    vi.stubGlobal("fetch", mock);
    await suggestCodeChange(root, { ...spot, column: 7, request: "add a delete button" }, { apiKey: "k", model: "m" }, createApplyService(root));
    const { messages } = JSON.parse(String(mock.mock.calls[0][1].body)) as { messages: { content: string }[] };
    expect(messages[0].content).toContain("built with acme-kit");
    expect(messages[1].content).toContain("Rendered by: Home (src/Home.tsx)");
    expect(messages[1].content).toContain(`import { Button } from "acme-kit"`);
  });
  it("tells a style change the theme and the place, not the parts", () => {
    const text = styleKnowledge(root, spot);
    expect(text).toContain("GameCard is in");
    expect(text).toContain("plum");
    expect(text).not.toContain("components_to_reuse");
  });
});
