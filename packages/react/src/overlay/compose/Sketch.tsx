import type { ReactNode } from "react";
import type { ElementKind } from "@point-edit/core";

const line = (x: number, y: number, width: number, opacity = 0.4, height = 2) => <rect key={`${x}.${y}`} x={x} y={y} width={width} height={height} rx={height / 2} opacity={opacity} />;
const cell = (x: number, y: number, width: number, height: number, opacity = 0.3) => <rect key={`${x}.${y}`} x={x} y={y} width={width} height={height} rx="2" opacity={opacity} />;
const frame = <rect key="frame" x="6.5" y="3.5" width="43" height="21" rx="3" fill="none" stroke="currentColor" opacity="0.45" />;

const SKETCHES: Record<ElementKind, ReactNode> = {
  heading: [line(10, 8, 30, 0.95, 5), line(10, 18, 20, 0.3)],
  text: [line(10, 7, 36), line(10, 13, 36), line(10, 19, 22)],
  button: [<rect key="b" x="11" y="7" width="34" height="14" rx="5" opacity="0.95" />, <rect key="t" x="20" y="13" width="16" height="2" rx="1" fill="#0a0a0a" />],
  link: [line(15, 10, 26, 0.9, 3), line(15, 17, 26, 0.5, 1)],
  input: [<rect key="f" x="8.5" y="7.5" width="39" height="13" rx="4" fill="none" stroke="currentColor" opacity="0.7" />, line(13, 13, 14, 0.4), <rect key="c" x="29" y="11" width="1" height="6" opacity="0.95" />],
  select: [<rect key="f" x="8.5" y="7.5" width="39" height="13" rx="4" fill="none" stroke="currentColor" opacity="0.7" />, line(13, 13, 16, 0.4), <path key="c" d="M38 12.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.95" />],
  image: [frame, <circle key="s" cx="17" cy="10" r="2.5" opacity="0.8" />, <path key="m" d="M9 22l11-8 7 5 7-7 13 10z" opacity="0.55" />],
  badge: [<rect key="b" x="16" y="9" width="24" height="10" rx="5" opacity="0.3" />, line(22, 13, 12, 0.95)],
  list: [7, 13, 19].flatMap((y) => [<circle key={y} cx="13" cy={y + 1} r="1.5" opacity="0.9" />, line(18, y, 26)]),
  divider: line(8, 13.5, 40, 0.8, 1),
  box: <rect x="8.5" y="4.5" width="39" height="19" rx="4" fill="none" stroke="currentColor" strokeDasharray="3 2.5" opacity="0.7" />,
  row: [cell(8, 7, 12, 14, 0.85), cell(22, 7, 12, 14), cell(36, 7, 12, 14)],
  column: [cell(14, 4, 28, 5.5, 0.85), cell(14, 11.5, 28, 5.5), cell(14, 19, 28, 5.5)],
  grid: [cell(12, 4, 15, 9, 0.85), cell(29, 4, 15, 9), cell(12, 15, 15, 9), cell(29, 15, 15, 9)],
  card: [frame, line(12, 8, 18, 0.95, 3), line(12, 14, 30, 0.35), line(12, 18.5, 22, 0.35)],
  accordion: [5, 12, 19].flatMap((y, i) => [line(10, y, 22, i ? 0.5 : 0.95, 3), <path key={`c${y}`} d={i ? `M42 ${y}l2.5 2.5 2.5-2.5` : `M42 ${y + 2.5}l2.5-2.5 2.5 2.5`} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" opacity="0.8" />]),
  tabs: [line(9, 7, 10, 0.95, 3), line(23, 7, 10, 0.4, 3), line(37, 7, 10, 0.4, 3), line(8, 12.5, 40, 0.3, 1), line(8, 12, 12, 0.95), line(9, 18, 30, 0.35)],
  modal: [cell(5, 3, 46, 22, 0.15), <rect key="b" x="14.5" y="6.5" width="27" height="15" rx="3" fill="#171717" stroke="currentColor" />, line(18, 10, 12, 0.95, 2.5), line(18, 15, 18, 0.35)],
  tooltip: [<path key="p" d="M17 5h22a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3h-8.5L28 18l-2.5-3H17a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z" opacity="0.95" />, <rect key="t" x="19" y="9" width="18" height="2" rx="1" fill="#0a0a0a" />, line(18, 22, 20, 0.35, 3)],
  section: [frame, line(18, 8, 20, 0.95, 3), line(14, 14, 28, 0.35), cell(23, 18, 10, 4, 0.7)],
};

/** What an element looks like, in miniature. */
export const Sketch = ({ kind }: { kind: ElementKind }) => (
  <svg viewBox="0 0 56 28" fill="currentColor" aria-hidden="true" className="h-6 w-full">
    {SKETCHES[kind]}
  </svg>
);
