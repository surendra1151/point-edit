// @vitest-environment happy-dom
import { Component, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { later } from "../src/overlay/later";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

it("shows a part once it has loaded, in an app that never stops redrawing", async () => {
  const Part = later(async () => {
    await wait(20);
    return { default: ({ name }: { name: string }) => <b>{name}</b> };
  }, <i>Loading</i>);
  // Each redraw asks for the next one, a moment later, as an animation loop does.
  function Busy({ children }: { children: ReactNode }) {
    const [, redraw] = useState(0);
    useEffect(() => {
      const id = setInterval(() => redraw((n) => n + 1), 1);
      return () => clearInterval(id);
    }, []);
    return children;
  }
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  root.render(<Busy><Part name="Ready" /></Busy>);
  await wait(10);
  expect(el.innerHTML).toBe("<i>Loading</i>");
  await wait(120);
  expect(el.innerHTML).toBe("<b>Ready</b>");
  root.unmount();
});

it("hands a failed load to the error boundary", async () => {
  const Part = later<object>(() => Promise.reject(new Error("gone")));
  class Boundary extends Component<{ children: ReactNode }, { error?: string }> {
    state: { error?: string } = {};
    static getDerivedStateFromError = (error: Error) => ({ error: error.message });
    render = () => this.state.error ?? this.props.children;
  }
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el, { onCaughtError: () => {} });
  root.render(<Boundary><Part /></Boundary>);
  await wait(30);
  expect(el.textContent).toBe("gone");
  root.unmount();
});
