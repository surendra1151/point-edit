import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { placeholderIssue, typedInto, valuesIn, type WordsFound } from "@point-edit/core";
import { createApplyService, createWordsService } from "../src/index";
import { codeOf } from "../src/words/tables";

afterEach(() => vi.unstubAllGlobals());

const project = (files: Record<string, string>) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-words-")));
  for (const [file, code] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), code);
  }
  return root;
};
const setUp = (files: Record<string, string>, ai = false) => {
  const root = project(files);
  const words = createWordsService(root, createApplyService(root), ai ? { apiKey: "test", model: "test-model" } : null);
  const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
  /** Asks for the element whose tag starts with `marker`. */
  const find = async (file: string, marker: string, shown: string, more: { around?: string[]; page?: string[]; lang?: string } = {}) => {
    const before = read(file).slice(0, read(file).indexOf(marker));
    const r = await words.handle({ action: "find", file, line: before.split("\n").length, column: before.length - before.lastIndexOf("\n"), shown, ...more });
    if (!r.ok || r.action !== "find") throw new Error(JSON.stringify(r));
    return r;
  };
  return { root, words, read, find };
};
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const CART = `export function Cart() {
  const { t } = useTranslation("cart");
  return (
    <section>
      <h2>{t("title")}</h2>
      <p>{t("items", { count: 3 })}</p>
      <button>{t("actions.save")}</button>
      <i>Written here</i>
      <b>{user.name}</b>
    </section>
  );
}
`;
const EN = { title: "Your cart", items_one: "{{count}} item", items_other: "{{count}} items", actions: { save: "Save", drop: "Remove" } };
const DE = { title: "Warenkorb", items_one: "{{count}} Artikel", items_other: "{{count}} Artikel", actions: { save: "Speichern", drop: "Entfernen" } };
const FILES = {
  "src/Cart.tsx": CART,
  "src/locales/en/cart.json": json(EN),
  "src/locales/de/cart.json": json(DE),
  "src/locales/fr/cart.json": json({ title: "Votre panier", actions: { drop: "Retirer" }, note: "x" }),
};

describe("placeholders", () => {
  it("reads the values a page shows, and puts the placeholders back", () => {
    expect(valuesIn("{{count}} items", "3 items")).toEqual(["3"]);
    expect(valuesIn("{{count}} items", "3 things")).toBeNull();
    expect(valuesIn("{{a}}", "anything")).toBeNull();
    expect(typedInto("Hello {name}, you have {{count}} items", "Hello Ada, you have 3 items", "Ada, 3 items wait")).toEqual({ text: "{name}, {{count}} items wait" });
    expect(typedInto("{{count}} items", "3 items", "no items")).toHaveProperty("error");
    // Which 3 is which can't be known.
    expect(typedInto("{a} of {b} done", "3 of 3 done", "3 of 3 ready")).toHaveProperty("error");
  });
  it("says what a text lost or made up", () => {
    expect(placeholderIssue("{{ count }} items", "{{count}} things")).toBeNull();
    expect(placeholderIssue("{{count}} items", "items")).toContain("{{count}}");
    expect(placeholderIssue("items", "{n} items")).toContain("{n}");
  });
});

describe("languages", () => {
  it("knows a language's code from other short words", () => {
    expect(["en", "pt-BR", "zh_Hant", "zh_CN", "enMessages"].map(codeOf)).toEqual(["en", "pt-BR", "zh-Hant", "zh-CN", "en"]);
    expect(["app", "src", "cart", "index", "new"].map(codeOf)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

describe("finding words", () => {
  it("finds the entry, its language, the others and those without it", async () => {
    const { find } = setUp(FILES);
    const { found } = await find("src/Cart.tsx", "<h2>", "Your cart");
    expect(found).toMatchObject({ key: "title", entry: { file: "src/locales/en/cart.json", path: ["title"], language: "English", value: "Your cart" }, missing: [], alsoIn: [], canTranslate: false });
    expect(found!.others.map((o) => [o.language, o.value])).toEqual([["German", "Warenkorb"], ["French", "Votre panier"]]);
    expect((await find("src/Cart.tsx", "<button>", "Speichern")).found).toMatchObject({ entry: { language: "German" }, missing: ["French"] });
  });
  it("finds the plural form shown", async () => {
    const { find } = setUp(FILES);
    expect((await find("src/Cart.tsx", "<p>", "3 items")).found?.entry.path).toEqual(["items_other"]);
  });
  it("leaves text written in the code, and data, alone", async () => {
    const { find } = setUp(FILES);
    expect(await find("src/Cart.tsx", "<i>", "Written here")).toEqual({ ok: true, action: "find" });
    expect(await find("src/Cart.tsx", "<b>", "Ada")).toEqual({ ok: true, action: "find" });
  });
  it("follows text passed down to a component", async () => {
    const { find } = setUp({
      ...FILES,
      "src/Button.tsx": "export const Button = ({ label }) => <button>{label}</button>;\n",
      "src/Page.tsx": 'export const Page = () => <Button label={t("cart:actions.save")} />;\n',
    });
    const { found } = await find("src/Button.tsx", "<button>", "Save", { around: ["src/Page.tsx"] });
    expect(found).toMatchObject({ key: "actions.save", alsoIn: ["src/Cart.tsx:7"] });
  });
  it("reads one file with every language, with keys that are the English text", async () => {
    const { find } = setUp({
      "src/App.jsx": 'export const App = () => <h1>{t("Good morning")}</h1>;\n',
      "src/i18n.js": `export const resources = {
  en: { translation: { "Good morning": "Good morning", "Bye": "Bye", "Yes": "Yes" } },
  es: { translation: { "Good morning": "Buenos días", "Bye": "Adiós", "Yes": "Sí" } },
};
`,
    });
    const { found } = await find("src/App.jsx", "<h1>", "Buenos días");
    expect(found).toMatchObject({ entry: { path: ["es", "translation", "Good morning"], language: "Spanish" }, others: [{ language: "English", value: "Good morning" }] });
  });
  it("tells languages with the same words apart by the rest of the page, then by its lang", async () => {
    const { find } = setUp({
      "src/A.tsx": 'export const A = () => <h1>{t("menu")}</h1>;\n',
      "src/en.json": json({ menu: "Menu", a: "Close", b: "Open" }),
      "src/nl.json": json({ menu: "Menu", a: "Sluiten", b: "Openen" }),
    });
    expect((await find("src/A.tsx", "<h1>", "Menu", { page: ["Menu", "Sluiten"], lang: "en" })).found?.entry.language).toBe("Dutch");
    expect((await find("src/A.tsx", "<h1>", "Menu", { lang: "en-GB" })).found?.entry.language).toBe("English");
    const unclear = await find("src/A.tsx", "<h1>", "Menu");
    expect(unclear.found).toBeUndefined();
    expect(unclear.why).toContain("same in 2 languages");
  });
  it("doesn't take lists of symbols and names for translations", async () => {
    const { find } = setUp({
      "src/A.tsx": 'import { GLYPHS } from "./glyphs";\nexport const A = ({ id }) => <><b>{GLYPHS[id]}</b><i>{GLYPHS[id]}</i></>;\nconst all = ["water", "lava", "one.x", "two.x"];\n',
      "src/glyphs.ts": 'export const GLYPHS = { water: "~", lava: "~", one: { x: "Ice" }, two: { x: "Ice" } };\n',
    });
    expect(await find("src/A.tsx", "<b>", "~")).toEqual({ ok: true, action: "find" });
    expect(await find("src/A.tsx", "<i>", "Ice")).toEqual({ ok: true, action: "find" });
  });
  it("says so when the code doesn't settle which entry it is", async () => {
    const { find } = setUp({
      "src/A.tsx": 'export const A = () => <h1>{t(key("title"))}</h1>;\n',
      "src/en.json": json({ one: { title: "Hello" }, two: { title: "Hello" }, x: "x" }),
    });
    const r = await find("src/A.tsx", "<h1>", "Hello");
    expect(r.found).toBeUndefined();
    expect(r.why).toContain("more than once");
  });
});

describe("writing words", () => {
  const change = (e: WordsFound["entry"], to: string) => ({ file: e.file, table: e.table, path: e.path, from: e.value, to });

  it("changes only that text, in the languages asked, and undoes it", async () => {
    const { find, words, read } = setUp(FILES);
    const found = (await find("src/Cart.tsx", "<h2>", "Your cart")).found!;
    const r = await words.handle({ action: "write", changes: [change(found.entry, 'My "cart"'), change(found.others[0], "Mein Warenkorb")] });
    if (!r.ok || r.action !== "write") throw new Error(JSON.stringify(r));
    expect(r.files.sort()).toEqual(["src/locales/de/cart.json", "src/locales/en/cart.json"]);
    expect(read("src/locales/en/cart.json")).toBe(json({ ...EN, title: 'My "cart"' }));
    expect(read("src/locales/de/cart.json")).toBe(json({ ...DE, title: "Mein Warenkorb" }));
    expect(await words.handle({ action: "undo", applyId: r.applyId })).toMatchObject({ ok: true });
    expect(read("src/locales/en/cart.json")).toBe(json(EN));
  });
  it("keeps a code file's quotes and layout", async () => {
    const code = "export const en = {\n  a: 'It\\'s on', // keep\n  b: `Two`,\n  c: \"x\",\n} as const;\n";
    const { words, read } = setUp({ "src/en.ts": code });
    const r = await words.handle({ action: "write", changes: [
      { file: "src/en.ts", table: 0, path: ["a"], from: "It's on", to: "It's \"off\"" },
      { file: "src/en.ts", table: 0, path: ["b"], from: "Two", to: "`${two}`" },
    ] });
    // `{two}` reads as a placeholder the app has no value for.
    expect(r).toMatchObject({ ok: false });
    expect(await words.handle({ action: "write", changes: [
      { file: "src/en.ts", table: 0, path: ["a"], from: "It's on", to: "It's \"off\"" },
      { file: "src/en.ts", table: 0, path: ["b"], from: "Two", to: "a `tick`" },
    ] })).toMatchObject({ ok: true });
    expect(read("src/en.ts")).toBe("export const en = {\n  a: 'It\\'s \"off\"', // keep\n  b: `a \\`tick\\``,\n  c: \"x\",\n} as const;\n");
  });
  it("refuses a file that changed, a lost placeholder, an empty text and files outside the project", async () => {
    const { words, read } = setUp(FILES);
    const file = "src/locales/en/cart.json";
    const write = (c: object) => words.handle({ action: "write", changes: [{ file, table: 0, path: ["title"], from: "Your cart", to: "x", ...c }] });
    expect(await write({ from: "Old" })).toMatchObject({ ok: false, error: expect.stringContaining("changed") });
    expect(await write({ path: ["items_other"], from: "{{count}} items", to: "items" })).toMatchObject({ ok: false, error: expect.stringContaining("{{count}}") });
    expect(await write({ to: "  " })).toMatchObject({ ok: false });
    expect(await write({ file: "../secrets.json" })).toMatchObject({ ok: false });
    expect(await write({ file: "package.json" })).toMatchObject({ ok: false });
    expect(read(file)).toBe(json(EN));
  });
});

describe("translating", () => {
  const reply = (texts: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ texts }) }, finish_reason: "stop" }] }), { headers: { "Content-Type": "application/json" } });
  const ask = { action: "translate" as const, key: "items", from: { language: "English", was: "{{count}} items", now: "{{count}} things" }, to: [{ language: "German", was: "{{count}} Artikel" }, { language: "French", was: "{{count}} articles" }] };

  it("asks once more when a placeholder is lost, and keeps what's usable", async () => {
    const { words } = setUp(FILES, true);
    const mock = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(["{{count}} Dinge", "choses"])).mockResolvedValueOnce(reply(["{{count}} Dinge", "encore"]));
    vi.stubGlobal("fetch", mock);
    expect(await words.handle(ask)).toEqual({ ok: true, action: "translate", texts: ["{{count}} Dinge", null], model: "test-model" });
    expect(mock).toHaveBeenCalledTimes(2);
    expect(String(mock.mock.calls[1][1]!.body)).toContain("French: Keep {{count}}");
  });
  it("needs a key", async () => {
    expect(await setUp(FILES).words.handle(ask)).toMatchObject({ ok: false, error: expect.stringContaining("API key") });
  });
});
