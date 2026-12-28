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
  start: "empty" | "sections" | "copy";
  /** The address of the page to copy. */
  copy?: string;
  place: string;
  menu?: string;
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
