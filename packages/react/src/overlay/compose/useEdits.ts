import { useRef, useState } from "react";
import type { ComposeEnd, Draft, PartEdit, WordsFound } from "@point-edit/core";
import { POINT_EDIT, can, runtimeConfig } from "../../config";
import { lastWrite, rememberWrite, undoLastWrite } from "../undoStack";
import { draftIdOf, draftRoots, instancesOf, queryTagged } from "../../inspect/componentInfo";
import { drawnBy } from "../../inspect/notes";
import { findWords } from "../../patch/words";
import { ask, pageBroke } from "../editing";
import { nameOf, taggedAt } from "./elements";
import { freeHolder } from "./free";
import { sizedOf, type Resize } from "./resize";
import type { Deletion } from "./DeleteDialog";

/**
 * Changes made right on the preview: delete, duplicate, retype, resize. Each
 * is written at once after the checks pass, and each can be undone. A delete
 * is confirmed first.
 */


/** Once the page shows the new code its tags are right again; until then another edit could hit the wrong line. */
function nextUpdate(el: Element) {
  let seen = false;
  const tagged = (n: Node) =>
    n instanceof Element && (n.matches(`[${POINT_EDIT.attr}]`) || n.querySelector(`[${POINT_EDIT.attr}]`));
  const observer = new MutationObserver((list) => {
    seen ||= list.some((m) => m.type === "attributes" || [...m.addedNodes, ...m.removedNodes].some(tagged));
  });
  for (const root of [document, ...draftRoots])
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: [POINT_EDIT.attr] });
  return async (wait: boolean) => {
    const until = Date.now() + 2000;
    while (wait && !seen && el.isConnected && Date.now() < until) await new Promise((r) => setTimeout(r, 30));
    if (wait) await new Promise((r) => setTimeout(r, 60));
    observer.disconnect();
  };
}

type Options = {
  endOf: (el: Element) => ComposeEnd | null;
  componentRoot: (el: Element) => Element;
  upsert: (draft: Draft) => void;
  onSelect: (el: Element) => void;
  say: (message: string) => void;
  /** Shows the warning that comes before every delete. */
  onConfirm: (deletion: Deletion) => void;
  onDraftGone: (id: string) => void;
  /** Typed over words a language file holds. */
  onWords: (found: WordsFound, typed: string) => void;
};

/** Its tag as the code has it, so an edit only goes to what the page shows. */
const tagOf = (el: Element) => drawnBy(el) ?? el.tagName.toLowerCase();

/** The component an element is the whole of, when the page (not a draft) uses it. */
function wholeComponent(end: ComposeEnd | null): { file: string; name: string } | null {
  if (!end || !("file" in end) || !end.component || !end.usage?.length) return null;
  return end.usage.some((u) => draftIdOf(u.file)) ? null : { file: end.file, name: end.component };
}

export function useEdits({ endOf, componentRoot, upsert, onSelect, say, onConfirm, onDraftGone, onWords }: Options) {
  /** The message that Undo goes with. */
  const [undoable, setUndoable] = useState<string | null>(null);
  // Writes go on the one list Cmd/Ctrl+Z works through, whatever made them.
  const remember = (applyId: string, what: string) =>
    rememberWrite({ applyId, what, endpoint: runtimeConfig().editEndpoint ?? "" });
  // One at a time, in order: each changes lines the next one counts on.
  const queue = useRef(Promise.resolve());
  const enqueue = (job: () => Promise<void>) => {
    queue.current = queue.current.then(job).catch((err: unknown) => say(err instanceof Error ? err.message : String(err)));
  };
  const show = (draft: Draft | undefined) => {
    if (draft) upsert(draft);
    else window.dispatchEvent(new Event("pe:written"));
  };

  /** Undone, and only waiting for the page to show it. */
  const settling = useRef(false);
  const undoNow = async () => {
    const updated = nextUpdate(document.body);
    const r = await undoLastWrite();
    if (!r) say("Nothing to undo.");
    else if (!r.ok) say(`Couldn't undo “${r.entry.what}”: ${r.error}`);
    else {
      const draft = r.response.updated as Draft | undefined;
      if (draft) upsert(draft);
      say(`Undone: ${r.entry.what}.`);
    }
    setUndoable(null);
    settling.current = true;
    await updated(Boolean(r?.ok));
    settling.current = false;
    return Boolean(r?.ok);
  };

  const run = (el: Element, edit: PartEdit, what: string, note: (copies: number) => string) =>
    enqueue(async () => {
      if (!el.isConnected) return say("That part was just redrawn. Select it again.");
      const end = endOf(el);
      if (!end) return say("That part has no source tag, so its code can't be changed.");
      const own = edit.do === "text" || edit.do === "size";
      const root = componentRoot(el);
      const owner = edit.do === "text" ? endOf(root) : null;
      // The same code can show up several times on the page.
      const shared = "file" in end && (own || !end.usage?.length);
      const copies = shared ? instancesOf(el.getAttribute(POINT_EDIT.attr) ?? "").length : 1;
      const parent = taggedAt(el.parentElement);
      const hadPage = queryTagged().length > 0;
      const updated = nextUpdate(el);
      const r = await ask({
        action: "part",
        target: end,
        tag: tagOf(el),
        owner: owner && "usage" in owner && owner.usage?.length ? owner : undefined,
        edit,
      });
      if (!r.ok || r.action !== "save") {
        await updated(false);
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
      const message = [note(copies), r.note].filter(Boolean).join(" ");
      say(message);
      setUndoable(message);
      show(r.updated);
      if (!r.updated && !draftIdOf(r.file)) {
        void pageBroke(hadPage).then((broke) => {
          if (broke && lastWrite()?.applyId === r.applyId)
            enqueue(async () => {
              // When it can't be, undoNow has said why.
              if (await undoNow()) say(`After that, ${broke}, so it was undone.`);
            });
        });
      }
      await updated(true);
    });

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

  const deleteDraft = (draft: Pick<Draft, "id" | "name">) =>
    enqueue(async () => {
      const r = await ask({ action: "part", target: { draftId: draft.id }, edit: { do: "delete" } });
      if (!r.ok || r.action !== "draft-deleted") return say(r.ok ? "Unexpected answer from the dev server." : r.error);
      onDraftGone(draft.id);
      remember(r.applyId, `delete the draft ${draft.name}`);
      const message = `Deleted the draft ${draft.name}.`;
      say(message);
      setUndoable(message);
    });

  return {
    undoable,
    canUndo: () => lastWrite() !== undefined,
    // With nothing left there's no need to wait for the page first.
    undo: () => (settling.current && !lastWrite() ? say("Nothing to undo.") : enqueue(async () => void (await undoNow()))),
    removeDraft: (draft: Pick<Draft, "id" | "name">) =>
      enqueue(async () => {
        const target = { draftId: draft.id };
        // Refused deletes say why straight away, before anything is asked.
        const look = await ask({ action: "part", target, edit: { do: "delete", look: true } });
        if (!look.ok) return say(look.error);
        onConfirm({
          name: `the draft ${draft.name}`,
          text: "This deletes the draft and its file in .point-edit/drafts.",
          onDelete: () => deleteDraft(draft),
        });
      }),
    remove: (part: Element) => {
      const component = wholeComponent(endOf(part));
      if (component) return removeComponent(part, component);
      const name = label(part);
      const held = freeHolder(part);
      enqueue(async () => {
        const target = part.isConnected ? endOf(held) : null;
        if (!target) return say("That part was just redrawn, or has no source tag. Select it again.");
        const r = await ask({ action: "part", target, tag: tagOf(held), edit: { do: "delete", look: true } });
        if (!r.ok) return say(r.error);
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
    resize: (part: Element, { add, remove, label: size }: Resize) => {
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
