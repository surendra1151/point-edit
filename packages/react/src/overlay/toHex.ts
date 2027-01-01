/** `#rrggbb`, whatever way the color is written; null for one that can't be seen. */
export function toHex(color: string): string | null {
  // What these come to depends on where they are.
  if (/var\(|^(?:currentcolor|inherit)$/i.test(color)) return null;
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  // One it can't read leaves this.
  ctx.fillStyle = "#010203";
  ctx.fillStyle = color;
  if (ctx.fillStyle === "#010203") return null;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return a ? `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}` : null;
}
