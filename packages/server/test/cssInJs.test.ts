import { describe, expect, it } from "vitest";
import type { SourceOp } from "@point-edit/core";
import { editSource, lookUp } from "../src/sourceEdit";

/** Shaped like Twenty's PageCardHeader (Linaria). */
const CODE = `import { styled } from '@linaria/react';
import { Far } from './Far';
const StyledTitle = styled.div<{ titleColor?: string }>\`
  align-items: center;
  color: \${({ titleColor }) =>
    titleColor ?? theme.font.color.primary};
  /* font-size: 1px; */
  font-size: \${theme.font.size.md};
  padding-left: 4px;
  &:hover { font-size: 2px; gap: 1px }
\`;
const StyledBig = styled(StyledTitle)\`\`;
const StyledTwice = styled('p')\`margin: 0\`;
export const StyledOut = styled.p\`margin: 0;\`;
const StyledObject = styled.p({ margin: 0 });
export const Header = ({ title }) => (
  <main>
    <StyledTitle titleColor="red">{title}</StyledTitle>
    <StyledBig>Big</StyledBig>
    <StyledTwice>1</StyledTwice>
    <StyledTwice>2</StyledTwice>
    <StyledOut>3</StyledOut>
    <StyledObject>4</StyledObject>
    <Far>5</Far>
    <p>6</p>
  </main>
);
`;
const where = (marker: string) => {
  const before = CODE.slice(0, CODE.indexOf(marker));
  return { file: "src/H.tsx", line: before.split("\n").length, column: before.length - before.lastIndexOf("\n") };
};
const run = (marker: string, ...set: [string, string][]) => {
  const ops: SourceOp[] = set.map(([property, value]) => ({ op: "setStyle", property, value }));
  const { code, outcomes } = editSource(CODE, "src/H.tsx", [{ id: "c", ...where(marker), ops }]);
  return { code, outcome: outcomes[0] };
};

describe("style changes in a styled component", () => {
  it("changes the one declaration, and says what else that affects", () => {
    const { code, outcome } = run("<StyledTitle", ["font-size", "18px"]);
    expect(code).toBe(CODE.replace("font-size: ${theme.font.size.md};", "font-size: 18px;"));
    expect(outcome).toMatchObject({ ok: true, note: expect.stringContaining("StyledBig builds on StyledTitle") });
    expect(outcome).toMatchObject({ note: expect.stringContaining("${theme.font.size.md}") });
  });

  it("adds what isn't there, after the component's own declarations", () => {
    expect(run("<StyledTitle", ["gap", "8px"]).code).toBe(CODE.replace("padding-left: 4px;", "padding-left: 4px;\n  gap: 8px;"));
    expect(run("<StyledBig", ["font-size", "18px"]).code).toBe(CODE.replace("styled(StyledTitle)``", "styled(StyledTitle)`\n  font-size: 18px;\n`"));
  });

  it("puts a shorthand after the longhand it has to win over", () => {
    expect(run("<StyledTitle", ["padding", "9px"]).code).toBe(CODE.replace("padding-left: 4px;", "padding-left: 4px;\n  padding: 9px;"));
  });

  it.each([
    ["<StyledTitle", "color", "depends on a prop"],
    ["<StyledTwice", "gap", "used in 2 places"],
    ["<StyledOut", "gap", "is exported"],
    ["<StyledObject", "gap", "isn't written as styled CSS"],
    ["<Far", "gap", "defined in another file or a library"],
    ["<p>6", "gap", "aren't written in this file"],
  ])("refuses %s %s: it %s", (marker, property, why) => {
    const { code, outcome } = run(marker, [property, "1px"]);
    expect(outcome).toMatchObject({ ok: false, reason: expect.stringContaining(why) });
    expect(code).toBe(CODE);
  });

  it("says before any change whether styles can be written", () => {
    const looks = lookUp(CODE, "src/H.tsx", [{ id: "a", ...where("<StyledTitle"), styles: true }, { id: "b", ...where("<p>6"), styles: true }]);
    expect(looks[0].noStyles).toBeUndefined();
    expect(looks[1].noStyles).toContain("aren't written in this file");
  });
});
