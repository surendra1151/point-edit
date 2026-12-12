// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { buildComponentTree } from "../src/inspect/pageMap";
import { respace, spacingAt, usagesOf } from "../src/overlay/compose/elements";

const at = (selector: string) => document.querySelector(selector)!;

describe("a component with several outer elements", () => {
  it("is one card, not one per element", () => {
    document.body.innerHTML = `
      <div data-pe-id="src/App.tsx:1:1:App">
        <aside data-pe-id="src/Sidebar.tsx:3:5:Sidebar"><nav data-pe-id="src/Sidebar.tsx:4:7:Sidebar"></nav></aside>
        <p data-pe-id="src/Sidebar.tsx:9:5:Sidebar">Note</p>
      </div>`;
    const [app] = buildComponentTree(document.body);
    expect(app.children.map((c) => c.label)).toEqual(["Sidebar"]);
    expect(app.children[0].elements).toHaveLength(1);
  });
});

describe("usagesOf", () => {
  it("says which file uses the component, nearest first, and which copy this is", () => {
    document.body.innerHTML = `
      <div data-pe-id="src/App.tsx:1:1:App">
        <section data-pe-id="src/Grid.tsx:2:3:Grid">
          <article data-pe-id="src/Card.tsx:2:3:Card"><h3 data-pe-id="src/Card.tsx:3:5:Card">A</h3></article>
          <article id="second" data-pe-id="src/Card.tsx:2:3:Card"></article>
        </section>
      </div>`;
    expect(usagesOf(at("#second"))).toEqual([
      { file: "src/Grid.tsx", nth: 1, within: { line: 2, column: 3 } },
      { file: "src/App.tsx", nth: 1, within: { line: 1, column: 1 } },
    ]);
    // An element inside the component isn't its outer element: it's edited where it is.
    expect(usagesOf(at("h3"))).toBeUndefined();
  });
});

describe("spacing for a moved element", () => {
  it("drops margins where the container spaces its children, and otherwise follows the neighbours", () => {
    document.body.innerHTML = `
      <div data-pe-id="a:1:1:A" class="space-y-4"><p id="spaced" data-pe-id="a:2:1:A"></p></div>
      <div data-pe-id="a:3:1:A"><p id="one" class="mt-3" data-pe-id="a:4:1:A"></p><p class="mt-3" data-pe-id="a:5:1:A"></p></div>`;
    expect(spacingAt(at("#spaced"), "after")).toBe("");
    expect(spacingAt(at("#one"), "after")).toBe("mt-3");
    expect(respace("mb-8 font-bold", "mt-3")).toBe("font-bold mt-3");
  });
});
