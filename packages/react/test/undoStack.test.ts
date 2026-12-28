// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awaitWrite, catchUp, forgetWrite, lastWrite, redoLastWrite, rememberWrite, reloadWrites, undoLastWrite, UNDONE_EVENT } from "../src/overlay/undoStack";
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

  it("puts back what was undone, until something new is written", async () => {
    const answers: object[] = [];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(answers.shift() ?? { ok: true }))));
    rememberWrite({ applyId: "a", what: "one", endpoint: "/code" });
    rememberWrite({ applyId: "b", what: "two", endpoint: "/code" });
    await undoLastWrite();
    await undoLastWrite();
    expect(await redoLastWrite()).toMatchObject({ ok: true, entry: { applyId: "a" } });
    // A passing failure keeps it for another try.
    answers.push({ ok: false, error: "disk full", again: true });
    expect(await redoLastWrite()).toMatchObject({ ok: false });
    expect(await redoLastWrite()).toMatchObject({ ok: true, entry: { applyId: "b" } });
    expect(await redoLastWrite()).toBeNull();
    await undoLastWrite();
    rememberWrite({ applyId: "c", what: "three", endpoint: "/code" });
    expect(await redoLastWrite()).toBeNull();
    // Some can't be put back.
    answers.push({ ok: true, final: true });
    await undoLastWrite();
    expect(await redoLastWrite()).toBeNull();
  });

  it("finds out what became of a change when the page went away before the answer", async () => {
    const asked = (state: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, action: "state", state }))));
    (window as unknown as { __POINT_EDIT__: object }).__POINT_EDIT__ = { applyEndpoint: "/apply" };
    const entry = { applyId: "a", what: "one", endpoint: "/code" };
    const again = (state: string) => {
      asked(state);
      reloadWrites();
      return catchUp();
    };
    awaitWrite(entry);
    expect(await again("applied")).toEqual({ applyId: "a", state: "applied" });
    expect(lastWrite()).toEqual(entry);
    // Known now: nothing to ask the next time.
    expect(await again("applied")).toBeNull();
    awaitWrite(entry);
    expect(await again("undone")).toEqual({ applyId: "a", state: "undone" });
    expect(lastWrite()).toBeUndefined();
    asked("applied");
    expect(await redoLastWrite()).toMatchObject({ ok: true, entry });
    // It was never written, or the dev server started anew.
    awaitWrite({ ...entry, applyId: "b" });
    expect(await again("none")).toBeNull();
    expect(lastWrite()).toEqual(entry);
    delete (window as unknown as { __POINT_EDIT__?: object }).__POINT_EDIT__;
  });

  it("still puts back what was undone before a reload", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }))));
    rememberWrite({ applyId: "a", what: "one", endpoint: "/code" });
    await undoLastWrite();
    reloadWrites();
    expect(await redoLastWrite()).toMatchObject({ ok: true, entry: { applyId: "a" } });
    reloadWrites();
    expect(await redoLastWrite()).toBeNull();
    expect(lastWrite()?.applyId).toBe("a");
  });

  it("keeps writes across reloads only while the same dev server owns them", () => {
    const previous = window.__POINT_EDIT__;
    try {
      window.__POINT_EDIT__ = { undoSession: "first" };
      rememberWrite({ applyId: "a", what: "one", endpoint: "/edit" });
      reloadWrites();
      expect(lastWrite()?.applyId).toBe("a");
      expect(sessionStorage.getItem("pe:undo")).toContain('"undone":[]');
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
