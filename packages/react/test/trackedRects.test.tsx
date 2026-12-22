// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { useTrackedRects } from "../src/overlay/useTrackedRects";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Boxes({ elements }: { elements: Element[] }) {
  return useTrackedRects(elements).map((b, i) => <i key={i} data-width={b.w} />);
}

it("clears its boxes when there is nothing left to outline", () => {
  const el = document.body.appendChild(document.createElement("div"));
  const out = document.body.appendChild(document.createElement("div"));
  const root = createRoot(out);
  act(() => root.render(<Boxes elements={[el]} />));
  expect(out.querySelectorAll("i")).toHaveLength(1);
  act(() => root.render(<Boxes elements={[]} />));
  expect(out.querySelectorAll("i")).toHaveLength(0);
  act(() => root.unmount());
});
