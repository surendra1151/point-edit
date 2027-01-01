import { isElement, pageDocument } from "../../inspect/page";
import { draftTitle, MOVED_ON } from "@point-edit/core";
import { useEffect, useRef, useState } from "react";
import type { AppScreens, ComposeEnd, ComposeResponse, Draft, GroupLayout, ListItem, PartEdit, PlacePosition, SettingValue, WordsFound } from "@point-edit/core";
import { POINT_EDIT, can, runtimeConfig } from "../../config";
import { awaitWrite, lastWrite, redoLastWrite, redraw, rememberWrite, undoLastWrite } from "../undoStack";
import { postCode } from "../CodeChangeCard";
import { draftIdOf, draftRoots, instancesOf, isAllOf, listedIn, queryTagged, sourceOf } from "../../inspect/componentInfo";
import { drawnBy } from "../../inspect/notes";
import { findWords } from "../../patch/words";
import { ask, pageBroke } from "../editing";
import { nameOf, taggedAt, usagesOf } from "./elements";
import { freeHolder } from "./free";
import { groupLayout } from "./layers";
import { toHex } from "../toHex";
import { pasteStyle } from "./look";
import { sizedOf, type Resize } from "./resize";
import { looksOf, unlike, type Clip } from "./styleClip";
import { between, ownClasses, sameAs, showAt, sizesOf, isOff, switchTo, typical, valueAt, type Size } from "./sizes";
import type { Deletion } from "./DeleteDialog";

/** What a color should come to on the page once it's written. */
export type Expect = { property: string; css: string };
/** The classes an element should have, from those it has. */
export type Restyle = (own: string[]) => { classes: string[] } | { why: string };

/**
 * Changes made right on the preview: delete, duplicate, retype, resize. Each
 * is written at once after the checks pass, and each can be undone. A delete
 * is confirmed first.
 */


/** What a switch does to an element before its code is written, and which click that was for. */
const early = new WeakMap<HTMLElement, { by: object; value: string; priority: string }>();
/** Shows or hides them in the page at once; call the answer when the code does it. */
function showEarly(els: Element[], display: string) {
  const by = {};
  const styled = els.filter((e): e is HTMLElement => "style" in e);
  for (const el of styled) {
    const { value, priority } = early.get(el) ?? { value: el.style.getPropertyValue("display"), priority: el.style.getPropertyPriority("display") };
    early.set(el, { by, value, priority });
    el.style.setProperty("display", display, "important");
  }
  return () => {
    for (const el of styled) {
      const was = early.get(el);
      // A later click has its own end.
      if (was?.by !== by) continue;
      early.delete(el);
      if (was.value) el.style.setProperty("display", was.value, was.priority);
      else el.style.removeProperty("display");
      if (!el.getAttribute("style")) el.removeAttribute("style");
    }
  };
}

/** Once the page shows the new code its tags are right again; until then another edit could hit the wrong line. */
function nextUpdate(el: Element) {
  let seen = false;
  const tagged = (n: Node) =>
    isElement(n) && (n.matches(`[${POINT_EDIT.attr}]`) || n.querySelector(`[${POINT_EDIT.attr}]`));
  const observer = new MutationObserver((list) => {
    seen ||= list.some((m) => (m.type === "attributes" && (m.attributeName === POINT_EDIT.attr || m.target === el)) || [...m.addedNodes, ...m.removedNodes].some(tagged));
  });
  for (const root of [pageDocument(), ...draftRoots])
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: [POINT_EDIT.attr, "class"] });
  return async (wait: boolean) => {
    const until = Date.now() + 2000;
    while (wait && !seen && el.isConnected && Date.now() < until) await new Promise((r) => setTimeout(r, 30));
    if (wait) await new Promise((r) => setTimeout(r, 60));
    observer.disconnect();
  };
}

/** How long a slow page gets to show an earlier write before the next one is given up. */
const CATCH_UP = 12_000;
/** Turned away because the page still shows the code from before an earlier write: nothing was written, so it's asked again. */
const tooEarly = async (r: { ok: boolean; error?: string }, until: number) => {
  if (r.ok || r.error !== MOVED_ON || Date.now() > until) return false;
  await new Promise((done) => setTimeout(done, 250));
  return true;
};

/**
 * Finds an element again after the page redrew it: React makes new ones when
 * something is added before them, and all of a component's when it gets state.
 * `words` is false for one whose text may differ then, `classes` for one whose classes may. Null when it can't be
 * told which one it is.
 */
export function refind(el: Element, words = true, classes = true): () => Element | null {
  const owner = (e: Element) => (e.getAttribute(POINT_EDIT.attr) ?? "").replace(/:\d+:\d+(?=:|$)/, "");
  const look = (e: Element) => `${e.tagName} ${owner(e)} ${classes ? e.getAttribute("class") : ""} ${words ? e.textContent : ""}`;
  const mine = look(el);
  const alike = () =>
    [pageDocument(), ...draftRoots].flatMap((root) => [...root.querySelectorAll(el.localName)]).filter((e) => e.hasAttribute(POINT_EDIT.attr) && look(e) === mine);
  const then = alike();
  const nth = then.indexOf(el);
  return () => {
    // One that's still there can be another part by now: React turns the first button into the second when they trade places.
    if (el.isConnected && look(el) === mine) return el;
    const now = alike();
    if (nth >= 0 && now.length === then.length) return now[nth];
    return el.isConnected ? el : null;
  };
}

type Tail<T extends unknown[]> = T extends [unknown, ...infer R] ? R : never;
type Options = {
  endOf: (el: Element) => ComposeEnd | null;
  componentRoot: (el: Element) => Element;
  upsert: (draft: Draft) => void;
  onSelect: (el: Element) => void;
  /** Called before the code changes; what it gives back is called once the page shows it, to find what was open and selected. */
  hold: () => () => void;
  say: (message: string) => void;
  /** Shows the warning that comes before every delete. */
  onConfirm: (deletion: Deletion) => void;
  onDraftGone: (id: string) => void;
  /** Typed over words a language file holds. */
  onWords: (found: WordsFound, typed: string) => void;
  /** Gives the text one place shows a value of its own there, once the shared change is undone. */
  onOnlyHere: (el: Element, from: string, to: string) => void;
};

/** Its tag as the code has it, so an edit only goes to what the page shows. */
const tagOf = (el: Element) => drawnBy(el) ?? el.tagName.toLowerCase();

/** The component an element is the whole of, when the page (not a draft) uses it. */
function wholeComponent(end: ComposeEnd | null): { file: string; name: string } | null {
  if (!end || !("file" in end) || !end.component || !end.usage?.length) return null;
  return end.usage.some((u) => draftIdOf(u.file)) ? null : { file: end.file, name: end.component };
}

type Plan = Extract<ComposeResponse, { action: "plan" }>;
export type Drop = {
  /** `anchor` is where it was dropped, as the page has it now. */
  plan: (anchor: Element) => Promise<ComposeResponse>;
  /** For the undo list, when the server gives no summary. */
  what: string;
  /** Said once it's there, e.g. `Added the Button after “Save”.` */
  done: string;
  /** Said after that when it isn't one of the project's components. */
  plain?: string;
  /** Show the diff before writing. */
  look?: boolean;
  review: (plan: Plan) => void;
  /** What's wrong with the layout now, measured on the page. */
  after?: () => Promise<string[]>;
  /** Written, and the page shows it. */
  placed?: () => void | Promise<void>;
  /** Whatever came of it. */
  settled: () => void;
};

export function useEdits({ endOf, componentRoot, upsert, onSelect, hold, say, onConfirm, onDraftGone, onWords, onOnlyHere }: Options) {
  /** The message that Undo goes with. */
  const [undoable, setUndoable] = useState<string | null>(null);
  /** Text that changed in every copy, and how to change only the one that was typed in. */
  const [offer, setOffer] = useState<{ message: string; go: () => void } | null>(null);
  /** Goes up after each edit, done or refused, once the page shows it. */
  const [version, setVersion] = useState(0);
  // Written elsewhere too: a reviewed change, or the code editor.
  useEffect(() => {
    const again = () => setVersion((v) => v + 1);
    window.addEventListener("pe:written", again);
    return () => window.removeEventListener("pe:written", again);
  }, []);
  // Writes go on the one list Cmd/Ctrl+Z works through, whatever made them.
  const remember = (applyId: string, what: string) =>
    rememberWrite({ applyId, what, endpoint: runtimeConfig().editEndpoint ?? "" });
  // One at a time, in order: each changes lines the next one counts on.
  const queue = useRef(Promise.resolve());
  const enqueue = (job: () => Promise<void>) => {
    queue.current = queue.current
      .then(job)
      .catch((err: unknown) => say(err instanceof Error ? err.message : String(err)))
      .then(() => setVersion((v) => v + 1));
    return queue.current;
  };
  const show = (draft: Draft | undefined) => {
    if (draft) upsert(draft);
    else window.dispatchEvent(new Event("pe:written"));
  };

  /** Watches for the page to show a change, and keeps the user's place in it. */
  const begin = (el: Element) => {
    const updated = nextUpdate(el);
    const back = hold();
    redraw.busy++;
    return async (wait: boolean) => {
      await updated(wait);
      redraw.busy--;
      if (wait) back();
    };
  };

  /** Undone, and only waiting for the page to show it. */
  const settling = useRef(false);
  const undoNow = async (redo = false) => {
    const updated = begin(pageDocument().body);
    const r = await (redo ? redoLastWrite() : undoLastWrite());
    const verb = redo ? "redo" : "undo";
    if (!r) say(`Nothing to ${verb}.`);
    else if (!r.ok) say(`Couldn't ${verb} “${r.entry.what}”: ${r.error}`);
    else {
      const draft = r.response.updated as Draft | undefined;
      if (draft) upsert(draft);
      say(`${redo ? "Done again" : "Undone"}: ${r.entry.what}.`);
    }
    setUndoable(null);
    settling.current = true;
    await updated(Boolean(r?.ok));
    settling.current = false;
    setVersion((v) => v + 1);
    return Boolean(r?.ok);
  };

  /** Takes a change back when the page can't show it. */
  const watch = (applyId: string, hadPage: boolean) =>
    void pageBroke(hadPage).then((broke) => {
      if (broke && lastWrite()?.applyId === applyId)
        enqueue(async () => {
          // When it can't be, undoNow has said why.
          if (await undoNow()) say(`After that, ${broke}, so it was undone.`);
        });
    });

  /**
   * Something dropped at `anchor`: planned, checked and written at once, or
   * handed to `look` first when it does more than add or move one thing.
   * `plan` runs when its turn comes, so drops can follow each other quickly.
   */
  const drop = (at: Element, d: Drop) => {
    const find = refind(at);
    enqueue(async () => {
      try {
        const until = Date.now() + CATCH_UP;
        const hadPage = queryTagged().length > 0;
        let r: ComposeResponse;
        let updated: ReturnType<typeof begin>;
        for (;;) {
          const anchor = find();
          if (!anchor) return say("That spot was just redrawn. Drop it again.");
          updated = begin(anchor);
          r = await d.plan(anchor);
          if (r.ok) break;
          await updated(false);
          if (!(await tooEarly(r, until))) return say(r.error);
        }
        let applyId = "applyId" in r ? r.applyId : undefined;
        let endpoint = runtimeConfig().composeEndpoint ?? "";
        const summary = r.action === "plan" ? r.summary : d.what;
        if (r.action === "plan") {
          if (d.look || r.note || r.files.length > 1) {
            await updated(false);
            return d.review(r);
          }
          endpoint = runtimeConfig().codeEndpoint ?? "";
          awaitWrite({ applyId: r.planId, what: summary, endpoint });
          const written = await postCode({ action: "write", planId: r.planId });
          awaitWrite(null);
          if (!written.ok || written.action !== "write") {
            await updated(false);
            if (!written.ok && written.applyId) rememberWrite({ applyId: written.applyId, what: summary, endpoint });
            return say(written.ok ? "Unexpected answer from the dev server." : written.error);
          }
          applyId = written.applyId;
        } else if (r.action === "draft-updated") upsert(r.draft);
        else {
          await updated(false);
          return say("Unexpected answer from the dev server.");
        }
        const used = "used" in r && r.used ? ` It's your own ${r.used} component.` : (d.plain ?? "");
        const message = `${d.done}${used}`;
        say(message);
        if (applyId) {
          rememberWrite({ applyId, what: summary, endpoint });
          setUndoable(message);
        }
        if (r.action === "plan") {
          window.dispatchEvent(new Event("pe:written"));
          watch(applyId!, hadPage);
        }
        await updated(true);
        void d.placed?.();
        const moved = r.action === "plan" ? await d.after?.() : undefined;
        if (moved?.length && lastWrite()?.applyId === applyId) {
          const warned = `${message} Look at the layout: ${moved.slice(0, 2).join("; ")}.`;
          say(warned);
          setUndoable(warned);
        }
      } finally {
        d.settled();
      }
    });
  };

  /** The list item a part is, also when it's all there is in one (the link of a menu item), or with `inside` is in, as the server finds it. */
  const itemOf = (el: Element, inside = false): ListItem | undefined => {
    const listed = listedIn(el);
    if (!listed || (!inside && !isAllOf(listed.root, el))) return undefined;
    const at = endOf(listed.root);
    return at ? { at, index: listed.index, key: listed.key } : undefined;
  };

  type Extra = {
    /** More parts, for the same change. */
    more?: Element[];
    /** What to select once the page shows it. */
    then?: () => Element | null | undefined;
    /** What's wrong with the layout now, measured on the page. */
    after?: () => Promise<string[]>;
    /** Looks at the page once it shows the change, and says what isn't as it was meant to be. */
    check?: () => Promise<string | undefined>;
    /** For a component's outer element: the code in the component, not where it's used. */
    inside?: boolean;
  };
  /** `edit` can wait for its turn to say what it is: a place may have moved by then. */
  const run = (el: Element, ...edit: Tail<Parameters<typeof write>>) => {
    // The change before it can have it drawn anew, with other classes. A draft takes a moment for that.
    const again = refind(el, true, false);
    return enqueue(async () => {
      let part = again();
      for (let i = 0; !part && i < 15; i++) {
        await new Promise((r) => setTimeout(r, 60));
        part = again();
      }
      return write(el.isConnected ? el : (part ?? el), ...edit);
    });
  };
  const write = async (
    el: Element,
    given: PartEdit | (() => PartEdit | null),
    what: string,
    note: (copies: number) => string,
    extra: Extra = {},
    until = Date.now() + CATCH_UP,
  ): Promise<void> => {
      const { more = [], then, after, check, inside } = extra;
      if (![el, ...more].every((e) => e.isConnected)) return say("That part was just redrawn. Select it again.");
      const end = endOf(el);
      const also = more.map((e) => {
        const at = endOf(e);
        return at && ("file" in at ? { ...at, tag: tagOf(e) } : at);
      });
      const edit = typeof given === "function" ? given() : given;
      if (!edit) return say("That spot was just redrawn. Drop it again.");
      if (!end || also.some((e) => !e)) return say("That part has no source tag, so its code can't be changed.");
      const own = inside || edit.do === "text" || edit.do === "size" || edit.do === "name";
      const root = componentRoot(el);
      const owner = edit.do === "text" ? endOf(root) : null;
      const item = more.length ? undefined : itemOf(el, edit.do === "text" || edit.do === "field" || edit.do === "step");
      const again = refind(el);
      // The same code can show up several times on the page.
      const shared = "file" in end && (own || !end.usage?.length);
      const copies = shared ? instancesOf(el.getAttribute(POINT_EDIT.attr) ?? "").length : 1;
      let parent = taggedAt(el.parentElement);
      while (parent && more.some((e) => e.contains(parent))) parent = taggedAt(parent.parentElement);
      const hadPage = queryTagged().length > 0;
      const updated = begin(el);
      const r = await ask({
        action: "part",
        target: inside && "file" in end ? { ...end, usage: undefined } : end,
        also: also.length ? (also as ComposeEnd[]) : undefined,
        tag: tagOf(el),
        owner: owner && "usage" in owner && owner.usage?.length ? owner : undefined,
        item,
        edit,
      });
      if (!r.ok || r.action !== "save") {
        await updated(false);
        if (!r.ok && (await tooEarly(r, until))) return write(again() ?? el, given, what, note, extra, until);
        if (!r.ok && r.reason === "error" && r.applyId) remember(r.applyId, what);
        if (!r.ok && r.reason === "error" && edit.do === "text" && !r.applyId) {
          const words = await findWords(el, edit.from);
          if (words.found) return onWords(words.found, edit.to);
          if (words.why) return say(words.why);
        }
        return say(r.ok ? "Unexpected answer from the dev server." : r.error);
      }
      if (!r.applyId) {
        await updated(false);
        return say("That's how it is already.");
      }
      // Before the page changes, so the selection doesn't land on whatever takes its line.
      if (edit.do === "delete" && parent) onSelect(parent);
      remember(r.applyId, what);
      const inList = r.list && { delete: `Deleted the item from ${r.list}.`, duplicate: `Added an item to ${r.list}.`, step: `Moved the item in ${r.list}.` }[edit.do as "delete" | "duplicate" | "step"];
      const message = [inList || note(r.list ? 1 : copies), r.note].filter(Boolean).join(" ");
      say(message);
      setUndoable(message);
      const one = edit.do === "text" && !r.list && !r.updated && copies > 1 && owner && "usage" in owner && owner.usage?.length && !listedIn(root) ? edit : null;
      setOffer(
        one && {
          message,
          go: () =>
            enqueue(async () => {
              setOffer(null);
              if (lastWrite()?.applyId !== r.applyId) return say("Something else changed since. Undo that first.");
              if (!(await undoNow())) return;
              const part = again();
              if (part) onOnlyHere(part, one.from, one.to);
              else say("That part was just redrawn. Type the text again.");
            }),
        },
      );
      show(r.updated);
      if (!r.updated && !draftIdOf(r.file)) watch(r.applyId, hadPage);
      await updated(true);
      const next = then?.();
      if (next && lastWrite()?.applyId === r.applyId) onSelect(next);
      const moved = await after?.();
      if (moved?.length && lastWrite()?.applyId === r.applyId) {
        const warned = `${message} Look at the layout: ${moved.slice(0, 2).join("; ")}.`;
        say(warned);
        setUndoable(warned);
      }
      const odd = await check?.();
      if (odd && lastWrite()?.applyId === r.applyId) {
        say(`${message} ${odd}`);
        setUndoable(`${message} ${odd}`);
      }
  };
  /** Waits for something the page may ease into; the answer is whether it got there. */
  const comes = async (there: () => boolean) => {
    for (const until = Date.now() + 1200; Date.now() < until; await new Promise((r) => setTimeout(r, 50))) if (there()) return true;
    return there();
  };

  /** Classes worked out from the ones it has by then, so quick changes add up, also when the page drew it anew in between. */
  const restyle = (el: Element, make: Restyle, what: string, note: (copies: number) => string, check?: (now: () => Element | null) => Promise<string | undefined>) => {
    const find = refind(el, true, false);
    return enqueue(async () => {
      const now = find();
      if (!now) return say("That part was just redrawn. Select it again.");
      const own = ownClasses(now);
      const done = make(own);
      if ("why" in done) return say(`${done.why}.`);
      await write(now, { do: "size", ...between(own, done.classes) }, what, note, check && { check: () => check(refind(now, true, false)) });
    });
  };

  const everywhere = (copies: number, verb: string) =>
    copies > 1 ? ` It's shared code, so ${verb} in all ${copies} places.` : "";
  const label = (el: Element) => nameOf(el).replace(/^the /, "");

  const removeComponent = (part: Element, component: { file: string; name: string }) =>
    enqueue(async () => {
      const target = part.isConnected ? endOf(freeHolder(part)) : null;
      if (!target) return say("That part was just redrawn. Select it again.");
      const { name, file } = component;
      const r = await ask({ action: "part", target, edit: { do: "delete", component, look: true } });
      if (!r.ok) return say(r.error);
      const fileName = file.split("/").pop();
      const go = (withFile: boolean, after: string) =>
        run(
          freeHolder(part),
          withFile ? { do: "delete", component } : { do: "delete" },
          `delete ${name}`,
          () => `${withFile ? `Deleted ${name} and ${fileName}.` : `Removed ${name} from the page.`}${after}`,
        );
      // Teams that can't edit code take it off the page and leave its file.
      if (!can("code")) {
        const stays = `${fileName} stays in your project.`;
        return onConfirm({ name, text: `This takes it off the page. ${stays}`, onDelete: () => go(false, ` ${stays}`) });
      }
      if (r.action === "look" && r.keep) {
        const stays = `${fileName} stays: ${r.keep}.`;
        return onConfirm({ name, text: `This takes it off the page. ${stays}`, onDelete: () => go(false, ` ${stays}`) });
      }
      onConfirm({
        name,
        file,
        text: "You can take it off the page and keep its code, or also delete its file from your codebase:",
        onDelete: () => go(true, ""),
        onKeepFile: () => go(false, ` ${fileName} is still in your project.`),
      });
    });

  const deleteDraft = (draft: Pick<Draft, "id" | "name" | "element" | "saved">) =>
    enqueue(async () => {
      const r = await ask({ action: "part", target: { draftId: draft.id }, edit: { do: "delete" } });
      if (!r.ok || r.action !== "draft-deleted") return say(r.ok ? "Unexpected answer from the dev server." : r.error);
      onDraftGone(draft.id);
      remember(r.applyId, `${draft.saved ? "take out" : "delete the draft"} ${draftTitle(draft)}`);
      const message = draft.saved ? `Took ${draft.saved.name} out of Add.` : `Deleted the draft ${draftTitle(draft)}.`;
      say(message);
      setUndoable(message);
    });

  return {
    undoable,
    /** For a change written elsewhere: keeps the user's place through the redraw. */
    keep: () => begin(pageDocument().body),
    /** "Only this one", for the message that says the text changed everywhere. */
    offer,
    version,
    itemOf,
    canUndo: () => lastWrite() !== undefined,
    // With nothing left there's no need to wait for the page first.
    undo: () => (settling.current && !lastWrite() ? say("Nothing to undo.") : enqueue(async () => void (await undoNow()))),
    redo: () => enqueue(async () => void (await undoNow(true))),
    drop,
    removeDraft: (draft: Pick<Draft, "id" | "name" | "element" | "saved">) =>
      enqueue(async () => {
        const target = { draftId: draft.id };
        // Refused deletes say why straight away, before anything is asked.
        const look = await ask({ action: "part", target, edit: { do: "delete", look: true } });
        if (!look.ok) return say(look.error);
        onConfirm({
          name: draft.saved ? `${draft.saved.name} from Add` : `the draft ${draftTitle(draft)}`,
          text: draft.saved ? `The component stays in your project (${draft.saved.file}), and wherever it's used.` : "This deletes the draft and its file in .point-edit/drafts.",
          onDelete: () => deleteDraft(draft),
        });
      }),
    remove: (part: Element) => {
      // One item a list shows goes from the list; the component stays for the others.
      const component = itemOf(part) ? null : wholeComponent(endOf(part));
      if (component) return removeComponent(part, component);
      const name = label(part);
      const held = freeHolder(part);
      enqueue(async () => {
        const target = part.isConnected ? endOf(held) : null;
        if (!target) return say("That part was just redrawn, or has no source tag. Select it again.");
        const item = itemOf(held);
        const r = await ask({ action: "part", target, tag: tagOf(held), item, edit: { do: "delete", look: true } });
        if (!r.ok) return say(r.error);
        if (r.action === "look" && r.list)
          return onConfirm({
            name: "this item",
            text: `This takes the item out of the list ${r.list.name} in your code, which has ${r.list.count} ${r.list.count > 1 ? "items" : "item"} now: ${name}.`,
            onDelete: () => run(held, { do: "delete" }, `delete the ${name}`, () => "Deleted the item."),
          });
        // A component used in a draft: only its use there goes.
        const uses = "file" in target && target.usage?.length;
        const copies = uses ? 1 : instancesOf(held.getAttribute(POINT_EDIT.attr) ?? "").length;
        onConfirm({
          name: `the ${name}`,
          text: `This deletes it${held.childElementCount ? ", and everything in it," : ""} from your code.${everywhere(copies, "it goes")}`,
          onDelete: () =>
            run(held, { do: "delete" }, `delete the ${name}`, (n) => `Deleted the ${name}.${everywhere(n, "it's gone")}`),
        });
      });
    },
    removeAll: (parts: Element[]) => {
      const [first, ...more] = parts.map(freeHolder);
      enqueue(async () => {
        if (!parts.every((p) => p.isConnected)) return say("One of those was just redrawn. Select them again.");
        const ends = [first, ...more].map(endOf);
        if (ends.some((e) => !e)) return say("One of those has no source tag, so its code can't be changed.");
        const [target, ...also] = ends as ComposeEnd[];
        const r = await ask({ action: "part", target, also, edit: { do: "delete", look: true } });
        if (!r.ok) return say(r.error);
        const copies = Math.max(...[first, ...more].map((e) => (usagesOf(e) ? 1 : instancesOf(e.getAttribute(POINT_EDIT.attr) ?? "").length)));
        const files = [first, ...more].some((e) => usagesOf(e)) ? " The files of components stay in your project." : "";
        onConfirm({
          name: `${parts.length} parts`,
          text: `This deletes ${parts.map((p) => `the ${label(p)}`).slice(0, 4).join(", ")}${parts.length > 4 ? ` and ${parts.length - 4} more` : ""} from your code.${copies > 1 ? " Some of it is shared code, so it goes everywhere that shows it." : ""}${files}`,
          onDelete: () => run(first, { do: "delete" }, `delete ${parts.length} parts`, () => `Deleted ${parts.length} parts.${files}`, { more }),
        });
      });
    },
    duplicateAll: (parts: Element[]) => {
      const [first, ...more] = parts.map(freeHolder);
      run(first, { do: "duplicate" }, `duplicate ${parts.length} parts`, (n) => `Duplicated ${parts.length} parts.${everywhere(n, "they're there twice")}`, { more });
    },
    moveAll: (parts: Element[], place: () => { to: ComposeEnd; position: PlacePosition; spacing?: string; aside?: GroupLayout } | null, after?: () => Promise<string[]>) => {
      const [first, ...more] = parts.map(freeHolder);
      const edit = () => {
        const at = place();
        return at && { do: "move" as const, ...at };
      };
      run(first, edit, `move ${parts.length} parts`, (n) => `Moved ${parts.length} parts.${everywhere(n, "they moved")}`, { more, after });
    },
    group: (parts: Element[], after?: () => Promise<string[]>) => {
      const [first, ...more] = parts.map(freeHolder);
      const find = refind(first);
      const n = parts.length;
      const what = n > 1 ? `${n} parts` : `the ${label(parts[0])}`;
      run(first, { do: "group", layout: groupLayout([first, ...more]) }, `group ${what}`, (c) => `Grouped ${what}.${everywhere(c, "it changed")}`, {
        more,
        then: () => taggedAt(find()?.parentElement ?? null),
        after,
      });
    },
    ungroup: (part: Element, after?: () => Promise<string[]>) => {
      const inside = Array.from(part.children).find((c) => sourceOf(c));
      const find = inside && refind(inside);
      run(part, { do: "ungroup" }, `ungroup the ${label(part)}`, (c) => `Ungrouped it: what was in it stays.${everywhere(c, "it changed")}`, { then: () => find?.(), after });
    },
    rename: (el: Element, name: string) =>
      run(el, { do: "name", name }, name ? `name a layer ${name}` : "take a layer's name away", (c) => `${name ? `Named it “${name}”.` : "It has no name of its own now."}${everywhere(c, "it's named")}`),
    duplicate: (part: Element) => {
      const name = label(part);
      run(
        freeHolder(part),
        { do: "duplicate" },
        `duplicate the ${name}`,
        (n) => `Duplicated the ${name}.${everywhere(n, "it's there twice")}`,
      );
    },
    retype: (el: Element, from: string, to: string) =>
      run(el, { do: "text", from, to }, "change the text", (n) => `Changed the text.${everywhere(n, "it changed")}`),
    setting: (part: Element, name: string, value: SettingValue | null) =>
      run(part, { do: "setting", name, value }, `set ${name}`, (n) => `${value === null ? `Took ${name} away` : `Set ${name} to ${JSON.stringify(value)}`}.${everywhere(n, "it changed")}`),
    options: (part: Element, now: string[], options: { from?: number; text: string }[]) =>
      run(part, { do: "options", now, options }, "change the options", (n) => `Changed the options.${everywhere(n, "it changed")}`),
    /** What it does, when it shows, and the values behind both. */
    act: (part: Element, edit: PartEdit, what: string, done: string, inside: boolean, sure?: { name: string; text: string }) => {
      const go = () => run(part, edit, what, (n) => `${done}.${everywhere(n, "it changed")}`, { inside });
      if (sure) onConfirm({ ...sure, onDelete: go });
      else go();
    },
    field: (part: Element, name: string, value: SettingValue | null) => run(part, { do: "field", name, value }, `change ${name} of a list item`, () => `Changed ${name} of this item.`),
    stepItem: (part: Element, by: number) => {
      const name = label(part);
      const find = refind(part);
      run(part, { do: "step", by }, `move the ${name} in its list`, () => "Moved the item.", { then: find });
    },
    repeat: (parts: Element[]) => {
      const [first, ...more] = parts;
      const n = parts.length;
      run(first, { do: "repeat" }, n > 1 ? `make a list of ${n} parts` : `repeat the ${label(first)}`, () => (n > 1 ? `The ${n} parts are one list now. Its items are in the code above the component.` : `Repeated the ${label(first)} 3 times, as a list. Change each one here, or add and delete items.`), { more });
    },
    showOn: (part: Element, size: Size, shown: boolean, screens: AppScreens) => {
      const name = label(part);
      const verb = shown ? "Shown" : "Hidden";
      let nowhere = false;
      restyle(
        part,
        (own) => {
          const done = showAt(own, size, shown, screens);
          nowhere = "classes" in done && sizesOf(screens).every((s) => valueAt(done.classes, "display", typical(s), screens) === "hidden");
          return done;
        },
        `${shown ? "show" : "hide"} the ${name} on ${size.name}`,
        (n) =>
          nowhere
            ? `The ${name} is hidden on every size now. It's still in Layers.${everywhere(n, "it's hidden")}`
            : `${verb} on ${size.name}: the ${name}.${shown ? "" : " It's still in Layers."}${everywhere(n, `it's ${verb.toLowerCase()}`)}`,
      );
    },
    /** Off hides it on every size; on brings it back as it was. Done once the page shows it. */
    switchTo: async (part: Element, on: boolean, size: Size | undefined, screens: AppScreens) => {
      const name = label(part);
      const then = switchTo(ownClasses(part), on, size, screens);
      const width = part.ownerDocument.defaultView?.innerWidth ?? 0;
      const id = part.getAttribute(POINT_EDIT.attr);
      const find = refind(part, true, false);
      const done = "classes" in then ? showEarly(id ? instancesOf(id) : [part], on ? (valueAt(then.classes, "display", width, screens) ?? "revert") : "none") : () => {};
      await restyle(
        part,
        (own) => switchTo(own, on, size, screens),
        `${on ? "show" : "hide"} the ${name}`,
        (n) => `${on ? "Shown" : "Hidden"}: the ${name}.${on ? "" : " Click its eye in Layers to bring it back."}${everywhere(n, `it's ${on ? "shown" : "hidden"}`)}`,
      );
      // A slow page shows the new code a little later.
      for (const until = Date.now() + 2000; Date.now() < until; await new Promise((r) => setTimeout(r, 50))) {
        const now = find();
        if (!now || isOff(now, size, screens) !== on) break;
      }
      done();
    },
    /** One size gets the width and height another has. */
    sameSize: (part: Element, size: Size, as: Size, screens: AppScreens) => {
      const name = label(part);
      restyle(sizedOf(part), (own) => sameAs(own, size, as, screens), `give the ${name} one size on ${size.name} and ${as.name}`, (n) => `The ${name} is as big on ${size.name} as on ${as.name} now.${everywhere(n, "it changed")}`);
    },
    /** Its spacing, text or arrangement: `make` says which classes, from those it has when its turn comes. */
    look: (part: Element, make: Restyle, what: string, done: string, expect?: Expect) => {
      const name = label(part);
      restyle(part, make, `change the ${what} of the ${name}`, (n) => `Changed the ${what} of the ${name}${done}.${everywhere(n, "it changed")}`, expect && (async (now) => {
        const is = () => toHex(getComputedStyle(now() ?? part).getPropertyValue(expect.property));
        const wanted = toHex(expect.css);
        return !wanted || (await comes(() => is() === wanted)) ? undefined : `Something else sets it too, such as a style of its own, so it may not show.`;
      }));
    },
    /** Gives it the style another part had when that was copied. */
    paste: (part: Element, clip: Clip, screens: AppScreens) => {
      const name = label(part);
      restyle(part, (own) => pasteStyle(own, clip.classes, screens), `give the ${name} the style of ${clip.from}`, (n) => `The ${name} looks like ${clip.from} now.${everywhere(n, "it changed")}`, async (now) => {
        const left = () => unlike(clip.looks, looksOf(now() ?? part));
        // Looked at in another size it may well differ.
        if (part.ownerDocument.defaultView?.innerWidth !== clip.width || (await comes(() => !left().length))) return undefined;
        const [last, ...others] = left().reverse();
        return `Its ${[others.reverse().join(", "), last].filter(Boolean).join(" and ")} ${others.length ? "are" : "is"} set in another way, so ${others.length ? "they" : "that"} may differ.`;
      });
    },
    resize: (part: Element, { add, remove, label: size, why }: Resize) => {
      if (why) return say(`${why}.`);
      if (!add.length && !remove.length) return;
      const name = label(part);
      run(
        sizedOf(part),
        { do: "size", add, remove },
        `resize the ${name}`,
        (n) => `Resized the ${name}: ${size}.${everywhere(n, "it changed")}`,
      );
    },
  };
}
