// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetWrite, lastWrite, rememberWrite, reloadWrites, undoLastWrite, UNDONE_EVENT } from "../src/overlay/undoStack";
import { nameIssue } from "../src/overlay/compose/Chat";

beforeEach(() => {
  sessionStorage.clear();
  reloadWrites();
});
afterEach(() => vi.unstubAllGlobals());

describe("one undo list for every write", () => {
  it("undoes the newest write first, at the endpoint that made it, and then says there's nothing left", async () => {
    rememberWrite({ applyId: "a", what: "delete the draft PricingCard", endpoint: "/edit" });
    rememberWrite({ applyId: "b", what: "Add a button", endpoint: "/code" });
    rememberWrite({ applyId: "c", what: "apply 1 change to Settings.tsx", endpoint: "/apply" });
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, action: "undo", files: [] })));
    vi.stubGlobal("fetch", fetch);
    const undone: string[] = [];
    window.addEventListener(UNDONE_EVENT, (e) => undone.push((e as CustomEvent).detail.applyId));

    for (const [id, endpoint] of [["c", "/apply"], ["b", "/code"], ["a", "/edit"]]) {
      const r = await undoLastWrite();
      expect(r).toMatchObject({ ok: true, entry: { applyId: id } });
      expect(fetch).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({ body: JSON.stringify({ action: "undo", applyId: id }) }));
    }
    expect(undone).toEqual(["c", "b", "a"]);
    expect(await undoLastWrite()).toBeNull();
  });

  it("keeps writes across reloads only while the same dev server owns them", () => {
    const previous = window.__POINT_EDIT__;
    try {
      window.__POINT_EDIT__ = { undoSession: "first" };
      rememberWrite({ applyId: "a", what: "one", endpoint: "/edit" });
      reloadWrites();
      expect(lastWrite()?.applyId).toBe("a");
      window.__POINT_EDIT__ = { undoSession: "second" };
      reloadWrites();
      expect(lastWrite()).toBeUndefined();
    } finally {
      window.__POINT_EDIT__ = previous;
    }
  });

  it("drops a write undone by its own button, and keeps the list for the tab", () => {
    rememberWrite({ applyId: "a", what: "one", endpoint: "/edit" });
    rememberWrite({ applyId: "b", what: "two", endpoint: "/code" });
    forgetWrite("b");
    reloadWrites();
    expect(lastWrite()).toEqual({ applyId: "a", what: "one", endpoint: "/edit" });
  });

  it("says why an undo failed, and doesn't try it again", async () => {
    rememberWrite({ applyId: "a", what: "one", endpoint: "/edit" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "src/A.tsx was edited after applying." }))));
    expect(await undoLastWrite()).toMatchObject({ ok: false, error: "src/A.tsx was edited after applying." });
    expect(lastWrite()).toBeUndefined();
  });

  it("keeps it on the list when nothing was undone and trying again can work", async () => {
    rememberWrite({ applyId: "a", what: "one", endpoint: "/edit" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, again: true, error: "Nothing was undone: the disk is full." }))));
    expect(await undoLastWrite()).toMatchObject({ ok: false });
    expect(lastWrite()).toMatchObject({ applyId: "a" });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    expect(await undoLastWrite()).toMatchObject({ ok: false, error: "Couldn't reach the dev server." });
    expect(lastWrite()).toMatchObject({ applyId: "a" });
  });
});

describe("component names", () => {
  it("are checked as they're typed", () => {
    expect(nameIssue("")).toBeNull();
    expect(nameIssue("PricingCard", ["Welcome"])).toBeNull();
    expect(nameIssue("pricing card")).toBe("Use letters and numbers only, no spaces, like PricingCard.");
    expect(nameIssue("pricingCard")).toBe("Start with a capital letter: PricingCard.");
    expect(nameIssue("Welcome", ["Welcome"])).toBe("Welcome already exists. Pick another name.");
    expect(nameIssue("P")).toBe("Use 2 to 41 characters.");
  });
});
