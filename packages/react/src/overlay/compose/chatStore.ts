import { useSyncExternalStore } from "react";
import type { CodeCheck, ComposeLayout, ComposeLine, ComposePlace, ComposeResponse, ComposeSpot, Draft } from "@point-edit/core";
import { compose } from "./Compose";

/**
 * The conversation about a new component. It lives outside the canvas, so it
 * goes on while you look at the live page, and is still there after a reload.
 */

/** Around a component on the page, where you click next, or nowhere yet. */
export type Destination<At> = { at: At; position: ComposePlace["position"] } | "pick" | "draft";

/** The page as the AI is told about it. `at` finds the component a place refers to. */
export type Page<At> = { spots: ComposeSpot[]; at: (index: number) => At; on?: string; fileFor: (at: At) => string | undefined; layoutFor: (at: At, position: ComposePlace["position"]) => ComposeLayout | undefined };

type Chat<At> = {
  lines: ComposeLine[];
  /** Answers to offer under the AI's question. */
  replies: string[];
  busy: string | null;
  /** The last message got no answer; it can be sent again. */
  failed: string | null;
  /** Why a draft didn't pass. */
  checks?: CodeCheck[];
  /** A component file to keep the new one next to. */
  near?: string;
  draftId?: string;
  /** For the canvas to do: show what was drafted, changed or is to be placed. */
  todo: { draft: Draft; to?: Destination<At> } | null;
};

const KEY = "point-edit:chat";
// The canvas says what a place is; here it's only passed on.
let chat: Chat<any> | null = restore();
const listeners = new Set<() => void>();

function restore(): Chat<unknown> | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Partial<Chat<unknown>> | null;
    if (!saved || !Array.isArray(saved.lines)) return null;
    // Reloaded while it was working: the last message can be sent again.
    const cut = saved.lines.at(-1)?.role === "user";
    return {
      lines: saved.lines,
      replies: saved.replies ?? [],
      near: saved.near,
      draftId: saved.draftId,
      busy: null,
      failed: cut ? "The page reloaded before the answer came." : null,
      todo: null,
    };
  } catch {
    return null;
  }
}

function set(next: typeof chat) {
  chat = next;
  try {
    if (next) {
      const { lines, replies, near, draftId } = next;
      sessionStorage.setItem(KEY, JSON.stringify({ lines, replies, near, draftId }));
    } else sessionStorage.removeItem(KEY);
  } catch {
    // Blocked or full: it just won't survive a reload.
  }
  for (const l of listeners) l();
}

export const useChat = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => chat,
  );

export const openChat = (near?: string) => set({ lines: [], replies: [], busy: null, failed: null, near, todo: null });
export const closeChat = () => set(null);
export const chatDone = () => chat && set({ ...chat, todo: null });

/** Sends a message, or with no text the last one again. Then does what the AI decided. */
export async function sendLine<At>(text: string | null, page: Page<At>) {
  if (!chat || chat.busy) return;
  const lines = text === null ? chat.lines : [...chat.lines, { role: "user" as const, text: text.slice(0, 1000), on: page.on }];
  /** This conversation as it was last set here: anything else means it was closed or started over. */
  let mine: Chat<At> = { ...chat, lines, replies: [], busy: "Thinking…", failed: null, checks: undefined, todo: null };
  set(mine);
  const update = (change: Partial<Chat<At>>) => {
    if (chat !== mine) return false;
    mine = { ...mine, ...change };
    set(mine);
    return true;
  };
  const tell = (text: string, change: Partial<Chat<At>> = {}) =>
    update({ lines: [...mine.lines, { role: "assistant", text }], busy: null, ...change });

  const answer = await compose({ action: "chat", lines, spots: page.spots, draftId: mine.draftId });
  if (!answer.ok || answer.action !== "chat") return void update({ busy: null, failed: answer.ok ? "That didn't work." : answer.error });
  const { step } = answer;
  if (!step) return void tell(answer.say, { replies: answer.replies });

  const where = "place" in step ? step.place : undefined;
  const to: Destination<At> | undefined =
    typeof where === "object" ? { at: page.at(where.spot), position: where.position } : where;
  if (step.do !== "draft" && !mine.draftId) return void update({ busy: null, failed: "The draft is gone." });
  if (!tell(answer.say, { busy: step.do === "place" ? null : "Writing and checking it…" })) return;

  let r: ComposeResponse;
  if (step.do === "draft") {
    r = await compose({
      action: "draft",
      description: step.brief,
      name: step.name,
      near: (typeof to === "object" && page.fileFor(to.at)) || mine.near,
      details: lines.flatMap((l) => (l.role === "user" ? [l.text] : [])).join("\n"),
      layout: typeof to === "object" ? page.layoutFor(to.at, to.position) : undefined,
    });
  } else if (step.do === "revise") r = await compose({ action: "revise", draftId: mine.draftId!, request: step.request });
  else r = await compose({ action: "list" });

  if (!r.ok) return void tell(`That didn't work: ${r.error}`, { replies: ["Try again"], checks: r.checks });
  const draft = r.action === "list" ? r.drafts.find((d) => d.id === mine.draftId) : "draft" in r ? r.draft : undefined;
  if (!draft) return void tell("That draft isn't there any more.", { draftId: undefined });
  if (step.do === "place") return void update({ todo: { draft, to } });
  const said = step.do === "revise" ? "Changed" : "Drafted";
  // Closed while it was being written: the draft is kept, and shows up on the canvas.
  // One that wasn't approved is looked at first: it isn't placed on the page by itself.
  if (step.do === "draft" && draft.needsReview?.length)
    return void tell(`Drafted ${draft.name}, but it needs your review: ${draft.needsReview[0]}`, { draftId: draft.id, checks: draft.checks, todo: { draft, to: undefined } });
  tell(`${said} ${draft.name}: ${draft.summary}`, { draftId: draft.id, todo: { draft, to } });
}
