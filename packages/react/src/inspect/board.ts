import type { MapNode } from "./pageMap";

/**
 * Lays a page tree out as a hierarchy board (an org chart): each node is a
 * fixed-size card, its children sit in a row beneath it, and every parent is
 * centred over its children. Pure geometry, so it's cheap to redo on every
 * page change and easy to test.
 */

export const CARD_W = 248;
export const THUMB_H = 156;
export const CARD_H = THUMB_H + 34;
const GAP_X = 32;
const GAP_Y = 72;

export type PlacedCard = {
  node: MapNode;
  x: number;
  y: number;
  depth: number;
  /** Keys from the top of the board down to this card. */
  path: string[];
  /** Children exist but are folded away. */
  folded: boolean;
  parentKey?: string;
};

export type Board = { cards: PlacedCard[]; width: number; height: number };

/** `isOpen` decides whether a node's children are shown. */
export function layoutBoard(root: MapNode, isOpen: (node: MapNode, depth: number) => boolean): Board {
  const widths = new Map<string, number>();
  const shown = (node: MapNode, depth: number) => (node.children.length > 0 && isOpen(node, depth) ? node.children : []);

  const measure = (node: MapNode, depth: number): number => {
    const kids = shown(node, depth);
    const row = kids.reduce((sum, child) => sum + measure(child, depth + 1), 0) + GAP_X * Math.max(0, kids.length - 1);
    const width = Math.max(CARD_W, row);
    widths.set(node.key, width);
    return width;
  };

  const cards: PlacedCard[] = [];
  let maxDepth = 0;
  const place = (node: MapNode, left: number, depth: number, path: string[], parentKey?: string) => {
    const width = widths.get(node.key) ?? CARD_W;
    const kids = shown(node, depth);
    const here = [...path, node.key];
    maxDepth = Math.max(maxDepth, depth);
    cards.push({
      node,
      x: left + (width - CARD_W) / 2,
      y: depth * (CARD_H + GAP_Y),
      depth,
      path: here,
      folded: node.children.length > 0 && kids.length === 0,
      parentKey,
    });
    const row = kids.reduce((sum, child) => sum + (widths.get(child.key) ?? CARD_W), 0) + GAP_X * Math.max(0, kids.length - 1);
    let x = left + (width - row) / 2;
    for (const child of kids) {
      place(child, x, depth + 1, here, node.key);
      x += (widths.get(child.key) ?? CARD_W) + GAP_X;
    }
  };

  const width = measure(root, 0);
  place(root, 0, 0, []);
  return { cards, width, height: (maxDepth + 1) * CARD_H + maxDepth * GAP_Y };
}

/** An elbow from the bottom of a parent card to the top of a child card. */
export function connector(parent: PlacedCard, child: PlacedCard): string {
  const px = parent.x + CARD_W / 2;
  const py = parent.y + CARD_H;
  const cx = child.x + CARD_W / 2;
  const cy = child.y;
  const mid = py + (cy - py) / 2;
  return `M${px},${py}V${mid}H${cx}V${cy}`;
}
