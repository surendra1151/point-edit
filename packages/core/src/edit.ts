import type { ComposeEnd, Draft, PlacePosition } from "./compose.js";
import type { AppPages, ItemList, ItemSource, PageFacts } from "./pages.js";
import type { CodeCheck } from "./source.js";

/** Dev only: the code panel's editor reads, checks, saves and undoes whole files here. */
export const DEV_EDIT_ENDPOINT = "/__point-edit/edit";

export type LineRange = { start: number; end: number };

/** How grouped parts follow each other, measured on the page so the group looks like they did. "plain" adds no layout. */
export type GroupLayout = {
  /** "grid": two columns of the same width. */
  flow: "row" | "column" | "grid" | "plain";
  /** In pixels. */
  gap?: number;
  align?: "start" | "center" | "end" | "baseline";
  wrap?: boolean;
  /** Last one first, as in a reversed row. */
  reverse?: boolean;
  /** Not enough room side by side on a small screen: there they go under each other. The width it's seen at now. */
  stack?: number;
};

export type SettingValue = string | number | boolean;

/** The widths, in pixels, that the app's Tailwind has names for. */
export type AppScreens = {
  names: Record<string, number>;
  /** Why nothing can be set for one size. */
  why?: string;
  /** The theme's own steps by name, with their size in pixels where that's one number. Left out when they can't be read. */
  spacing?: Step[];
  text?: Step[];
  radius?: Step[];
  /** Font weights, with their number. */
  weights?: Step[];
  shadows?: Look[];
  /** In the theme's order, the app's own first. */
  colors?: (Look | [name: string, css: string, own: true])[];
  /** Tailwind 3, where a text size also sets the line height over a `leading-*` for more screens. */
  old?: boolean;
};
export type Step = [name: string, px: number | null];
/** Something of the theme's that isn't a number, with its CSS. */
export type Look = [name: string, css: string];

/** Narrower than this, two things that don't fit side by side stay so only when that's how they were put. */
export const NARROW = 600;
/** The app's own name for the size from which there's room for two: the one nearest to a tablet. */
export const roomFrom = (screens: AppScreens | undefined, width: number) =>
  screens && !screens.why
    ? Object.entries(screens.names)
        .filter(([, px]) => px >= NARROW && px <= Math.min(width, 1100))
        .sort((a, b) => Math.abs(a[1] - 768) - Math.abs(b[1] - 768))[0]?.[0]
    : undefined;

/** Something a component (or an HTML element) can be told where it's used. */
export type Setting = {
  name: string;
  /** "code" can only be read here: a function, an object, something worked out. */
  kind: "text" | "number" | "boolean" | "choice" | "code";
  /** For "choice", all there are; for "text", ones to suggest. */
  choices?: SettingValue[];
  required?: boolean;
  /** What it is when nothing is set. */
  default?: SettingValue;
  /** As set here. */
  value?: SettingValue;
  /** Set here by code, such as `user.name`. */
  code?: string;
  note?: string;
};

/** One item of a list on the page: the element that shows it, and React's key for it. */
export type ListItem = { at: ComposeEnd; index: number; key?: string };

/** What a part does, one step of it. Names are of state, or of functions in reach. */
export type Action =
  /** A page of the app, a place on the page or another site. */
  | { kind: "go"; to: string; newTab?: boolean }
  /** `at` is the part. It starts hidden unless this closes it. `dialog` puts it in a dialog of its own. */
  | { kind: "show"; how: "open" | "close" | "toggle"; at: ComposeEnd; dialog?: boolean }
  | { kind: "set"; state: string; value: SettingValue }
  | { kind: "flip"; state: string }
  | { kind: "add"; state: string; by: number }
  /** Keeps what's typed or picked in a field. */
  | { kind: "typed"; state: string }
  /** `run` is the id of one of the part's `runs`. `give` is what it's called with: a value, or the name of one in reach. */
  | { kind: "run"; run: string; give?: { value: SettingValue } | { name: string } };

/** When a part shows. */
export type ShownWhen = { name: string; is: "on" | "off" | "equal" | "not" | "filled" | "empty"; value?: SettingValue };

/** A value code in the component can read. */
export type InReach = {
  /** As code reads it, such as `open` or `plan.featured`. */
  name: string;
  kind: "boolean" | "number" | "text" | "choice" | "list" | "other";
  choices?: SettingValue[];
  /** The component's own state: what it starts as, and how often it's used. */
  state?: { start?: SettingValue; code?: string; uses: number };
  /** It belongs to the list item the part is in. */
  item?: true;
};

export type ReachablePart = {
  name: string;
  depth: number;
  at: { file: string; line: number; column: number };
  /** In another component than the part's own: the one that uses it. */
  outside?: true;
  /** It has the part in it, so it can only be closed. */
  holds?: true;
  /** It opens and closes in a way of its own. */
  opens?: true;
  /** The code of the condition it shows on. */
  when?: string;
  /** It can be shown for a moment without that. `hides` are what a list shows beside it. */
  preview?: { hides: { file: string; line: number; column: number }[] };
};

/** Something in a part that data can fill: a text, a picture's address, where a link goes. */
export type DataSlot = { id: string; /** What it is: `title`, `src`. */ name: string; sample: string; /** Data has to fill it: it shows data now. */ needed?: true };
/** One value that a source gives: `name`, or `author.name`. */
export type DataField = { path: string; kind: InReach["kind"] };
/** Something of the app that gives data. */
export type DataSource = {
  id: string;
  name: string;
  /** `here` is a value the component has already. */
  kind: "here" | "hook" | "request" | "value";
  file?: string;
  /** What has to be given to get it. */
  needs?: { name: string; kind: InReach["kind"]; choices?: SettingValue[] };
  /** The lists in it, by path, with what each item has. `fits` is a first guess at what fills which slot. */
  lists: { path: string; fields: DataField[]; fits: Record<string, string> }[];
  /** Single values in it. */
  values: DataField[];
  fits: Record<string, string>;
  /** Whether it says that it's loading, that it failed, or that it can be empty. */
  views: DataView[];
  /** Why it can't be used here. */
  why?: string;
};
export type DataView = "loading" | "error" | "empty";
export type PartData = {
  component: string;
  /** What would be repeated: `li`, and how many there are now. None when the part can't be. */
  item?: { name: string; count: number; /** It shows a list in code already. */ live?: true; slots: DataSlot[] };
  /** What data could fill in the part without repeating it. */
  slots: DataSlot[];
  sources: DataSource[];
  /** Values that could be given to a source. */
  values: InReach[];
  why?: string;
};
export type Given = { value: SettingValue } | { name: string };
export type DataChange = {
  source: string;
  give?: Given;
  /** The list to show an item of the part for. Left out: the part shows one thing. */
  list?: string;
  /** What fills each slot, by path. Others keep what they show. */
  fields: Record<string, string>;
  first?: number;
  sort?: { by: string; down?: boolean };
  views: DataView[];
};

export type FieldRules = { required?: boolean; email?: boolean; minLength?: number; maxLength?: number; min?: number; max?: number; /** Said when it isn't filled in right, in place of the browser's own words. */ message?: string };
export type FormField = {
  /** Its place among the form's fields. */
  index: number;
  label: string;
  name: string;
  /** `text`, `number`, `checkbox`, `select`… */
  type: string;
  rules: FieldRules;
  /** Why it can't be changed here. */
  why?: string;
};
export type FormRun = {
  id: string;
  name: string;
  file?: string;
  /** The values it's sent, by name. None when its type doesn't say. */
  asks?: { name: string; kind: InReach["kind"]; optional?: boolean }[];
  why?: string;
};
export type PartForm = {
  /** A box of fields that would become a form. */
  made: boolean;
  fields: FormField[];
  runs: FormRun[];
  pages: string[];
  /** What it does when it's sent already. */
  sends?: string;
  why?: string;
};
export type FormChange = {
  fields: { index: number; name: string; rules: FieldRules }[];
  submit?: { run: string; done: string; failed: string; after?: { clear: true } | { go: string } };
};

export type PartActions = {
  /** The component whose code this is in, where the state is kept. */
  component: string;
  /** When it can do something, such as `onClick`. */
  events: string[];
  /** What it does now. A step without `index` can't be taken away here. */
  does: { event: string; index?: number; text: string; code: string }[];
  values: InReach[];
  /** `needs` is what it has to be given. `why` says it can't be used here. */
  runs: { id: string; name: string; from?: string; needs?: string; why?: string }[];
  pages: string[];
  /** It shows on a condition; `code` when that isn't one of the simple ones. */
  shown?: { when?: ShownWhen; code: string };
  /** The parts it can open or close, also those the page isn't showing. */
  parts: ReachablePart[];
  /** Why nothing can be added. */
  why?: string;
};

/** A change made right on the preview, written at once (and undoable). */
export type PartEdit =
  /**
   * With `component`, a component's use goes and so does the file it's in, when
   * nothing else needs that file. `look` changes nothing
   * and answers whether the delete could be made.
   * A draft with no line and column goes as a whole.
   */
  | { do: "delete"; component?: { file: string; name: string }; look?: boolean }
  | { do: "duplicate" }
  /** `from` is the text as it shows, so the right piece of it is changed. */
  | { do: "text"; from: string; to: string }
  /** Classes for its size, spacing, text or arrangement, or for whether it shows, on all screens or some; and the ones they replace. */
  | { do: "size"; add: string[]; remove: string[] }
  /** Puts the parts in a container of their own. */
  | { do: "group"; layout: GroupLayout }
  /** Takes the container away and leaves what's in it. */
  | { do: "ungroup" }
  /** The layer's name; empty takes it away. */
  | { do: "name"; name: string }
  /** Several parts at once, in their order. One goes through compose's `move`. */
  | { do: "move"; to: ComposeEnd; position: PlacePosition; spacing?: string; aside?: GroupLayout }
  /** One setting where the component is used; null takes it away, so its default counts. */
  | { do: "setting"; name: string; value: SettingValue | null }
  /** All the options of a dropdown, as they should be. `from` is where one was; without it, it's new. `now` is what they say on screen. */
  | { do: "options"; now: string[]; options: { from?: number; text: string }[] }
  /** One value of the `item` in the list's data. */
  | { do: "field"; name: string; value: SettingValue | null }
  /** The `item` some places earlier (less than 0) or later in its list. */
  | { do: "step"; by: number }
  /** Makes a list of the part: its texts become data, `count` times. Several alike become its items. */
  | { do: "repeat"; count?: number }
  /** Adds a step to what it does on an event, or takes one away. */
  | { do: "act"; event: string; action: Action }
  | { do: "unact"; event: string; index: number }
  /** Shows it only when; null shows it always. */
  | { do: "when"; when: ShownWhen | null }
  /** Shows a value in reach as its text, or gives it to a setting. */
  | { do: "bind"; name: string; to: { text: true } | { setting: string } }
  /** Adds state to the component the part is in, changes what it starts as, or (null) takes it away. */
  | { do: "state"; name: string; add?: boolean; value: SettingValue | null };

export type EditRequest =
  /**
   * `tag` is what the page shows at `target`, to notice a file that moved on.
   * `owner` is the component it's in: text passed to it is changed there.
   * `also` are more parts to delete, duplicate, group or move in the same change.
   * `item` is the list item it is (or, for text, is in): the change goes to the list's data.
   */
  | { action: "part"; target: ComposeEnd; also?: ComposeEnd[]; tag?: string; owner?: ComposeEnd; item?: ListItem; edit: PartEdit }
  /** What can be set on the part. */
  | { action: "settings"; target: ComposeEnd; item?: ListItem }
  /** The widths that classes such as `md:w-40` go by. */
  | { action: "screens" }
  /** Runs a file's code again in the page as it is, for a view that's only looked at. Nothing is written. */
  | { action: "redraw"; file: string }
  /** The app's pages, and where a new one can go. */
  | { action: "pages" }
  /** What changing or deleting one of them comes to. */
  | { action: "page-facts"; address: string }
  /** What a page for one item could show. */
  | { action: "items" }
  /** The lists that show the same items. */
  | { action: "item-lists"; source: string; at: string }
  /** What of the app could fill the part, and how. */
  | { action: "data"; target: ComposeEnd }
  /** The fields of a form, or of a box that could be one, and what it could be sent to. */
  | { action: "form"; target: ComposeEnd }
  /** What the part does, and what it could. */
  | { action: "actions"; target: ComposeEnd; /** The use of the component it's in, for the parts around that. */ owner?: ComposeEnd }
  /** The whole file, and where the element at line/column and its component are in it. */
  | { action: "open"; file: string; line?: number; column?: number }
  /** `revision` is the one the edit started from; `force` saves with failed checks (never with a syntax error). */
  | { action: "save"; file: string; revision: string; code: string; force?: boolean }
  | { action: "undo" | "redo"; applyId: string };

export type EditOpened = {
  ok: true;
  action: "open";
  file: string;
  /** Always with \n line endings; saving keeps the file's own. */
  code: string;
  /** Names this exact content. */
  revision: string;
  /** The top-level declaration that holds the element, and the element's own lines. */
  component?: LineRange;
  element?: LineRange;
  /** Set when the file is a draft's. */
  draft?: { id: string; name: string; file: string };
};

export type PartSettings = {
  /** The component's name, or the HTML tag. */
  of: string;
  settings: Setting[];
  /** What a dropdown lets people pick, or why that can't be changed here. */
  options?: string[] | { why: string };
  /** How many places in the code use the component. */
  places: number;
  /** It's one item of a list, and these are that item's own values. */
  item?: { list: string; index: number; count: number; fields: Setting[] };
  /** It's in a list whose items can't be changed from here, and why. */
  why?: string;
};

/** The page still showed the code from before a write, so its line numbers were off. Nothing was written: it can be asked again once the page is redrawn. */
export const MOVED_ON = "The file changed since the page showed it. Try again in a moment.";

export type EditFailure =
  /** `again`: an undo that changed nothing and can be tried again, once what stopped it is fixed. */
  /** `applyId`: the save is still in the file and can be undone. */
  | { ok: false; reason: "error"; error: string; again?: boolean; applyId?: string }
  /** The file changed since `revision`; here is what it is now. */
  | { ok: false; reason: "conflict"; error: string; code: string; revision: string }
  /** `force` can save it anyway when `canForce`. */
  | { ok: false; reason: "checks"; error: string; checks: CodeCheck[]; canForce: boolean };

export type EditResponse =
  | EditOpened
  /** `updated` is the draft as it is now, when the file was a draft's. `note` is worth telling. */
  | {
      ok: true;
      action: "save";
      file: string;
      revision: string;
      checks: CodeCheck[];
      applyId?: string;
      updated?: Draft;
      note?: string;
      /** It changed an item of this list, and not the code that shows it. */
      list?: string;
    }
  /** The draft was deleted; undo brings it back. */
  | { ok: true; action: "draft-deleted"; applyId: string; draftId: string }
  /** It can be deleted. `keep` is why the component's own file would have to stay. */
  /** `list` is the one it's an item of, and how many that has. */
  | { ok: true; action: "look"; keep?: string; list?: { name: string; count: number } }
  | ({ ok: true; action: "settings" } & PartSettings)
  | ({ ok: true; action: "actions" } & PartActions)
  | { ok: true; action: "redraw" }
  | ({ ok: true; action: "screens" } & AppScreens)
  | ({ ok: true; action: "pages" } & AppPages)
  | ({ ok: true; action: "page-facts" } & PageFacts)
  | { ok: true; action: "items"; sources: ItemSource[] }
  | { ok: true; action: "item-lists"; lists: ItemList[] }
  | ({ ok: true; action: "data" } & PartData)
  | ({ ok: true; action: "form" } & PartForm)
  | { ok: true; action: "undo" | "redo"; file: string; revision: string; updated?: Draft; /** Undoing it can't be taken back. */ final?: true }
  | EditFailure;
