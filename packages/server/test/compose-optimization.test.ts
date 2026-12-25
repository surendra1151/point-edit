import { describe, expect, it } from "vitest";
import { relevant } from "../src/code/retrieve";
import { correctDraft } from "../src/compose/correct";

describe("Compose request context", () => {
  it("ranks component names and token segments before truncation and keeps stable defaults", () => {
    const rows = ["Footer", "Avatar", "AccountMenu", "AccountBadge", "StatusBadge"];
    expect(relevant(rows, "Use StatusBadge on an account", s => s, 3))
      .toEqual(["StatusBadge", "AccountBadge", "AccountMenu"]);
    expect(relevant(["--primary", "--danger-text"], "danger", s => s, 1)).toEqual(["--danger-text"]);
    expect(relevant(rows, "unrelated", s => s, 2)).toEqual(rows.slice(0, 2));
  });
});

describe("local draft corrections", () => {
  const correct = (source: string) => correctDraft(source, "Greeting.tsx", "Greeting");
  it("repairs fences, imports, missing export and standalone action type idempotently", () => {
    const source = 'import React, { useState } from "react";\nfunction Greeting() { const [n,set] = useState(0); return <button onClick={()=>set(n+1)}>{n}</button> }';
    const result = correct("```tsx\n" + source + "\n```");
    expect(result.fixes).toHaveLength(4);
    expect(result.code).toContain('import * as React from "react";');
    expect(result.code).toContain('import { useState } from "react";');
    expect(result.code).toContain("export default function Greeting");
    expect(result.code).toContain('<button type="button"');
    expect(correct(result.code)).toEqual({ code: result.code, fixes: [] });
  });
  it("leaves form semantics, spreads, strings, explicit types and unrelated functions alone", () => {
    const source = `function Other() { return <button onClick={go} form="outside"/> }
export default function Greeting() { return <>
<form><button onClick={go}>Submit</button></form>
<button {...props} onClick={go} /><button onClick={go} type="submit"/>
{"<button onClick={go}>"} </> }`;
    expect(correct(source)).toEqual({ code: source, fixes: [] });
  });
  it("doesn't guess through a parse error", () => {
    expect(correct("function Greeting(){ return <").fixes).toEqual([]);
  });
});
