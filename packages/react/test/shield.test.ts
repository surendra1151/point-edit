// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shieldEvents } from "../src/inspect/shield";

/** What a menu's click-outside handler does: stops the click on its way in. */
const swallow = (e: Event) => {
  e.stopImmediatePropagation();
  e.preventDefault();
};

describe("shieldEvents", () => {
  let host: HTMLElement;
  let button: HTMLButtonElement;
  let unshield: () => void;
  beforeEach(() => {
    host = document.body.appendChild(document.createElement("div"));
    const shadow = host.attachShadow({ mode: "open" });
    button = shadow.appendChild(document.createElement("button"));
    unshield = shieldEvents(host, shadow);
    document.addEventListener("click", swallow, true);
  });
  afterEach(() => {
    unshield();
    document.removeEventListener("click", swallow, true);
    host.remove();
  });
  const click = (el: Element) => {
    const e = new MouseEvent("click", { bubbles: true, composed: true, cancelable: true });
    el.dispatchEvent(e);
    return e;
  };

  it("lets the overlay's clicks past a handler that stops them", () => {
    const onClick = vi.fn();
    button.addEventListener("click", onClick);
    expect(click(button).defaultPrevented).toBe(false);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("leaves the overlay able to stop and prevent its own events", () => {
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    const after = vi.fn();
    window.addEventListener("click", after);
    expect(click(button).defaultPrevented).toBe(true);
    expect(after).not.toHaveBeenCalled();
    window.removeEventListener("click", after);
  });

  it("leaves the app's own clicks alone", () => {
    const own = document.body.appendChild(document.createElement("button"));
    const onClick = vi.fn();
    own.addEventListener("click", onClick);
    expect(click(own).defaultPrevented).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
    own.remove();
  });
});
