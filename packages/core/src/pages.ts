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
};

export type NewPage = {
  name: string;
  address: string;
  start: "empty" | "sections" | "copy";
  /** The address of the page to copy. */
  copy?: string;
  place: string;
  menu?: string;
};
