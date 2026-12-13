import { describe, expect, it } from "vitest";
import { atPosition, cleanPosition, inFlow } from "@point-edit/core";
import { moveJsx } from "../src/index";

const CODE = `import Badge from "./Badge";

export default function Card({ open }: { open: boolean }) {
  return (
    <section className="p-4">
      <h2 className="mt-2 text-xl">Title</h2>
      <p>Body</p>
      <Badge />
      {open && <em>Open</em>}
      <div className={open ? "a" : "b"}>
        <i>x</i>
      </div>
    </section>
  );
}
`;
const at = (text: string, code = CODE) => {
  const before = code.slice(0, code.indexOf(text)).split("\n");
  return { code, file: "src/Card.tsx", at: { line: before.length, column: before[before.length - 1].length + 1 } };
};
const free = { classes: "absolute top-6 left-8", relative: true };
const move = (text: string, into = "<section", code = CODE) =>
  moveJsx(at(text, code), at(into, code), "inside-end", false, undefined, free);
const code = (r: ReturnType<typeof moveJsx>) => {
  if ("error" in r) throw new Error(r.error);
  return r.to;
};

describe("free positions in code", () => {
  it("put the classes on the element, drop its margins, and make the container the reference", () => {
    const out = code(move("<h2"));
    expect(out).toContain('<section className="relative p-4">');
    expect(out).toContain('      <h2 className="text-xl absolute top-6 left-8">Title</h2>\n    </section>');
    expect(code(move("<p>"))).toContain('<p className="absolute top-6 left-8">Body</p>');
  });

  it("wrap a component or a condition, which can't take the classes themselves", () => {
    expect(code(move("<Badge />"))).toContain(
      '      <div className="absolute top-6 left-8">\n        <Badge />\n      </div>\n    </section>',
    );
    expect(code(move("<em>"))).toContain(
      '      <div className="absolute top-6 left-8">\n        {open && <em>Open</em>}\n      </div>',
    );
  });

  it("move again without piling up classes, and lose them back in the flow", () => {
    const once = code(move("<h2"));
    const again = code(
      moveJsx(at("<h2", once), at("<section", once), "inside-end", false, undefined, { classes: "absolute right-4 bottom-2" }),
    );
    expect(again).toContain('<h2 className="text-xl absolute right-4 bottom-2">');
    expect(again.match(/relative/g)).toHaveLength(1);
    const back = code(moveJsx(at("<h2", once), at("<p>", once), "before", false));
    expect(back).toContain('<h2 className="text-xl">Title</h2>\n      <p>');
  });

  it("refuse a container whose classes are computed", () => {
    expect(move("<h2", "<div className={")).toMatchObject({ error: expect.stringContaining("computed in code") });
  });
});

describe("position classes", () => {
  it("only let the overlay's own classes through", () => {
    expect(cleanPosition('absolute top-6 left-[400px] w-80 max-w-full hidden "onload" top-[9vh] fixed')).toBe(
      "absolute top-6 left-[400px] w-80 max-w-full",
    );
    expect(cleanPosition(undefined)).toBe("");
  });
  it("replace the width only when given one, and keep classes that only look similar", () => {
    expect(atPosition("w-full mt-2 p-2 leading-top", "absolute top-1 w-60")).toBe("p-2 leading-top absolute top-1 w-60");
    expect(atPosition("w-full", "absolute top-1")).toBe("w-full absolute top-1");
    expect(inFlow("relative p-2")).toBe("relative p-2");
  });
});
