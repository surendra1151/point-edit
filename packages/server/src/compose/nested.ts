import type * as t from "@babel/types";
import { cantGo } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";

/** Its HTML tag; empty for a component, which may draw anything. */
const tagOf = (el: t.JSXElement) => {
  const { name } = el.openingElement;
  return name.type === "JSXIdentifier" && /^[a-z]/.test(name.name) ? name.name : "";
};

/** Everything in the code that HTML doesn't allow where it is. What components draw isn't known here. */
function misplaced(code: string, file: string): string[] {
  const out: string[] = [];
  walk(parseCode(code, file), (node, ancestors) => {
    if (node.type !== "JSXElement") return;
    const top = tagOf(node);
    if (!top) return;
    const around: string[] = [];
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const up = ancestors[i];
      if (up.type === "JSXAttribute") break;
      if (up.type !== "JSXElement") continue;
      const tag = tagOf(up);
      if (!tag) break;
      around.push(tag);
    }
    const why = cantGo(around, top);
    if (why) out.push(`${why}, so <${top}> can't go there.`);
  });
  return out;
}

/** What a change puts where HTML doesn't allow it. What was already wrong is left alone. */
export function newlyMisplaced(before: string, after: string, file: string): string | undefined {
  const had = misplaced(before, file);
  return misplaced(after, file).find((p) => {
    const i = had.indexOf(p);
    if (i >= 0) had.splice(i, 1);
    return i < 0;
  });
}
