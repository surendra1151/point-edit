// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { AppPages } from "@point-edit/core";
import { addressNow, arrived, filled, isAt, made, madeBy, making, movedTo, notMade, pathFor, seenValues, settled, shows } from "../src/overlay/compose/pageMoves";

beforeEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  history.replaceState(null, "", "/");
});

describe("addresses of pages", () => {
  it("are found under a sub-address, after a #, and where Vite serves the app from", () => {
    history.replaceState(null, "", "/app/about/");
    expect(addressNow({ base: "/app" })).toBe("/about");
    expect(pathFor("/about", { base: "/app" })).toBe("/app/about");
    // `/application` isn't in `/app`.
    history.replaceState(null, "", "/application");
    expect(addressNow({ base: "/app" })).toBe("/application");
    document.head.innerHTML = '<script type="text/plain" src="/shop/@vite/client"></script>';
    expect(pathFor("/about", { base: "vite" })).toBe("/shop/about");
    history.replaceState(null, "", "/x?y=1#/about?tab=2");
    expect(addressNow({ hash: true })).toBe("/about");
    expect(pathFor("/team", { hash: true })).toBe("/x#/team");
    expect([isAt("/x#/about?tab=2"), isAt("/x#/team")]).toEqual([true, false]);
  });
  it("with a part that changes fit any value, filled in safely", () => {
    expect([shows("/items/:id", "/items/7"), shows("/items/:id", "/items"), shows("/items/:id", "/items/7/more")]).toEqual([true, false, false]);
    expect(filled("/a/:id/$tab", { id: "x y/z", tab: "1" })).toBe("/a/x%20y%2Fz/1");
    document.body.innerHTML = '<a href="/app/items/7">a</a><a href="/app/items/8?x=1">b</a><a href="/items/9">c</a><a href="https://x.y/items/1">d</a>';
    expect(seenValues("/items/:id", { base: "/app" })).toEqual([["7", "8"]]);
  });
});

describe("the page open now, once an address changes", () => {
  const page = (address: string) => ({ address, name: address, inside: [], params: address.match(/:\w+/g) ?? [] });
  const app = { pages: ["/", "/shop", "/shop/new", "/shop/:id", "/shop/:id/edit"].map(page), places: [], menus: [], title: {} } as unknown as AppPages;
  it("keeps its values, moves with the page above it, and stays when it's another", () => {
    const at = (path: string) => history.replaceState(null, "", path);
    at("/shop/7/edit");
    expect(movedTo(app, "/shop", "/our/store", ["/shop/new", "/shop/:id", "/shop/:id/edit"])).toBe("/our/store/7/edit");
    expect(movedTo(app, "/shop/:id", "/things/:id", ["/shop/:id/edit"])).toBe("/things/7/edit");
    expect(movedTo(app, "/shop/:id", "/things/:id", [])).toBeUndefined();
    // That's a page of its own, not an item called "new".
    at("/shop/new");
    expect(movedTo(app, "/shop/:id", "/things/:id", ["/shop/:id/edit"])).toBeUndefined();
  });
});

describe("where it's going", () => {
  it("is kept until that's told, and not lost when it has set off again", () => {
    const going = (address: string) => sessionStorage.setItem("pe:going", JSON.stringify({ address, label: "" }));
    going("/a");
    settled({ address: "/b", label: "" });
    expect(arrived()?.address).toBe("/a");
    settled({ address: "/a", label: "" });
    expect(arrived()).toBeNull();
  });
});

describe("a page made here", () => {
  const page = { path: "/about", from: "/", address: "/about", name: "About", what: ["Add the page About (", ")"] as [string, string], undone: "Took back the page About" };
  const write = { applyId: "a", what: "Add the page About (src/pages/About.tsx)" };
  it("is known by its write, once, also after the app loaded itself anew", () => {
    making(page);
    expect(madeBy("a")).toBeUndefined();
    expect(made({ applyId: "b", what: "Delete a button" })).toBeUndefined();
    expect(made(write)).toMatchObject(page);
    expect(made(write)).toBeUndefined();
    expect(madeBy("a")).toMatchObject({ from: "/" });
  });
  it("isn't mixed up with an older change of the same kind", () => {
    making({ ...page, what: ["Delete the page ", " (/about)"] });
    expect(made({ applyId: "b", what: "Delete the page Team (/team)" })).toBeUndefined();
    expect(made({ applyId: "c", what: "Delete the page About (/about)" })?.applyId).toBe("c");
  });
  it("is forgotten when it wasn't written", () => {
    making(page);
    notMade();
    expect(made(write)).toBeUndefined();
  });
});
