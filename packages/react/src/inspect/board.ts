import type { MapNode } from "./pageMap";

/**
 * Lays a page tree out as a hierarchy board (an org chart): each node is a
 * fixed-size card with its children beneath it, and every parent centred
 * over them. A long row of children wraps into a grid, fed by a trunk line
 * down its left side, so a wide page stays readable instead of shrinking to
 * fit. Pure geometry, so it's cheap to redo on every page change and easy to
 * test.
 */

export const CARD_W = 248;
export const THUMB_H = 156;
export const CARD_H = THUMB_H + 34;
const GAP_X = 32;
const GAP_Y = 72;
/** Room on the left of a wrapped grid for its trunk line. */
const TRUNK = GAP_X;
/** Up to this many children stay in one row. */
const ONE_ROW = 4;
const MAX_COLS = 6;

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
  /** For a card below the first row of a wrapped grid: the trunk it hangs off. */
  via?: { trunkX: number; laneY: number };
};

export type Board = { cards: PlacedCard[]; width: number; height: number; labels?: { text: string; x: number; y: number }[] };

type Box = { w: number; h: number; rows: { kids: MapNode[]; w: number; h: number }[]; wrapped: boolean };

/** How many cards wide a wrapped row may be: roughly twice as wide as tall. */
export function columnsFor(count: number): number {
  return count <= ONE_ROW ? count : Math.min(MAX_COLS, Math.ceil(Math.sqrt(count * 2)));
}

/** `isOpen` decides whether a node's children are shown. */
export function layoutBoard(root: MapNode, isOpen: (node: MapNode, depth: number) => boolean): Board {
  const boxes = new Map<string, Box>();
  const shown = (node: MapNode, depth: number) => (node.children.length > 0 && isOpen(node, depth) ? node.children : []);

  const measure = (node: MapNode, depth: number): Box => {
    const kids = shown(node, depth);
    const sizes = kids.map((child) => measure(child, depth + 1));
    // A few children always share a row; more wrap at a grid's width (or the widest child's).
    const limit =
      kids.length <= ONE_ROW ? Infinity : Math.max(columnsFor(kids.length) * (CARD_W + GAP_X) - GAP_X, ...sizes.map((b) => b.w));
    // Greedy rows: a child goes on the current row while it fits under the limit.
    const rows: Box["rows"] = [];
    kids.forEach((child, i) => {
      const size = sizes[i];
      const row = rows[rows.length - 1];
      if (row && row.w + GAP_X + size.w <= limit) {
        row.kids.push(child);
        row.w += GAP_X + size.w;
        row.h = Math.max(row.h, size.h);
      } else {
        rows.push({ kids: [child], w: size.w, h: size.h });
      }
    });
    const wrapped = rows.length > 1;
    const block = Math.max(0, ...rows.map((r) => r.w)) + (wrapped ? TRUNK : 0);
    const box: Box = {
      w: Math.max(CARD_W, block),
      h: CARD_H + rows.reduce((sum, r) => sum + GAP_Y + r.h, 0),
      rows,
      wrapped,
    };
    boxes.set(node.key, box);
    return box;
  };

  const cards: PlacedCard[] = [];
  const place = (
    node: MapNode,
    left: number,
    top: number,
    depth: number,
    path: string[],
    parentKey?: string,
    via?: PlacedCard["via"],
  ) => {
    const box = boxes.get(node.key)!;
    const here = [...path, node.key];
    cards.push({
      node,
      x: left + (box.w - CARD_W) / 2,
      y: top,
      depth,
      path: here,
      folded: node.children.length > 0 && box.rows.length === 0,
      parentKey,
      via,
    });
    const block = Math.max(0, ...box.rows.map((r) => r.w));
    // One row is centred under the card; a wrapped grid is left-aligned after its trunk.
    const blockLeft = left + (box.w - block - (box.wrapped ? TRUNK : 0)) / 2 + (box.wrapped ? TRUNK : 0);
    let y = top + CARD_H + GAP_Y;
    box.rows.forEach((row, r) => {
      let x = box.wrapped ? blockLeft : left + (box.w - row.w) / 2;
      const lane = r > 0 ? { trunkX: blockLeft - TRUNK / 2, laneY: y - GAP_Y / 2 } : undefined;
      for (const child of row.kids) {
        place(child, x, y, depth + 1, here, node.key, lane);
        x += boxes.get(child.key)!.w + GAP_X;
      }
      y += row.h + GAP_Y;
    });
  };

  const { w, h } = measure(root, 0);
  place(root, 0, 0, 0, []);
  return { cards, width: w, height: h };
}

/**
 * The line from the bottom of a parent card to the top of a child card: an
 * elbow, or for a later row of a wrapped grid, down the trunk to that row's lane.
 */
export function connector(parent: PlacedCard, child: PlacedCard): string {
  const px = parent.x + CARD_W / 2;
  const py = parent.y + CARD_H;
  const cx = child.x + CARD_W / 2;
  const cy = child.y;
  const first = py + GAP_Y / 2;
  if (child.via) return `M${px},${py}V${first}H${child.via.trunkX}V${child.via.laneY}H${cx}V${cy}`;
  return `M${px},${py}V${first}H${cx}V${cy}`;
}

const LABEL_H = 44;
const ROW_GAP = 32;
const SECTION_GAP = 56;

/** Sections of cards under a heading each (Buttons, Headings…), in rows of up to `cols`. No connectors. */
export function layoutGroups(groups: { title: string; nodes: MapNode[] }[], cols = 6): Board {
  const cards: PlacedCard[] = [];
  const labels: NonNullable<Board["labels"]> = [];
  let y = 0;
  let width = 0;
  for (const { title, nodes } of groups) {
    if (nodes.length === 0) continue;
    labels.push({ text: `${title} · ${nodes.length}`, x: 0, y });
    y += LABEL_H;
    nodes.forEach((node, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      cards.push({ node, x: col * (CARD_W + GAP_X), y: y + row * (CARD_H + ROW_GAP), depth: 0, path: [node.key], folded: false });
    });
    const rows = Math.ceil(nodes.length / cols);
    width = Math.max(width, Math.min(cols, nodes.length) * (CARD_W + GAP_X) - GAP_X);
    y += rows * CARD_H + (rows - 1) * ROW_GAP + SECTION_GAP;
  }
  return { cards, labels, width: Math.max(width, CARD_W), height: Math.max(0, y - SECTION_GAP) };
}
