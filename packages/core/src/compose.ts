import type { ApplyPlan } from "./apply.js";
import type { Action, DataChange, FormChange, GroupLayout, SettingValue } from "./edit.js";
import type { NewPage } from "./pages.js";
import type { FreePosition } from "./position.js";
import type { CodeCheck, CodeReview } from "./source.js";

/**
 * Compose: new components drafted by the AI from a description, previewed
 * live on the canvas before any project file is written, then linked into the
 * page: placed inside, before or after a component or element, or wired to an
 * element (a button that shows it or opens it in a dialog).
 */

export const DEV_COMPOSE_ENDPOINT = "/__point-edit/compose";

/**
 * Where a link starts or ends: a draft (or an element inside it, by its line and
 * column in the draft's code), or a tagged element of the page (its data-pe-id).
 */
/** The `nth` use of a component in a file, counted inside the element at `within`. */
export type ComponentUse = { file: string; nth: number; within?: { line: number; column: number } };

export type ComposeEnd =
  | { draftId: string; line?: number; column?: number; outside?: boolean }
  | {
      file: string;
      line: number;
      column: number;
      component?: string;
      /**
       * Set when the element is the outer element of `component`: where the
       * component may be used, nearest first. Putting something before or
       * after it (or replacing it) edits the file that renders it.
       */
      usage?: ComponentUse[];
      /** What the page shows there (an HTML tag, or a library component's name), so a file that changed meanwhile is noticed. */
      tag?: string;
      /** Before the first or after the last thing a list makes: beside the whole list, not in it once per item. */
      outside?: boolean;
    };

/** Elements you can drop into a component from the canvas palette. */
export const ELEMENT_KINDS = [
  ...["heading", "text", "button", "link", "input", "select", "image", "badge", "divider", "list", "box"] as const,
  // Layout blocks: empty, for other things to go in.
  ...["row", "column", "grid", "section"] as const,
  // Several elements that work together.
  ...["card", "accordion", "tabs", "modal", "tooltip"] as const,
] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];
export type LayoutKind = Extract<ElementKind, "row" | "column" | "grid" | "section">;
export const isLayoutKind = (kind: string): kind is LayoutKind => /^(?:row|column|grid|section)$/.test(kind);
export type BlockKind = Extract<ElementKind, "card" | "accordion" | "tabs" | "modal" | "tooltip">;
export const isBlockKind = (kind: string): kind is BlockKind => /^(?:card|accordion|tabs|modal|tooltip)$/.test(kind);
/** Holds the name a person gave a layer. */
export const LAYER_ATTR = "data-layer";

/**
 * A new element. `className` is copied from a similar element on the page when
 * there is one (so it matches), else Tailwind defaults; `tag` picks a heading level.
 */
export type ElementSpec = { kind: ElementKind; tag?: string; className?: string; /** For a dropdown its options, one on each line. */ text?: string };
/** A look without where it's hidden: that belongs to the one it's copied from. What only turns it on again goes too. */
export const withoutHiding = (classes: string) => {
  const own = classes.split(/\s+/).filter(Boolean);
  const off = own.includes("hidden");
  return own.filter((c) => !/^(?:[\w-]+:)*(?:hidden|invisible)$/.test(c) && !(off && /^(?:max-)?[\w-]+:(?:block|inline|inline-block)$/.test(c))).join(" ");
};
/** A field's look on a dropdown: without the room for an icon beside its text, and what only a field has. */
export const asDropdown = (classes: string) => {
  const own = classes.split(/\s+/).filter((c) => c && !/^(?:[\w-]+:)*(?:placeholder|file|selection)[:-]/.test(c));
  const [left, right] = ["pl-", "pr-"].map((side) => own.find((c) => c.startsWith(side)));
  if (!left || !right) return own.join(" ");
  return own.flatMap((c) => (c === left ? [] : c === right ? [`px-${right.slice(3)}`] : [c])).join(" ");
};

export type PlacePosition = "before" | "after" | "inside-start" | "inside-end";
export type WireBehaviour = "toggle" | "dialog";

export type Draft = {
  id: string;
  /** PascalCase component name. */
  name: string;
  /** Project file it becomes when written, e.g. src/components/PricingCard.tsx. */
  file: string;
  description: string;
  summary: string;
  /** It's one element, such as a button: added to a page, its own code goes there, not a component. "part": whatever was described. */
  element?: ElementKind | "part";
  /** Saved as a component of the project: the draft is one use of it, to add more. `was` is the draft before, for when the file goes again. */
  saved?: { name: string; file: string; className: boolean; was: { name: string; file: string; code: string } };
  code: string;
  /** URL the dev server serves the live preview from: the draft's file in `.point-edit/drafts/`, never your source. */
  previewUrl: string;
  /** CSS for the draft's Tailwind classes, for the preview. */
  css: string | null;
  checks: CodeCheck[];
  review: CodeReview;
  model: string;
  attempts: number;
  context: string[];
  /** Drafts placed inside this one; written with it. */
  children: string[];
  /** Who made it: their name in Git. */
  owner?: string;
  status: DraftStatus;
  /** It wasn't approved: what is still wrong, or couldn't be checked. Gone once a person approves it. */
  needsReview?: string[];
  /** Names the code that was approved: once it changes, the draft is in review again. */
  approvedCode?: string;
};

/** What a draft is called: an element by plain words, such as "New button 2", a component by its name. */
export const draftTitle = ({ name: own, element, saved }: Pick<Draft, "name" | "element" | "saved">) => {
  const name = saved?.name ?? own;
  return element ? name[0] + name.slice(1).replace(/([a-z])(?=[A-Z\d])|([A-Z])(?=[A-Z][a-z])/g, "$1$2 ").toLowerCase() : name;
};

export const DRAFT_STATUSES = ["draft", "review", "approved"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

/** Where sharing a draft puts it, or put it. */
export type ShareInfo = {
  /** e.g. github.com/acme/app */
  repo: string;
  base: string;
  branch: string;
  /** Exactly what is pushed. */
  files: string[];
  /** It was shared before: this updates the same branch. */
  update: boolean;
  /** The user's own copy isn't committed, so pulling the merged draft would stop at it. */
  untracked: boolean;
  /** The pull request when `opened`, else the page to open one on. */
  url?: string;
  opened?: boolean;
};

/** A component on the page something can go around, as the AI is told about it. */
export type ComposeSpot = {
  label: string;
  /** The component it's in. */
  inside?: string;
  /** The start of what it shows. */
  text?: string;
  places: PlacePosition[];
  /** Where its code is. */
  file?: string;
};
/** The place a new component goes to, measured on the page, in pixels. */
export type ComposeLayout = {
  /** The width there is for it. */
  width: number;
  /** The window's. */
  screen: number;
  /** How the things there are placed. */
  flow: "column" | "row" | "grid";
  gap?: number;
  background?: string;
  color?: string;
  beside: { label: string; width: number; height: number }[];
  /** How the page's own buttons, fields and headings look, whatever they're made with. */
  looks?: { of: string; css: Record<string, string> }[];
};
/** Around one of the spots that were sent, by index. */
export type ComposePlace = { spot: number; position: PlacePosition };
/** One message of the conversation about a new component. `on` is the label of what was selected when it was sent. */
export type ComposeLine = { role: "user" | "assistant"; text: string; on?: string };
/** What the AI decided to do, once it knew enough. "pick": they'll point at the place. */
export type ComposeStep =
  | { do: "draft"; brief: string; name?: string; place: ComposePlace | "draft" | "pick" }
  | { do: "revise"; request: string }
  | { do: "place"; place: ComposePlace | "draft" | "pick" };

export type ComposeRequest =
  /** The next turn of a conversation about a new component: the AI asks what it still needs, or says what to do. */
  | { action: "chat"; lines: ComposeLine[]; spots: ComposeSpot[]; draftId?: string }
  | {
      action: "draft";
      description: string;
      name?: string;
      /** What the person said themselves, when the description was summed up from a conversation. */
      details?: string;
      /** A component file to keep the new one next to and match in style. */
      near?: string;
      /** The place it goes to, when there is one. */
      layout?: ComposeLayout;
    }
  | { action: "revise"; draftId: string; request: string }
  | { action: "list" }
  | { action: "discard"; draftId: string }
  | { action: "status"; draftId: string; status: DraftStatus }
  /** Push the draft (and drafts inside it) to a branch of its own and open a pull request. `look` only says where. */
  | { action: "share"; draftId: string; look?: boolean }
  /** Write a draft (and drafts inside it) as new files without linking it anywhere. */
  | { action: "create"; draftId: string }
  /** Saves an element's draft as a component `name`. With `everywhere`, what it was added as before becomes that component too. */
  | { action: "reusable"; draftId: string; name: string; everywhere?: boolean }
  /** Where in the project an element's draft was added. */
  | { action: "copies"; draftId: string }
  /**
   * With `free` (here and below), the target is the container and the new part
   * sits at a distance from its borders instead of in the layout's flow.
   * With `aside`, the target gets a container of its own first, laid out like
   * that, so the new part can go to its side.
   */
  | { action: "place"; source: ComposeEnd; target: ComposeEnd; position: PlacePosition; free?: FreePosition; aside?: GroupLayout; /** For an element: the margins it gets there. */ spacing?: string }
  /**
   * A draft of one element: a plain one, like `from` (its code, without what
   * it does), or, with `request`, as the AI writes it. Your files don't change.
   */
  | { action: "new-element"; element: ElementSpec; from?: ComposeEnd; near?: string; request?: string; /** What it is, is in the request. */ any?: boolean }
  /** An empty component to build by dropping elements into it; no AI. */
  | { action: "blank"; name: string; near?: string }
  /**
   * A new element placed at the target: written from the spec with no AI, or,
   * with `request`, by the AI (through the same checks as any code change).
   */
  | {
      action: "element";
      element: ElementSpec;
      target: ComposeEnd;
      position: PlacePosition;
      free?: FreePosition;
      aside?: GroupLayout;
      request?: string;
      /** With `request`: what it is, is in there, not in `element`. */
      any?: boolean;
      /** How the overlay names the target, for the summary, e.g. `button “Read the docs”`. */
      label?: string;
    }
  | { action: "wire"; source: ComposeEnd; target: ComposeEnd; behaviour: WireBehaviour; request?: string }
  /** Put a component (a draft or an existing one) where the target is. */
  | { action: "replace"; source: ComposeEnd; target: ComposeEnd }
  /**
   * Move or copy an existing element, in its file or to another one; no AI.
   * `spacing` swaps its margin classes for ones that fit the new neighbours.
   * A copy with `request` is adapted by the AI (say how to fill in what it
   * can't bring along).
   */
  | {
      action: "move";
      source: ComposeEnd;
      target: ComposeEnd;
      position: PlacePosition;
      free?: FreePosition;
      aside?: GroupLayout;
      copy?: boolean;
      spacing?: string;
      request?: string;
      /** How the overlay names the element, and the one it goes next to or into, for the summary. */
      label?: string;
      near?: string;
    }
  /** What keeps parts from moving into each of these containers, asked when a drag starts. Nothing is written. */
  | { action: "reach"; sources: ComposeEnd[]; targets: ComposeEnd[] }
  /** The AI suggests a better layout for a component: classes and order only, reviewed like any change. */
  | { action: "tidy"; target: ComposeEnd; problems?: string[] }
  /** One setting of a component in every place that uses it. */
  | { action: "setting-everywhere"; target: ComposeEnd; name: string; value: SettingValue | null }
  /** Text that every copy of a component shares, changed in one of them: it becomes a setting, filled in at `owner`. */
  | { action: "text-here"; target: ComposeEnd; owner: ComposeEnd; from: string; to: string }
  /** A new page: its file, its route and a link to it. */
  | { action: "page"; page: NewPage }
  /** Another address for a page, with what's under it and the links to it. */
  | { action: "page-address"; address: string; to: string }
  /** The browser tab's title of a page. */
  | { action: "page-title"; address: string; title: string }
  /** Takes a page away: its route, its links in menus and its file. `instead` is the page the other links go to. */
  | { action: "page-delete"; address: string; instead?: string }
  /** Fills a part with the app's data, once per item of a list or as one thing. */
  | { action: "data"; target: ComposeEnd; change: DataChange }
  /** Gives a form's fields names and rules, and sends it to a function of the app. */
  | { action: "form"; target: ComposeEnd; change: FormChange }
  /** Makes one part open, close or toggle another. `owner` is the use of the component `target` is in, for when the other part is outside it. */
  | { action: "show"; target: ComposeEnd; owner?: ComposeEnd; event: string; show: Extract<Action, { kind: "show" }> }
  /** Moves the part to a component of its own. Several alike become one component; what differs is a setting. */
  | { action: "extract"; target: ComposeEnd; also?: ComposeEnd[]; name: string }
  /** Takes back, or puts back, a change a draft-updated answer came with. */
  | { action: "undo" | "redo"; applyId: string };

export type ComposeResponse =
  /** `step` is null when the AI asks something; `replies` are answers to offer. */
  | { ok: true; action: "chat"; say: string; replies: string[]; step: ComposeStep | null }
  | { ok: true; action: "draft" | "revise" | "blank" | "new-element"; draft: Draft }
  | { ok: true; action: "list"; drafts: Draft[] }
  | { ok: true; action: "discard" }
  | { ok: true; action: "copies"; files: { file: string; count: number }[] }
  /** One for each target: why not, or null when they can go there. */
  | { ok: true; action: "reach"; why: (string | null)[] }
  | { ok: true; action: "share"; share: ShareInfo; draft: Draft }
  /** Placing a draft inside another draft changes the draft, not your files. */
  | { ok: true; action: "draft-updated"; draft: Draft; applyId?: string; used?: string }
  | { ok: true; action: "undo" | "redo"; updated: Draft }
  /** A reviewable plan, written through the code endpoint's write action. */
  | ({
      ok: true;
      action: "plan";
      summary: string;
      checks: CodeCheck[];
      review: CodeReview;
      context: string[];
      model: string;
      attempts: number;
      /** Drafts this plan writes; they leave the canvas once written. */
      drafts: string[];
      /** The file whose rendering proves the link worked (the target's file). */
      file: string;
      /** It does more than add or move one thing, such as show once per item of a list: a reason to look before writing. */
      note?: string;
      /** The project's own component it used, such as `Button`. */
      used?: string;
    } & ApplyPlan)
  | { ok: false; error: string; checks?: CodeCheck[]; attempts?: number };
