import { describe, expect, it } from "vitest";
import type { Draft } from "@point-edit/core";
import { nameFor } from "../src/overlay/compose/reuse";

const named = (element: Draft["element"], jsx: string) => nameFor({ element, code: `export default function X() {\n  return (\n    ${jsx}\n  );\n}\n` });

describe("a name for an element saved as reusable", () => {
  it("is what it says and what it is", () => {
    expect(named("button", '<button type="button">Get a demo</button>')).toBe("GetADemoButton");
    expect(named("button", "<Button>Save changes now please</Button>")).toBe("SaveChangesNowButton");
    expect(named("button", "<button>Big button</button>")).toBe("BigButton");
  });
  it("is left open when the words are only a stand-in", () => {
    expect(named("button", "<button>New button</button>")).toBe("");
    expect(named("input", '<input type="text" />')).toBe("");
    expect(named("badge", "<span>3 left</span>")).toBe("");
  });
});
