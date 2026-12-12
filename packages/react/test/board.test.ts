import { describe, expect, it } from "vitest";
import { CARD_H, CARD_W, columnsFor, connector, layoutBoard, layoutGroups } from "../src/inspect/board";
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

  it("wraps a long row of children into a grid fed by a trunk line", () => {
    const wide = node(
      "app",
      Array.from({ length: 12 }, (_, i) => node(`c${i}`)),
    );
    const { cards, width } = layoutBoard(wide, () => true);
    const kids = cards.filter((c) => c.depth === 1);
    const rows = [...new Set(kids.map((c) => c.y))];
    expect(columnsFor(12)).toBe(5);
    expect(rows).toHaveLength(3);
    expect(kids.filter((c) => c.y === rows[0])).toHaveLength(5);
    expect(width).toBeLessThan(6 * CARD_W);
    // No two cards overlap.
    for (const a of cards)
      for (const b of cards) if (a !== b) expect(Math.abs(a.x - b.x) >= CARD_W || Math.abs(a.y - b.y) >= CARD_H).toBe(true);
    // The first row hangs straight off the parent; later rows come down the trunk, left of the grid.
    const [app] = cards;
    expect(kids[0].via).toBeUndefined();
    const later = kids[kids.length - 1];
    expect(later.via!.trunkX).toBeLessThan(Math.min(...kids.map((c) => c.x)));
    expect(connector(app, later)).toContain(`H${later.via!.trunkX}V${later.via!.laneY}`);
  });

  it("keeps a few children on one row", () => {
    const few = node("app", [node("a"), node("b"), node("c"), node("d")]);
    const { cards } = layoutBoard(few, () => true);
    expect(new Set(cards.filter((c) => c.depth === 1).map((c) => c.y)).size).toBe(1);
  });
});

describe("layoutGroups", () => {
  it("puts each group under its heading in rows, skipping empty groups", () => {
    const nodes = Array.from({ length: 8 }, (_, i) => node(`b${i}`));
    const board = layoutGroups(
      [
        { title: "Buttons", nodes },
        { title: "Links", nodes: [] },
        { title: "Headings", nodes: [node("h")] },
      ],
      6,
    );
    expect(board.labels?.map((l) => l.text)).toEqual(["Buttons · 8", "Headings · 1"]);
    expect(new Set(board.cards.slice(0, 8).map((c) => c.y)).size).toBe(2);
    expect(board.cards[8].y).toBeGreaterThan(board.labels![1].y);
    expect(board.cards.every((c) => c.parentKey === undefined)).toBe(true);
  });
});
