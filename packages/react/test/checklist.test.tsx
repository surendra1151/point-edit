import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Checklist } from "../src/overlay/CodeChangeCard";

it("tells which parts of the request nothing tested", () => {
  const plan = { id: "plan" as const, label: "Your request, tried in the browser", status: "pass" as const, problems: [] };
  expect(renderToStaticMarkup(<Checklist checks={[plan]} />)).not.toContain("Not tested");
  const shown = renderToStaticMarkup(<Checklist checks={[{ ...plan, untested: ["undo", "limits"] }]} reviewed="approve" />);
  expect(shown).toContain("Not tested: undo; limits.");
  expect(shown).toContain("Try this yourself");
});

it("shows where one of the project's own components would do", () => {
  const shown = renderToStaticMarkup(<Checklist checks={[{ id: "reuse", label: "Fits your project", status: "skipped", problems: [], advice: ["Line 3 adds a plain button."] }]} />);
  expect(shown).toContain("<li>Line 3 adds a plain button.</li>");
});
