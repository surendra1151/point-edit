import type { DataField } from "./edit.js";

/** The app's pages as its routes set them up, and a new one to add to them. */

export type AppPage = {
  /** `/products/:id` */
  address: string;
  /** The component it shows. */
  name: string;
  /** Where that is written, when the code says so. */
  file?: string;
  /** The layouts around it, outermost first. */
  inside: string[];
  /** The parts of the address that change: `id`. */
  params: string[];
  /** A new page can start as a copy of it. */
  copy?: true;
};

/** Routes that sit together, where a new one can go. */
export type PagePlace = {
  id: string;
  /** What every address there starts with. */
  address: string;
  /** The layouts a page there is shown in. */
  inside: string[];
  pages: string[];
};

/** Links to the app's pages that sit together: a menu, a header, a footer. */
export type PageMenu = { id: string; name: string; file: string; links: string[] };

export type AppPages = {
  pages: AppPage[];
  places: PagePlace[];
  menus: PageMenu[];
  /** Addresses go after a `#`. */
  hash?: true;
  /** The app lives under this address; `vite` is the one Vite serves it from. */
  base?: string;
  /** Why a page can't be added. */
  why?: string;
  /** The browser tab's title of a new page. */
  title: PageTitle;
};

export type NewPage = {
  name: string;
  /** The browser tab's. */
  title?: string;
  address: string;
  /** `item`: it shows one of many, the one its address says. */
  start: "empty" | "sections" | "copy" | "item";
  /** The address of the page to copy. */
  copy?: string;
  place: string;
  menu?: string;
  /** For `start: "item"`. */
  item?: PageItem;
};

/** What a page for one item can show, by what it's for. */
export const ITEM_PARTS = ["picture", "title", "text", "detail"] as const;
export type ItemPart = (typeof ITEM_PARTS)[number];
/** Something of the app that gives the item a page is for. */
export type ItemSource = {
  id: string;
  name: string;
  file?: string;
  /** `one`: it gives the item it's asked for. `list`: the item is looked up in the list it gives. */
  gives: "one" | "list";
  /** Where the item or the list is in what it gives; empty when that's it. */
  at: string;
  /** What to call one of them: `product`. */
  noun: string;
  /** What tells one from another, so it can be in the address. `values` are ones there are. */
  keys: { name: string; values?: string[] }[];
  fields: DataField[];
  /** A first guess at what shows where. */
  fits: Partial<Record<ItemPart, string>>;
};
/** A list the app shows of the same items, and what of each could link to its page. */
export type ItemList = { id: string; name: string; file: string; /** The whole item can. */ whole?: true; /** Or one of the texts in it. */ texts: string[]; /** Why nothing can. */ why?: string };
export type PageItem = {
  source: string;
  at: string;
  /** What of the item is in the address. */
  key: string;
  shows: Partial<Record<ItemPart, string>>;
  /** Links each item of a list to its page. Without `text` the whole item is the link. */
  link?: { list: string; text?: string };
};

/** A place in the code with a page's address in it. */
export type PageLink = { file: string; line: number; code: string };

/** What changing or deleting one page comes to. */
export type PageFacts = {
  address: string;
  /** The pages under its address: they move with it. */
  under: string[];
  /** Items of menus that lead to it. They go when it's deleted. */
  menus: PageLink[];
  /** Other links to it. */
  links: PageLink[];
  /** Has its address, without being a link: what's shown there is decided by it. */
  uses: PageLink[];
  /** Maybe leads to it: put together from parts, or just the same text. */
  maybe: PageLink[];
  /** Why the address can't be changed here. */
  fixed?: string;
  /** Why it can't be deleted here. */
  stays?: string;
  /** Goes when it's deleted. */
  file?: string;
  /** Why its file stays when it's deleted. */
  fileStays?: string;
  title: PageTitle;
};

/** The browser tab's title. */
export type PageTitle = {
  /** As written now. */
  text?: string;
  /** One of another page, to go by. */
  like?: string;
  /** Why it can't be set here. */
  why?: string;
};
