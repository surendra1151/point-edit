import { describe, expect, it } from "vitest";
import { CARD_H, CARD_W, connector, layoutBoard } from "../src/inspect/board";
import type { MapNode } from "../src/inspect/pageMap";

const node = (key: string, children: MapNode[] = []): MapNode => ({
  key,
  label: key,
  kind: "component",
  elements: [],
  source: null,
  hidden: false,
  children,
});

describe("layoutBoard", () => {
  const tree = node("app", [node("a", [node("a1"), node("a2")]), node("b")]);

  it("puts each level on its own row and centres parents over their children", () => {
    const { cards } = layoutBoard(tree, () => true);
    const at = (key: string) => cards.find((c) => c.node.key === key)!;
    expect(at("app").y).toBe(0);
    expect(at("a").y).toBe(at("b").y);
    expect(at("a1").y).toBeGreaterThan(at("a").y + CARD_H);
    expect(at("a").x + CARD_W / 2).toBe((at("a1").x + at("a2").x + CARD_W) / 2);
    expect(at("a2").x).toBeGreaterThanOrEqual(at("a1").x + CARD_W);
    expect(at("a1").path).toEqual(["app", "a", "a1"]);
    expect(at("a1").parentKey).toBe("a");
  });

  it("folds children away when a node is closed", () => {
    const { cards, height } = layoutBoard(tree, (n) => n.key !== "a");
    expect(cards.map((c) => c.node.key)).toEqual(["app", "a", "b"]);
    expect(cards.find((c) => c.node.key === "a")!.folded).toBe(true);
    expect(height).toBeLessThan(3 * CARD_H);
  });

  it("joins a parent to a child with an elbow", () => {
    const { cards } = layoutBoard(tree, () => true);
    const [app, a] = cards;
    expect(connector(app, a)).toMatch(/^M[\d.]+,\d+V[\d.]+H[\d.]+V\d+$/);
  });
});
