import type { CSSProperties } from "react";

/** Marks drawn over the app: near-black with a white edge, so they show on light and dark pages alike. */
export const INK = "#0a0a0a";

/** A box around a part. */
export const inkBox = (width: 1 | 2, style: "solid" | "dashed" = "solid"): CSSProperties => ({
  outline: `${width}px ${style} ${INK}`,
  outlineOffset: -1,
  boxShadow: `0 0 0 ${width}px #fff`,
});

/** The label on a mark. */
export const INK_TAG = "bg-neutral-950 text-white ring-1 ring-white/70";
