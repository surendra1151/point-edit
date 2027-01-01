import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { POINT_EDIT, can, runtimeConfig } from "../config";
import {
  childTarget,
  draftIdOf,
  componentChain,
  fileName,
  parsePeId,
  instancesOf,
  isOverlayNode,
  nearestSource,
  parentTarget,
  queryTagged,
  scopes,
  sourceOf,
  twinOf,
} from "../inspect/componentInfo";
import { isRedo, isTyping, onKeyDown } from "../inspect/events";
import { openInEditor } from "../inspect/openSource";
import { drawnBy, markNow, watchNotes, wholeOf } from "../inspect/notes";
import { readSaved, save } from "../inspect/storage";
import { PreviewBar, type Showing } from "./ViewSwitch";
import { onPageChange } from "../inspect/page";
import { cancelFrame, frame as nextFrame, isFrozen, setFrozen } from "../inspect/freeze";
import { buildComponentTree, type MapNode } from "../inspect/pageMap";
import { holdKeys } from "../inspect/shield";
import { originalOf, replacementFor } from "../inspect/twins";
import { answerFinding } from "../inspect/question";
import { diagnose, elementLabel, type Fix } from "../inspect/diagnose";
import { later } from "./later";
import { isCanvas } from "./describe";
import { hush, say } from "./useSpeech";
import type { OptionChange, Patch, PointEditEventType, WordsFound } from "@point-edit/core";
import { addedClasses, applyPatch } from "../patch/apply";
import { DETECTIVE_MODEL, describeOp, newChangeId, type ChangeRecord } from "../patch/changes";
import { CHANGED_IN_CODE, GONE_FROM_CODE } from "@point-edit/core";
import type { TextSpot } from "./LiveText";
import { catchUp, forgetWrite, isRemembered, lastWrite, redoLastWrite, rememberWrite, undoLastWrite, REDONE_EVENT, UNDONE_EVENT, type UndoneDetail, redraw } from "./undoStack";
import { asBefore, askForOptions, fitsOptions, measure, optionChangeOf, togetherWith } from "../patch/libraryOptions";
import {
  handoffPrompt,
  lookUp,
  peIdAt,
  planApply,
  sourceEditOf,
  undoApply,
  verifyApplied,
  waitForChecks,
  writeApply,
  styleIssueOf,
  styleLimitOf,
  writeIssueOf,
} from "../patch/applyToCode";
import {
  AGENT_LABELS,
  agentAvailable,
  autoAgent,
  clearRun,
  pollTasks,
  reportCheck,
  runAgent,
  setAutoAgent,
  shareTasks,
  stopAgent,
  taskOf,
  withdrawTask,
} from "../patch/agent";
import type { AgentName, AgentPollResponse, AgentRun } from "@point-edit/core";
import type { ApplyStage } from "./ChangesPanel";
import { buildContext } from "../patch/context";
import { ensureCss } from "../patch/css";
import ActionBar from "./ActionBar";
import { describe } from "./describe";
import Dock, { type DockTab, type Scope } from "./Dock";
import Highlighter from "./Highlighter";
import CommandBar, { type BarCommand } from "./CommandBar";
import type { CodeJob, CodeOffer } from "./CodeChangeCard";
import type { WordsJob } from "./WordsCard";
import { comesToShow } from "../patch/words";
import { editorWidth, unsavedEdit, type EditTarget } from "./editing";
import { usePageRoom } from "./pageRoom";

type Props = { onExit: () => void };

// The canvas (cards on a pan-and-zoom board) loads with Dev Mode's first frame.
const Canvas = later(() => import("./Canvas"));
// The warning and diff review for changes styling can't make; loads the first time one is needed.

const CodeChangeCard = later(() => import("./CodeChangeCard"));
// Shown once a change is previewed.
const PreviewCard = later(() => import("./PreviewCard"));
// Offered after a kept change, when other elements looked the same.
const LiveText = later(() => import("./LiveText"));
const TwinCard = later(() => import("./TwinCard"));
// Before words in a language file change.
const WordsCard = later(() => import("./WordsCard"));
// The code editor (CodeMirror) loads the first time you press Edit.
const CodeEditor = later(() => import("./CodeEditor"));
const ReviewDialog = later(() => import("./review/ReviewDialog"));
const VIEW_KEY = "pe:view";
const VIEWS: Record<string, Showing> = { preview: "preview", page: "select" };

type Selection = {
  el: Element;
  /** Every instance from the same JSX line, `el` included. */
  group: Element[];
  scope: Scope;
};

const ACTIVE_ATTR = "data-pe-active";
// The dock's width (Tailwind w-[360px]).
const DOCK_WIDTH = 360;

// While Dev Mode is on, the host page shows a crosshair. The overlay lives in a
// shadow root behind the [data-pe-overlay] host, so it keeps its own cursors.
const PAGE_STYLE = `html[${ACTIVE_ATTR}] body *:not([${POINT_EDIT.overlayAttr}]) { cursor: crosshair !important; }`;

/** The component one level up the chain: where this element's component is rendered. */
const VOICE_KEY = "point-edit:voice";
/** Lets the page follow along (see PointEditEventType). */
const emit = (type: PointEditEventType) => window.dispatchEvent(new CustomEvent("point-edit", { detail: { type } }));
/** A click on an icon means the icon, not the one path under the pointer. Charts keep their parts. */
const ICON_MAX = 48;
function wholeIcon(el: Element): Element {
  let svg = el instanceof SVGElement ? (el.ownerSVGElement ?? el) : null;
  while (svg instanceof SVGElement && svg.ownerSVGElement) svg = svg.ownerSVGElement;
  const box = svg?.getBoundingClientRect();
  return svg && box && box.width <= ICON_MAX && box.height <= ICON_MAX ? svg : el;
}
/** A question about the selection rather than a change request. */
const QUESTION =
  /^(why\b|what'?s wrong|what is wrong|how come|is (this|it|something) (broken|wrong|overflowing|clipped|hidden))/i;

/** A code change for the selected element, when the dev server can make one and the element has a source. */
function codeOfferFor(el: Element, request: string, note = ""): CodeOffer | null {
  const { source } = nearestSource(el);
  if (!source || !runtimeConfig().codeEndpoint || !can("code")) return null;
  return {
    request,
    note,
    file: source.file,
    line: source.line,
    column: source.column,
    component: source.component,
    target: source.component,
  };
}

function usedInOf(el: Element): ChangeRecord["usedIn"] {
  const chain = componentChain(el);
  const parent = chain[chain.length - 2];
  return parent ? { component: parent.component, file: parent.source.file, line: parent.source.line } : undefined;
}

/**
 * Other elements that had exactly the classes a changed element had, e.g. the
 * same button in a parent and in its children, one group per JSX line.
 */
function twinsOf(change: ChangeRecord): Element[][] {
  if (!change.own || !change.peId || !change.patch.ops.some((op) => op.op !== "setText")) return [];
  const on = change.applied.applied;
  change.applied.revert();
  const sample = instancesOf(change.peId)[change.instanceIndex];
  // A library gives all its buttons the same classes, so that says nothing.
  if (sample && drawnBy(sample)) {
    if (on) change.applied.reapply();
    return [];
  }
  const classes = sample?.getAttribute("class");
  const groups = new Map<string, Element[]>();
  if (classes) {
    for (const el of queryTagged()) {
      const id = el.getAttribute(POINT_EDIT.attr)!;
      if (id === change.peId || el.tagName !== sample.tagName || el.getAttribute("class") !== classes) continue;
      groups.set(id, [...(groups.get(id) ?? []), el]);
    }
  }
  if (on) change.applied.reapply();
  return [...groups.values()];
}

function groupOf(el: Element): Element[] {
  const source = sourceOf(el);
  if (!source) return [el];
  const all = instancesOf(source.id);
  return all.includes(el) ? all : [el];
}

/** Label for the selection, e.g. `ProjectCard · 2 of 6 · ProjectGrid.tsx:19` or `ProjectCard (all 6)`. */
function selectionLabel({ el, group, scope }: Selection): string {
  const { source, own } = nearestSource(el);
  if (!source) return describe(el);
  const where = `${fileName(source.file)}:${source.line}`;
  const library = drawnBy(el);
  const name = library ? `<${library}> in ${source.component}` : own ? source.component : `<${el.tagName.toLowerCase()}> in ${source.component}`;
  if (group.length < 2) return `${name} · ${where}`;
  return scope === "component"
    ? `${name} (all ${group.length}) · ${where}`
    : `${name} · ${group.indexOf(el) + 1} of ${group.length} · ${where}`;
}

/**
 * Dev Mode: the page as cards on a canvas, the inspector dock on the right.
 * C shows the live page, where the selection gets its action bar. While
 * active, page clicks select instead of navigating, so links, buttons and 3D controls don't fire.
 *
 * Rendered inside the shadow root set up by <PointEdit>.
 */
export default function PointEditOverlay({ onExit }: Props) {
  const [hovered, setHovered] = useState<Element | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [tab, setTab] = useState<DockTab>("inspect");
  const [announcement, setAnnouncement] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  /** A button that goes with the notice, such as Retry after the AI failed. */
  const [noticeAction, setNoticeAction] = useState<{ label: string; run: () => void } | null>(null);
  // Dev Mode opens where things are edited; C switches to the app as it is and back. The choice sticks.
  const [showing, setShowingState] = useState<Showing>(() => VIEWS[readSaved(VIEW_KEY) ?? ""] ?? "edit");
  const onCanvas = showing === "edit";
  const setShowing = useCallback((next: Showing) => {
    setShowingState(next);
    // Keys like the arrows are the app's again.
    if (next === "preview") setSelection(null);
    save(VIEW_KEY, { edit: "canvas", preview: "preview", select: "page" }[next]);
  }, []);
  const [adding, setAdding] = useState(false);
  const [mapQuery, setMapQuery] = useState("");
  const [focusSignal, setFocusSignal] = useState(0);
  const [frozen, setFrozenState] = useState(isFrozen);
  const [changes, setChanges] = useState<ChangeRecord[]>([]);
  const [showingBefore, setShowingBefore] = useState(false);
  const [thinking, setThinking] = useState<Element[] | null>(null);
  const [diagHover, setDiagHover] = useState<Element | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  /** The inspector was closed on the canvas. What's selected and open there stays, and picking something shows it again. */
  const [dockClosed, setDockClosed] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const canReview = Boolean(runtimeConfig().reviewEndpoint);
  const [codeOffer, setCodeOffer] = useState<CodeOffer | null>(null);
  // A plan from the canvas (placing or wiring a draft). Kept here so its Undo outlives the canvas.
  const [composeJob, setComposeJob] = useState<{ job: CodeJob; ids: string[]; written: boolean; key: number } | null>(null);
  const [draftsVersion, setDraftsVersion] = useState(0);
  /** Said in the command bar; the canvas's conversation takes it from there. */
  const [creating, setCreating] = useState<{ text: string; fresh?: boolean } | null>(null);
  const [chat, setChat] = useState<"open" | "busy" | null>(null);
  const [chatSlot, setChatSlot] = useState<HTMLElement | null>(null);
  const [settingsSlot, setSettingsSlot] = useState<HTMLElement | null>(null);
  const [widenSlot, setWidenSlot] = useState<HTMLElement | null>(null);
  // The code editor takes the dock's place. It follows the selection, and opens again on edits a reload interrupted.
  const [editing, setEditing] = useState<EditTarget | null>(unsavedEdit);
  /** Elements that looked like the one just changed: offered the same change. */
  const [twins, setTwins] = useState<{ change: ChangeRecord; groups: Element[][] } | null>(null);
  /** Words on the live page being typed over. */
  const [typing, setTyping] = useState<(TextSpot & { key: number }) | null>(null);
  const [applyState, setApplyState] = useState<ApplyStage>({ stage: "idle" });
  // Speak answers and preview summaries aloud. Off by default: no surprise audio.
  const [voiceOut, setVoiceOut] = useState(() => readSaved(VOICE_KEY) === "on");
  const voiceRef = useRef(voiceOut);
  voiceRef.current = voiceOut;
  const inFlight = useRef<AbortController | null>(null);
  const preview = changes.find((c) => c.status === "previewing") ?? null;
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const selected = selection?.el ?? null;
  const latest = useRef({ selection, changes });
  latest.current = { selection, changes };
  // A "Select …" button that unmounts never fires mouseleave, so drop its highlight on any reselect.
  useEffect(() => setDiagHover(null), [selected]);

  const select = useCallback((el: Element | null, opts: { group?: Element[]; scope?: Scope } = {}) => {
    if (!el) {
      setSelection(null);
      setHovered(null);
      setAnnouncement((now) => (now.startsWith("Selected ") ? "" : now));
      return;
    }
    setDockClosed(false);
    // Something new starts on the first tab; the others stay, for looking at one part after another.
    setTab((now) => (now === "changes" || now === "history" ? "inspect" : now));
    const group = opts.group && opts.group.includes(el) ? opts.group : groupOf(el);
    const next: Selection = { el, group, scope: opts.scope ?? "instance" };
    setSelection(next);
    const selected = `Selected ${selectionLabel(next)}`;
    setAnnouncement(selected);
    emit("select");
    // Without Tailwind, say up front when a style change here can only go to the editor.
    const { tailwind, applyEndpoint } = runtimeConfig();
    if (tailwind === false && applyEndpoint && can("code"))
      void styleLimitOf(el).then((why) => why && setAnnouncement((now) => (now === selected ? `${selected}. ${drawnBy(el) && runtimeConfig().codeEndpoint ? "A library draws it, so the AI writes style changes here with the component's own options." : `Style changes here go to your editor or agent: ${why}`}` : now)));
  }, []);

  const pickFromMap = useCallback(
    (node: MapNode, index?: number) => {
      const el = node.elements[index ?? 0];
      if (!el) return;
      // A repeated row means the component; a numbered instance means just that one.
      const scope: Scope = index === undefined && node.elements.length > 1 ? "component" : "instance";
      select(el, { group: node.elements, scope });
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    },
    [select],
  );

  // Elements a component library draws get their source from React's tree. The first look comes before anything here reads the page.
  useState(() => markNow(scopes()));
  useLayoutEffect(() => watchNotes(scopes), []);

  // Another page to look at, such as the one as a phone shows it: the selection and the changes on it go along.
  useEffect(
    () =>
      onPageChange(() => {
        const { selection: was } = latest.current;
        const twin = was && twinOf(was.el);
        const on = latest.current.changes.filter((c) => c.peId && c.applied.applied);
        [...on].reverse().forEach((c) => c.applied.revert());
        return () => {
          const el = twin?.() ?? null;
          if (was) setSelection(el && { el, group: groupOf(el), scope: was.scope });
          setHovered(null);
          if (!on.length) return;
          void ensureCss(on.flatMap((c) => addedClasses(c.patch)));
          const now = new Map(
            on.map((c) => {
              const all = instancesOf(c.peId!);
              return [c.id, applyPatch(c.patch, c.scope === "component" ? all : all.slice(c.instanceIndex, c.instanceIndex + 1))];
            }),
          );
          setChanges((list) => list.map((c) => (now.has(c.id) ? { ...c, applied: now.get(c.id)! } : c)));
        };
      }),
    [],
  );

  // Pointer capture. Events from inside the shadow root are retargeted to the
  // shadow host, which carries [data-pe-overlay], so isOverlayNode() skips them.
  const previewing = showing === "preview";
  useEffect(() => {
    // The app is only being used.
    if (previewing) return;
    document.documentElement.setAttribute(ACTIVE_ATTR, "");
    const style = document.createElement("style");
    style.textContent = PAGE_STYLE;
    style.setAttribute(POINT_EDIT.styleAttr, "");
    document.head.appendChild(style);

    let frame = 0;
    let pending: EventTarget | null = null;
    const onMove = (e: PointerEvent) => {
      pending = e.target;
      if (frame) return;
      frame = nextFrame(() => {
        frame = 0;
        const target = pending instanceof Element && !isOverlayNode(pending) ? wholeOf(wholeIcon(pending)) : null;
        setHovered((prev) => (prev === target ? prev : target));
      });
    };

    // Swallow page interactions so a click selects instead of navigating or dragging a 3D scene.
    const block = (e: Event) => {
      if (isOverlayNode(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onClick = (e: MouseEvent) => {
      if (isOverlayNode(e.target)) return;
      block(e);
      setTyping(null);
      // React may have used an element again since the last look.
      markNow(scopes());
      if (e.target instanceof Element) select(originalOf(wholeOf(wholeIcon(e.target)), document.elementsFromPoint(e.clientX, e.clientY)));
    };
    // The clicks before it selected the element; now its words can be typed over.
    const onDoubleClick = (e: MouseEvent) => {
      if (isOverlayNode(e.target)) return;
      block(e);
      if (!(e.target instanceof Element)) return;
      const el = originalOf(e.target, document.elementsFromPoint(e.clientX, e.clientY));
      setTyping({ el, x: e.clientX, y: e.clientY, key: Date.now() });
    };
    const onLeave = () => setHovered(null);

    const blocked = ["pointerdown", "pointerup", "mousedown", "mouseup"] as const;
    window.addEventListener("pointermove", onMove, { capture: true, passive: true });
    blocked.forEach((type) => window.addEventListener(type, block, { capture: true }));
    window.addEventListener("click", onClick, { capture: true });
    window.addEventListener("dblclick", onDoubleClick, { capture: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    const releaseKeys = holdKeys();

    return () => {
      cancelFrame(frame);
      releaseKeys();
      document.documentElement.removeAttribute(ACTIVE_ATTR);
      style.remove();
      window.removeEventListener("pointermove", onMove, { capture: true });
      blocked.forEach((type) => window.removeEventListener(type, block, { capture: true }));
      window.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("dblclick", onDoubleClick, { capture: true });
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [select, previewing]);

  const goToParent = useCallback(() => {
    const parent = selected && parentTarget(selected);
    if (parent) select(parent);
  }, [selected, select]);

  // Keyboard: Esc deselects, ↑/↓ walk the tree. (Shift+D is handled by <PointEdit>.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || !selected) return;
      if (e.key === "Escape") {
        e.preventDefault();
        select(null);
      } else if (!e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        goToParent();
      } else if (!e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        const child = childTarget(selected);
        if (child) select(child);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selected, select, goToParent]);

  // Drop a selection whose element was unmounted (route change, conditional render).
  useEffect(() => {
    if (!selected) return;
    let last = selected.getBoundingClientRect();
    const timer = window.setInterval(() => {
      if (selected.isConnected) {
        last = selected.getBoundingClientRect();
        return;
      }
      if (redraw.busy) return;
      // A saved change or a re-render can rebuild it: the same line's element takes its place.
      const id = nearestSource(selected).source?.id;
      const again = id ? replacementFor(selected, last, instancesOf(id)) : null;
      if (again) setSelection((s) => s && { ...s, el: again, group: groupOf(again) });
      else select(null);
    }, 500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, select]);

  // Code written above the element moves it to another line: its tag changes, so read it again.
  useEffect(() => {
    if (!selected) return;
    const observer = new MutationObserver(() => setSelection((s) => (s ? { ...s } : s)));
    observer.observe(selected, { attributes: true, attributeFilter: [POINT_EDIT.attr] });
    return () => observer.disconnect();
  }, [selected]);

  // The editor moves with the selection.
  const selectedSource = selected ? nearestSource(selected).source : null;
  const selectedId = selectedSource?.id;
  useEffect(() => {
    if (selectedSource) setEditing((now) => now && selectedSource);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);
  const onCodeSaved = useCallback((file: string) => {
    window.dispatchEvent(new Event("pe:written"));
    if (draftIdOf(file)) setDraftsVersion((v) => v + 1);
    emit("apply");
  }, []);
  const dockOpen = changesOpen || (selection !== null && !dockClosed);
  const sideWidth = editing ? editorWidth() : DOCK_WIDTH;
  // On the live page the code editor sits beside the page, which narrows to make room.
  usePageRoom(() => editorWidth() + 32, !!editing && !onCanvas);

  // Short messages in the toolbar (also read out by screen readers).
  const notify = useCallback((message: string, spoken = false, action: { label: string; run: () => void } | null = null) => {
    setNotice(message);
    setNoticeAction(action);
    setAnnouncement(message);
    if (spoken && voiceRef.current) say(message);
  }, []);

  const toggleVoice = useCallback(() => {
    const next = !voiceRef.current;
    voiceRef.current = next;
    setVoiceOut(next);
    save(VOICE_KEY, next ? "on" : "off");
    if (!next) hush();
    notify(next ? "Voice on: answers and previews are read aloud." : "Voice off.", true);
  }, [notify]);
  useEffect(() => {
    if (!notice) return;
    // One with a button stays a while, so there's time to use it.
    const timer = window.setTimeout(() => setNotice(null), noticeAction ? 30000 : 4000);
    return () => window.clearTimeout(timer);
  }, [notice, noticeAction]);

  const openSelected = useCallback(async () => {
    const source = selected ? nearestSource(selected).source : null;
    if (!source) return;
    const error = await openInEditor(source);
    notify(error ?? `Opened ${fileName(source.file)}:${source.line}`);
  }, [selected, notify]);

  const setStatus = useCallback((id: string, status: ChangeRecord["status"]) => {
    setChanges((list) => list.map((c) => (c.id === id ? { ...c, status } : c)));
  }, []);

  const discardPreview = useCallback(() => {
    const current = previewRef.current;
    if (!current) return;
    current.applied.revert();
    setStatus(current.id, "discarded");
    setShowingBefore(false);
    setAnnouncement("Preview discarded.");
  }, [setStatus]);

  const keepPreview = useCallback(() => {
    const current = previewRef.current;
    if (!current) return;
    const twins = twinsOf(current);
    setTwins(twins.length ? { change: current, groups: twins } : null);
    current.applied.reapply(); // In case "before" was showing.
    setStatus(current.id, "kept");
    emit("keep");
    setShowingBefore(false);
    notify(`Kept: ${current.patch.summary}`);
  }, [setStatus, notify]);

  /** The kept styling on every element that looked the same, so a parent and its children stay alike. */
  const updateTwins = useCallback(async () => {
    if (!twins) return;
    setTwins(null);
    const { request, patch, model } = twins.change;
    const ops = patch.ops.filter((op) => op.op !== "setText");
    const more: ChangeRecord[] = [];
    for (const group of twins.groups) {
      const scope: Scope = group.length > 1 ? "component" : "instance";
      const record = await recordFor(request, { ...patch, ops }, { el: group[0], group, scope }, model);
      more.push({ ...record, status: "kept" });
    }
    setChanges((list) => [...list, ...more]);
    notify(`Updated ${more.length} matching element${more.length === 1 ? "" : "s"} too.`);
  }, [twins, notify]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleBefore = useCallback(() => {
    const current = previewRef.current;
    if (!current) return;
    if (current.applied.applied) current.applied.revert();
    else current.applied.reapply();
    setShowingBefore(!current.applied.applied);
  }, []);

  const changesRef = useRef(changes);
  changesRef.current = changes;
  const undoChange = useCallback(
    (id: string) => {
      changesRef.current.find((c) => c.id === id)?.applied.revert();
      setStatus(id, "undone");
    },
    [setStatus],
  );

  /** Puts a patch on the page and describes it as a change. */
  const recordFor = useCallback(async (request: string, patch: Patch, sel: Selection, model: string): Promise<ChangeRecord> => {
    const targets = sel.scope === "component" ? sel.group : [sel.el];
    const label = selectionLabel(sel).split(" · ");
    const { source, own } = nearestSource(sel.el);
    const missingCss = await ensureCss(addedClasses(patch));

    // How the element looks in the code now, so an edit made elsewhere before Apply is noticed.
    const looked =
      source && own
        ? await lookUp([{ id: "look", file: source.file, line: source.line, column: source.column }])
        : null;
    // Publish the visible edit and its undo record together, after the asynchronous source lookup.
    const applied = applyPatch(patch, targets);
    const look = looked?.ok && looked.action === "look" && looked.looks[0]?.status === "same" ? looked.looks[0].look : undefined;
    return {
      id: newChangeId(),
      request,
      patch,
      target: label.length === 3 ? `${label[0]} (${label[1]})` : label[0],
      file: source?.file,
      line: source?.line,
      column: source?.column,
      peId: source?.id,
      look,
      own,
      instances: sel.group.length,
      instanceIndex: Math.max(0, sel.group.indexOf(sel.el)),
      tag: sel.el.tagName.toLowerCase(),
      usedIn: usedInOf(sel.el),
      component: source?.component,
      kind: "change",
      scope: sel.scope,
      status: "previewing" as const,
      applied,
      missingCss,
      model,
      at: Date.now(),
    };
  }, []);

  const asWritten = useCallback((peId: string, read: () => string) => {
    const on = changesRef.current.filter((c) => c.peId === peId && c.applied.applied && c.patch.ops.some((op) => op.op === "setText"));
    [...on].reverse().forEach((c) => c.applied.revert());
    const text = read();
    on.forEach((c) => c.applied.reapply());
    return text;
  }, []);

  /** Text typed on the page, newest last, each with the newest write at the time, so Cmd/Ctrl+Z goes in order. */
  const typed = useRef<{ id: string; after?: string }[]>([]);
  const undoTyped = useCallback(() => {
    const last = typed.current.filter((t) => changesRef.current.some((c) => c.id === t.id && c.status === "kept")).pop();
    if (!last || last.after !== lastWrite()?.applyId) return false;
    undoChange(last.id);
    notify("Undone: the text change.");
    return true;
  }, [undoChange, notify]);

  /** Words typed over on the live page: what was typed is the decision, so it's kept at once. */
  const retype = useCallback(
    async (el: Element, text: string | null, scope: Scope = "instance") => {
      setTyping(null);
      if (text === null) return;
      if (!text) return notify("The text can't be empty, so nothing changed.");
      if (previewRef.current?.patch.ops.some((op) => op.op === "setText")) discardPreview();
      const patch: Patch = { summary: `Text: “${text}”`, note: "", ops: [{ op: "setText", text }] };
      const record = await recordFor(`Change the text to “${text}”`, patch, { el, group: groupOf(el), scope }, "typed");
      typed.current.push({ id: record.id, after: lastWrite()?.applyId });
      setChanges((list) => [...list, { ...record, status: "kept" }]);
      emit("keep");
      const n = record.instances;
      // The code has these words once for every copy, so changing one alone can't be written.
      if (scope === "instance" && n > 1)
        notify(`Kept on this one only. All ${n} share this text in your code, so it can't be written for one alone.`, false, {
          label: `Change all ${n}`,
          run: () => {
            undoChange(record.id);
            void retype(el, text, "component");
          },
        });
      else notify(`Kept: ${patch.summary}`, false, { label: "Undo", run: () => undoChange(record.id) });
    },
    [recordFor, discardPreview, undoChange, notify],
  );

  const undoWrite = useCallback(
    (redo = false) => {
      const verb = redo ? "redo" : "undo";
      void (redo ? redoLastWrite() : undoLastWrite()).then((r) =>
        notify(
          !r
            ? `Nothing to ${verb}.`
            : r.ok
              ? `${redo ? "Done again" : "Undone"}: ${r.entry.what}.`
              : `Couldn't ${verb} “${r.entry.what}”: ${r.error}`,
        ),
      );
    },
    [notify],
  );

  /** Typed over words that a language file holds: shown first, then written there. */
  const [wordsJob, setWordsJob] = useState<WordsJob | null>(null);
  const openWords = useCallback((found: WordsFound, text: string) => {
    setTyping(null);
    setWordsJob({ found, typed: text });
  }, []);

  const refuseText = useCallback(
    (why: string, el: Element) => {
      setTyping(null);
      const { source } = nearestSource(el);
      const open = async () => notify((await openInEditor(source!)) ?? `Opened ${fileName(source!.file)}:${source!.line}`);
      notify(why, false, source && can("code") ? { label: "Open in editor", run: () => void open() } : null);
    },
    [notify],
  );

  /** Applies a patch as a preview on the selection: keep, compare or discard it. */
  const startPreview = useCallback(async (request: string, patch: Patch, sel: Selection, model: string) => {
    const record = await recordFor(request, patch, sel, model);
    setTwins(null);
    setChanges((list) => [...list, record]);
    setShowingBefore(false);
    setAnnouncement(`Preview: ${patch.summary}. K to keep, B for before and after, X to discard.`);
    if (voiceRef.current) say(patch.summary);
    emit("preview");
    const issue = await styleIssueOf(record);
    if (issue) setChanges((list) => list.map((c) => (c.id === record.id ? { ...c, writeIssue: issue } : c)));
  }, []);

  /** A change only code can make, in a draft: the AI rewrites the draft itself (your files don't change). */
  const reviseDraft = useCallback(
    (el: Element, request: string) => {
      const { source } = nearestSource(el);
      const draftId = draftIdOf(source?.file);
      if (!draftId || !source) return false;
      notify("Rewriting the draft…");
      const where = `the <${el.tagName.toLowerCase()}> on line ${source.line}`;
      void import("./compose/Compose")
        .then((m) => m.compose({ action: "revise", draftId, request: `On ${where}: ${request}` }))
        .then((r) => {
          notify(r.ok ? "Updated the draft." : r.error, true);
          if (r.ok) setDraftsVersion((v) => v + 1);
        });
      return true;
    },
    [notify],
  );

  const askAI = useCallback(
    async (request: string, sel: Selection | null = selection, again = false) => {
      if (!sel) return;
      if (isCanvas(sel.el)) {
        notify("The AI can't change what a canvas draws. Select its container (↑) to resize or move it, or use /agent.", true);
        return;
      }
      discardPreview();
      const targets = sel.scope === "component" ? sel.group : [sel.el];
      const context = buildContext(sel.el, request, sel.scope, sel.group.length);

      inFlight.current?.abort();
      const controller = new AbortController();
      inFlight.current = controller;
      setThinking(targets);
      setAnnouncement("Thinking…");

      // Checking the AI's answer takes a library nothing else here needs.
      const { requestPatch } = await import("../patch/request");
      const result = await requestPatch(context, controller.signal, again);
      if (controller.signal.aborted) return;
      inFlight.current = null;
      setThinking(null);
      if (!result.ok) {
        // The request and selection are kept, so trying again is one click.
        notify(result.error, true, { label: "Retry", run: () => void askAIRef.current(request, sel) });
        return;
      }
      if (result.patch.ops.length === 0) {
        // Styling can't do it (new elements, state or behaviour): change the code; the diff is shown before writing.
        const offer = result.patch.note ? codeOfferFor(sel.el, request, result.patch.note) : null;
        if (reviseDraft(sel.el, request)) return;
        if (offer) {
          setCodeOffer(offer);
          if (voiceRef.current) say("That needs a code change. Writing it now; you'll see the diff first.");
        } else notify(result.patch.note || "The AI suggested no change for that.", true);
        return;
      }
      await startPreview(request, result.patch, sel, result.model);
    },
    [selection, discardPreview, notify, startPreview],
  );
  const askAIRef = useRef(askAI);
  askAIRef.current = askAI;

  /** A CSS Detective fix: a ready patch previews at once; an AI fix asks the AI about its target. */
  const runFix = useCallback(
    (fix: Fix) => {
      if (!selection) return;
      const sel: Selection =
        fix.target === selection.el ? selection : { el: fix.target, group: groupOf(fix.target), scope: "instance" };
      if (sel !== selection) select(fix.target);
      if (fix.kind === "ai") {
        void askAI(fix.prompt, sel);
      } else {
        discardPreview();
        void startPreview(fix.label, fix.patch, sel, DETECTIVE_MODEL);
      }
    },
    [selection, select, askAI, discardPreview, startPreview],
  );

  const retry = useCallback(() => {
    const current = previewRef.current;
    if (current) void askAI(current.request, undefined, true);
  }, [askAI]);

  // Preview keys: K keep, B before/after, X discard (not while typing).
  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "k") keepPreview();
      else if (key === "b") toggleBefore();
      else if (key === "x") discardPreview();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview, keepPreview, toggleBefore, discardPreview]);

  // Leaving Dev Mode drops an undecided preview and cancels a pending request; kept changes stay.
  useEffect(
    () => () => {
      inFlight.current?.abort();
      previewRef.current?.applied.revert();
    },
    [],
  );

  useEffect(() => {
    if (tab === "diagnose" && selection) emit("diagnose");
  }, [tab, selection]);

  const toggleFreeze = useCallback(() => {
    const next = !isFrozen();
    setFrozen(next);
    setFrozenState(next);
    notify(next ? "Page frozen: animations, transitions, frame loops and videos are paused. F resumes." : "Page unfrozen.");
  }, [notify]);

  // C switches between editing and the running app (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== "c") return;
      e.preventDefault();
      setShowing(onCanvas ? "preview" : "edit");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCanvas, setShowing]);

  // F toggles Freeze (not while typing).
  useEffect(() => {
    if (previewing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "f") return;
      e.preventDefault();
      toggleFreeze();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [toggleFreeze, previewing]);

  /** "Why is this overflowing?": a question about the selection runs the CSS Detective and answers in one line. */
  const answer = useCallback(
    (sel: Selection, question: string) => {
      setTab("diagnose");
      const issues = diagnose(sel.el).findings.filter((f) => f.severity !== "info");
      const top = answerFinding(question, issues);
      if (!top) {
        notify(`No matching cause found in the current CSS for ${elementLabel(sel.el).split(" · ")[0]}.`, true);
        return;
      }
      const reason = top.detail.split(/(?<=\.)\s/)[0];
      const more = issues.length > 1 ? ` ${issues.length - 1} more in Problems.` : "";
      notify(`${top.title}. ${reason}${more}`, true);
    },
    [notify],
  );

  const prompt = useCallback(
    (text: string) => {
      if (selection && QUESTION.test(text.trim())) answer(selection, text);
      else void askAI(text);
    },
    [selection, answer, askAI],
  );

  const create = useCallback(
    (text: string, fresh?: boolean) => {
      if (!runtimeConfig().composeEndpoint) return notify("That needs the dev server with AI on.");
      setShowing("edit");
      setCreating({ text, fresh });
    },
    [notify, setShowing],
  );

  // Leaving Dev Mode always unfreezes the page.
  useEffect(() => () => setFrozen(false), []);

  // Cmd/Ctrl+K focuses the command bar, from anywhere on the page.
  useEffect(() => {
    if (previewing) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setFocusSignal((n) => n + 1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [previewing]);

  // Component names for `/go`, refreshed whenever the bar is focused or the selection changes.
  const componentNames = useMemo(() => {
    const names = new Set<string>();
    const visit = (nodes: MapNode[]) =>
      nodes.forEach((n) => {
        names.add(n.label);
        visit(n.children);
      });
    visit(buildComponentTree());
    return Array.from(names).sort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSignal, selection]);

  const goToComponent = useCallback(
    (name: string) => {
      const wanted = name.trim().toLowerCase();
      let found: MapNode | null = null;
      const visit = (nodes: MapNode[]) => {
        for (const n of nodes) {
          if (found) return;
          if (n.label.toLowerCase() === wanted) found = n;
          else visit(n.children);
        }
      };
      const tree = buildComponentTree();
      visit(tree);
      if (!found) {
        // Fall back to a partial match: "card" finds ProjectCard.
        const partial = (nodes: MapNode[]): MapNode | null => {
          for (const n of nodes) {
            if (n.label.toLowerCase().includes(wanted)) return n;
            const inner = partial(n.children);
            if (inner) return inner;
          }
          return null;
        };
        found = partial(tree);
      }
      if (found) pickFromMap(found);
      else notify(`No component named "${name}" on this page.`);
    },
    [pickFromMap, notify],
  );

  // ── Apply to code and Send to editor ───────────────────────────────────

  const openChanges = useCallback(() => {
    setTab("changes");
    setChangesOpen(true);
  }, []);

  const patchChanges = useCallback((update: (c: ChangeRecord) => Partial<ChangeRecord> | null) => {
    setChanges((list) =>
      list.map((c) => {
        const next = update(c);
        return next ? { ...c, ...next } : c;
      }),
    );
  }, []);

  // While changes are kept, notice when their elements are edited in the code from elsewhere:
  // an editor, a coding agent, git. Lines added above one only move it; that's followed quietly.
  const watchedKey = changes
    .filter((c) => c.status === "kept" && c.look)
    .map((c) => c.id)
    .join();
  useEffect(() => {
    if (!watchedKey) return;
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const watched = changesRef.current.filter((c) => c.status === "kept" && c.look && c.file && c.line && c.column);
        if (!watched.length) return;
        const result = await lookUp(
          watched.map((c) => ({ id: c.id, file: c.file!, line: c.line!, column: c.column!, expect: c.look })),
        );
        if (stopped || !result.ok || result.action !== "look") return;
        const updates = new Map<string, Partial<ChangeRecord>>();
        const newly: ChangeRecord[] = [];
        const stale = (c: ChangeRecord) => (c.writeIssue === CHANGED_IN_CODE || c.writeIssue === GONE_FROM_CODE ? { writeIssue: undefined } : {});
        for (const l of result.looks) {
          const c = watched.find((w) => w.id === l.id);
          if (!c || l.status === "unreadable") continue;
          if (l.status === "same") {
            if (c.codeChanged) updates.set(c.id, { codeChanged: undefined, ...stale(c) });
          } else if (l.status === "moved") {
            updates.set(c.id, { line: l.line, column: l.column, peId: peIdAt(c, l.line!, l.column!), codeChanged: undefined, ...stale(c) });
          } else {
            const now = l.look ?? null;
            if (c.codeChanged?.now === now) continue;
            if (!c.codeChanged) newly.push(c);
            updates.set(c.id, { codeChanged: { now, line: l.line, column: l.column } });
          }
        }
        if (updates.size) patchChanges((c) => updates.get(c.id) ?? null);
        if (newly.length) {
          const gone = updates.get(newly[0].id)?.codeChanged?.now === null;
          notify(
            newly.length === 1
              ? `"${newly[0].patch.summary}": that part ${gone ? "is no longer in" : "changed in"} your code since you kept it. See /changes.`
              : `${newly.length} kept changes: their parts changed in your code. See /changes.`,
          );
        }
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [watchedKey, patchChanges, notify]);

  /** Takes the code as it is now as the change's starting point. The diff at Apply shows the result. */
  const rebaseChange = useCallback(
    (change: ChangeRecord) => {
      const moved = change.codeChanged;
      if (!moved?.now) return;
      const line = moved.line ?? change.line!;
      const column = moved.column ?? change.column!;
      patchChanges((c) =>
        c.id === change.id
          ? { look: moved.now!, line, column, peId: peIdAt(c, line, column), codeChanged: undefined, writeIssue: undefined }
          : null,
      );
      notify(`"${change.patch.summary}" will go on top of the new code. Apply to code shows the diff first.`);
    },
    [patchChanges, notify],
  );

  // An agent the dev server started: how it's going, then what it changed until that's been seen.
  const [installed, setInstalled] = useState<AgentName[]>();
  const [agentRun, setAgentRun] = useState<AgentRun>();
  const [auto, setAuto] = useState(autoAgent);
  const runRef = useRef<AgentRun | undefined>(undefined);
  /** Runs closed here; an answer already on its way may still hold one. */
  const closedRuns = useRef(new Set<string>());
  const noteRun = useCallback(
    (result: AgentPollResponse) => {
      if (!result.ok) return;
      setInstalled(result.agents);
      const run = result.run && !closedRuns.current.has(result.run.id) ? result.run : undefined;
      const was = runRef.current;
      runRef.current = run;
      setAgentRun(run);
      if (!run || run.state === "running") return;
      if (run.applyId && !isRemembered(run.applyId))
        rememberWrite({ applyId: run.applyId, what: `what ${AGENT_LABELS[run.agent]} changed`, endpoint: runtimeConfig().applyEndpoint ?? "" });
      if (was?.id === run.id && was.state === "running")
        notify(
          run.state !== "done"
            ? (run.error ?? `${AGENT_LABELS[run.agent]} didn't finish.`)
            : run.files.length
              ? `${AGENT_LABELS[run.agent]} changed ${run.files.length} file${run.files.length === 1 ? "" : "s"}. Changes shows the diff.`
              : `${AGENT_LABELS[run.agent]} changed nothing.`,
        );
    },
    [notify],
  );
  /** Seen or undone. With an applyId, only the run that made that write. */
  const closeRun = useCallback((applyId?: string) => {
    const run = runRef.current;
    if (!run || (applyId && run.applyId !== applyId)) return;
    closedRuns.current.add(run.id);
    runRef.current = undefined;
    setAgentRun(undefined);
    void clearRun();
  }, []);
  // A run goes on while the page reloads (its own edits can cause that).
  useEffect(() => {
    if (agentAvailable()) void pollTasks().then(noteRun);
  }, [noteRun]);

  const startAgent = useCallback(
    async (agent: AgentName, ids: string[]) => {
      const result = await runAgent(agent, ids);
      if (!result.ok) {
        notify(result.error);
        return false;
      }
      noteRun(result);
      patchChanges((c) => (ids.includes(c.id) ? { agent: { status: "working" } } : null));
      notify(`${AGENT_LABELS[agent]} is on it. Changes shows what it's doing.`);
      return true;
    },
    [notify, noteRun, patchChanges],
  );
  const chooseAuto = useCallback((agent: AgentName | null) => {
    setAutoAgent(agent);
    setAuto(agent);
  }, []);

  // Undone with Cmd/Ctrl+Z: those changes are back to being undone, and the Apply result closes.
  useEffect(() => {
    const onUndone = (e: Event) => {
      const { applyId } = (e as CustomEvent<UndoneDetail>).detail;
      closeRun(applyId);
      if (!changesRef.current.some((c) => c.applyId === applyId)) return;
      patchChanges((c) => (c.applyId === applyId ? { status: "undone" } : null));
      setApplyState((s) => (s.stage === "done" && s.applyId === applyId ? { stage: "idle" } : s));
    };
    const onRedone = (e: Event) => {
      const { applyId } = (e as CustomEvent<UndoneDetail>).detail;
      patchChanges((c) => (c.applyId === applyId && c.status === "undone" ? { status: "applied" } : null));
    };
    // The page loaded anew before the answer came.
    void catchUp().then((heard) => heard && patchChanges((c) => (c.applyId === heard.applyId && (c.status === "undone" || c.status === "applied") ? { status: heard.state } : null)));
    window.addEventListener(UNDONE_EVENT, onUndone);
    window.addEventListener(REDONE_EVENT, onRedone);
    return () => {
      window.removeEventListener(UNDONE_EVENT, onUndone);
      window.removeEventListener(REDONE_EVENT, onRedone);
    };
  }, [patchChanges, closeRun]);

  // Selecting in the app: Cmd/Ctrl+Z undoes the newest write, whatever made it; Delete and Cmd/Ctrl+D
  // say where they work instead of doing nothing. (The canvas has its own keys.)
  useEffect(() => {
    if (showing !== "select") return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.altKey || e.repeat) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && !e.shiftKey && key === "z") {
        if (previewRef.current) return; // A preview has its own Discard (X).
        e.preventDefault();
        if (undoTyped()) return;
        undoWrite();
      } else if (isRedo(e)) {
        e.preventDefault();
        undoWrite(true);
      } else if (selected && ((mod && !e.shiftKey && key === "d") || (!mod && (key === "delete" || key === "backspace")))) {
        e.preventDefault();
        notify(
          `To ${key === "d" ? "duplicate" : "delete"} a part, switch to Edit at the top, select it there and press ${key === "d" ? "Cmd/Ctrl+D" : "Delete"}.`,
        );
      }
    };
    return onKeyDown(onKey);
  }, [showing, selected, notify, undoTyped, undoWrite]);

  const keptWritable = changes.filter((c) => c.status === "kept" && !c.writeIssue && writeIssueOf(c) === null).length;

  /** Style changes to a library's component: the AI writes them with its own options, and the page is measured after. */
  const [optionsJob, setOptionsJob] = useState<{ key: string; job: CodeJob; ids: string[] } | null>(null);
  const writeWithOptions = useCallback(
    (change: ChangeRecord, earlier?: { changes: ChangeRecord[]; options: OptionChange }) => {
      const changes = earlier?.changes ?? togetherWith(change, changesRef.current);
      const options = earlier?.options ?? optionChangeOf(changes);
      if (!options) return notify("This element isn't on the page right now. Show it, then try again.");
      const ids = changes.map((c) => c.id);
      setOptionsJob({
        key: `${change.id}:${options.tried ? Date.now() : 0}`,
        ids,
        job: {
          file: change.file!,
          run: () => askForOptions(change, options),
          preview: {
            off: () => [...changes].reverse().forEach((c) => c.applied.revert()),
            on: () => changes.forEach((c) => c.applied.reapply()),
          },
          measure: () => measure(change, options),
          again: (diff, showed) => {
            setOptionsJob(null);
            void asBefore(change, options).then(() => {
              changes.forEach((c) => c.applied.reapply());
              patchChanges((c) => (ids.includes(c.id) ? { status: "kept", applyId: undefined, verified: undefined } : null));
              writeAgainRef.current(change, { changes, options: { ...options, tried: { diff, showed } } });
            });
          },
        },
      });
    },
    [notify, patchChanges],
  );
  const writeAgainRef = useRef(writeWithOptions);
  writeAgainRef.current = writeWithOptions;

  const noneExact = () =>
    changesRef.current.some((c) => c.status === "kept" && fitsOptions(c))
      ? "These can't be written exactly. Choose Write with AI on the change itself."
      : "None of these can be written exactly. Use Send to editor.";

  /** Step 1: ask the dev server for the diffs. Nothing is written yet. */
  const planChanges = useCallback(async () => {
    const kept = changesRef.current.filter((c) => c.status === "kept");
    if (kept.length === 0) {
      notify("Keep a change first, then apply it to your code.");
      return;
    }
    const issues = new Map(kept.map((c) => [c.id, c.writeIssue ?? writeIssueOf(c)]));
    patchChanges((c) => (issues.get(c.id) ? { writeIssue: issues.get(c.id)! } : null));
    const writable = kept.filter((c) => !issues.get(c.id));
    if (writable.length === 0) {
      notify(noneExact());
      return;
    }
    setApplyState({ stage: "busy", label: "Preparing the diff…" });
    const result = await planApply(writable.map(sourceEditOf));
    if (!result.ok || result.action !== "plan") {
      setApplyState({ stage: "idle" });
      notify(result.ok ? "Unexpected answer from the dev server." : result.error);
      return;
    }
    const failed = new Map(result.outcomes.flatMap((o) => (o.ok ? [] : [[o.id, o.reason] as const])));
    patchChanges((c) => (failed.has(c.id) ? { writeIssue: failed.get(c.id)! } : null));
    const ids = result.outcomes.filter((o) => o.ok).map((o) => o.id);
    if (result.files.length === 0 || ids.length === 0) {
      setApplyState({ stage: "idle" });
      notify(failed.size ? noneExact() : "The source already matches.");
      return;
    }
    setApplyState({ stage: "review", plan: result, ids });
  }, [patchChanges, notify]);

  /** Step 2: write the reviewed plan, then check the reloaded page shows it. */
  const writeChanges = useCallback(async () => {
    if (applyState.stage !== "review") return;
    const { plan, ids } = applyState;
    const targets = changesRef.current.filter((c) => ids.includes(c.id));
    // Take the previews off first, so what the page shows after the reload comes from source.
    targets.forEach((c) => c.applied.revert());
    setApplyState({ stage: "busy", label: "Writing and waiting for the page to reload…" });
    const result = await writeApply(plan.planId);
    if (!result.ok || result.action !== "write") {
      targets.forEach((c) => c.applied.reapply());
      setApplyState({ stage: "idle" });
      notify(result.ok ? "Unexpected answer from the dev server." : result.error);
      return;
    }
    patchChanges((c) => (ids.includes(c.id) ? { status: "applied", applyId: result.applyId } : null));
    rememberWrite({
      applyId: result.applyId,
      what: `apply ${ids.length} change${ids.length === 1 ? "" : "s"} to ${result.files.map((f) => f.split("/").pop()).join(", ")}`,
      endpoint: runtimeConfig().applyEndpoint ?? "",
    });
    emit("apply");
    if (result.files.some((f) => draftIdOf(f))) setDraftsVersion((v) => v + 1);
    const verified = await verifyApplied(targets);
    patchChanges((c) => (verified.has(c.id) ? { verified: verified.get(c.id)! } : null));
    const count = [...verified.values()].filter(Boolean).length;
    if (count) emit("verified");
    setApplyState({ stage: "done", applyId: result.applyId, files: result.files, ids, verified: count });
    notify(
      `Wrote ${result.files.length} file${result.files.length === 1 ? "" : "s"}; the page shows ${count} of ${ids.length} changes.`,
    );
  }, [applyState, patchChanges, notify]);

  const undoApplied = useCallback(
    async (applyId: string) => {
      setApplyState({ stage: "busy", label: "Restoring the files…" });
      const result = await undoApply(applyId);
      if (result.ok || !result.again) forgetWrite(applyId);
      if (!result.ok || result.action !== "undo") {
        setApplyState({ stage: "idle" });
        notify(result.ok ? "Unexpected answer from the dev server." : result.error);
        return;
      }
      patchChanges((c) => (c.applyId === applyId ? { status: "undone" } : null));
      closeRun(applyId);
      if (result.files.some((f) => draftIdOf(f))) setDraftsVersion((v) => v + 1);
      setApplyState({ stage: "idle" });
      notify(`Restored ${result.files.join(", ")}.`);
    },
    [patchChanges, notify, closeRun],
  );

  /** Copies a prompt for every kept change and opens the first one's file in the editor. */
  const sendChanges = useCallback(async () => {
    const kept = changesRef.current.filter((c) => c.status === "kept");
    if (kept.length === 0) {
      notify("Keep a change first, then send it to your editor.");
      return;
    }
    const prompt = handoffPrompt(kept);
    const copied = await navigator.clipboard?.writeText(prompt).then(
      () => true,
      () => false,
    );
    emit("send");
    const first = kept.find((c) => c.peId);
    const source = first?.peId ? parsePeId(first.peId) : null;
    const error = source ? await openInEditor(source) : null;
    notify(
      copied
        ? `Copied a prompt for ${kept.length} change${kept.length === 1 ? "" : "s"}. Paste it into your coding agent.${error ? "" : source ? ` Opened ${fileName(source.file)}.` : ""}`
        : "Couldn't copy to the clipboard. The browser may need the page focused.",
    );
  }, [notify]);

  // ── Send to agent (MCP) ────────────────────────────────────────────────

  /** Shares every kept change with coding agents. Previews come off the page, so what shows next comes from source. */
  const sendToAgent = useCallback(async () => {
    const kept = changesRef.current.filter((c) => c.status === "kept");
    if (kept.length === 0) {
      notify("Keep a change first, then send it to your agent.");
      return;
    }
    const result = await shareTasks(kept.map((c) => taskOf(c)));
    if (!result.ok) {
      notify(result.error);
      return;
    }
    kept.forEach((c) => c.applied.revert());
    const ids = new Set(kept.map((c) => c.id));
    patchChanges((c) => (ids.has(c.id) ? { status: "sent", agent: { status: "pending" } } : null));
    emit("send");
    if (auto && installed?.includes(auto)) {
      await startAgent(auto, [...ids]);
      return;
    }
    notify(
      `Sent ${kept.length} change${kept.length === 1 ? "" : "s"} to your agent. ${installed?.length ? "Start one in Changes, or ask your own" : "Ask it"} to "apply the Point-and-Edit changes".`,
    );
  }, [patchChanges, notify, auto, installed, startAgent]);

  const withdrawChange = useCallback(
    async (change: ChangeRecord) => {
      await withdrawTask(change.id);
      notify("Taken back. Your agent won't get it.");
      if (change.kind === "request") {
        patchChanges((c) => (c.id === change.id ? { status: "discarded", agent: undefined } : null));
        return;
      }
      change.applied.reapply();
      patchChanges((c) => (c.id === change.id ? { status: "kept", agent: undefined } : null));
    },
    [patchChanges, notify],
  );

  /** "/agent make this a modal": a free-form request about the selection, for changes a patch can't make. */
  const askAgent = useCallback(
    async (request: string) => {
      if (!selection) return;
      const { source, own } = nearestSource(selection.el);
      const context = buildContext(selection.el, request, selection.scope, selection.group.length);
      const label = selectionLabel(selection).split(" · ");
      const record: ChangeRecord = {
        id: newChangeId(),
        kind: "request",
        request,
        patch: { summary: request, ops: [], note: "" },
        target: label.length === 3 ? `${label[0]} (${label[1]})` : label[0],
        file: source?.file,
        line: source?.line,
        column: source?.column,
        peId: source?.id,
        own,
        instances: selection.group.length,
        instanceIndex: Math.max(0, selection.group.indexOf(selection.el)),
        tag: selection.el.tagName.toLowerCase(),
        usedIn: usedInOf(selection.el),
        component: source?.component,
        scope: selection.scope,
        status: "sent",
        agent: { status: "pending" },
        applied: { revert() {}, reapply() {}, applied: false },
        missingCss: [],
        model: "agent",
        at: Date.now(),
      };
      const result = await shareTasks([taskOf(record, { classes: context.classes, text: context.text, chain: context.chain })]);
      if (!result.ok) {
        notify(result.error);
        return;
      }
      setChanges((list) => [...list, record]);
      // The list says how it's going until the agent is done.
      openChanges();
      const started = auto && installed?.includes(auto) && (await startAgent(auto, [record.id]));
      notify(started ? `${AGENT_LABELS[auto]} is on it: "${request}".` : `Waiting for your agent: "${request}". Ask it to "apply the Point-and-Edit changes".`, false, {
        label: "Cancel",
        run: () => void withdrawChange(record),
      });
    },
    [selection, notify, openChanges, withdrawChange, auto, installed, startAgent],
  );

  // While anything is with an agent, poll the dev server; check the page when an agent says it's done.
  const hasSent = changes.some((c) => c.status === "sent");
  const running = agentRun?.state === "running";
  const checking = useRef(new Set<string>());
  useEffect(() => {
    if (!hasSent && !running) return;
    let stopped = false;
    const tick = async () => {
      const result = await pollTasks();
      if (stopped || !result.ok) return;
      noteRun(result);
      const run = result.run;
      const byId = new Map(result.tasks.map((t) => [t.id, t]));
      patchChanges((c) => {
        const task = c.status === "sent" ? byId.get(c.id) : undefined;
        if (!task) return null;
        const agent = { status: task.status, summary: task.agentSummary, missing: task.check?.missing, extra: task.check?.extra };
        // Undoing the run undoes its changes.
        const applyId = run?.ids.includes(c.id) ? run.applyId : undefined;
        if (task.status === "verified") {
          emit("verified");
          return { status: "applied", verified: true, agent, applyId };
        }
        if (task.status === "done") return { status: "applied", agent, applyId };
        return { agent };
      });
      const sent = changesRef.current.filter((c) => c.status === "sent");
      for (const task of result.tasks) {
        if (task.status !== "checking" || checking.current.has(task.id)) continue;
        const change = sent.find((c) => c.id === task.id);
        if (!change) continue;
        checking.current.add(task.id);
        // The edit may still be hot-reloading: give it a few seconds to show up.
        const check = (await waitForChecks([change], sent, 4000)).get(change.id)!;
        await reportCheck(task.id, check);
        checking.current.delete(task.id);
        if (check.ok) notify(`Your agent's edit is on the page: ${change.patch.summary}`);
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 1000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [hasSent, running, patchChanges, notify, noteRun]);

  const openChange = useCallback(
    async (change: ChangeRecord) => {
      const source = change.peId ? parsePeId(change.peId) : null;
      if (!source) return;
      const error = await openInEditor(source);
      notify(error ?? `Opened ${fileName(source.file)}:${source.line}`);
    },
    [notify],
  );

  const commands = useMemo<BarCommand[]>(
    () => [
      { name: "diagnose", hint: "Why does this look wrong?", needsSelection: true, run: () => setTab("diagnose") },
      { name: "voice", hint: voiceOut ? "Stop reading answers aloud" : "Read answers aloud", run: toggleVoice },
      { name: "open", hint: "Open the source in your editor", needsSelection: true, run: () => void openSelected() },
      { name: "select", hint: "Select a component by name", arg: "component", run: goToComponent },
      { name: "go", hint: "Same as /select", arg: "component", run: goToComponent },
      {
        name: "find",
        hint: "Search the page map",
        arg: "text",
        run: (text) => {
          setShowing("edit");
          setMapQuery(text);
        },
      },
      {
        name: "code",
        hint: "Change the code: new elements, state or behaviour (you review the diff)",
        arg: "text",
        needsSelection: true,
        run: (text) => {
          if (selected && text.trim() && reviseDraft(selected, text.trim())) return;
          const offer = selected && text.trim() ? codeOfferFor(selected, text.trim()) : null;
          if (offer) setCodeOffer(offer);
          else
            notify(
              text.trim()
                ? "Code changes need the dev server and a tagged element."
                : "Say what to change, e.g. /code make it a dropdown",
            );
        },
      },
      { name: "create", hint: "A new component, with AI", arg: "text", run: (text) => create(text, true) },
      { name: "parent", hint: "Select the parent element", needsSelection: true, run: goToParent },
      {
        name: "all",
        hint: "Edit every instance of this component",
        needsSelection: true,
        run: () => setSelection((s) => (s ? { ...s, scope: "component" } : s)),
      },
      {
        name: "one",
        hint: "Edit only this instance",
        needsSelection: true,
        run: () => setSelection((s) => (s ? { ...s, scope: "instance" } : s)),
      },
      { name: "freeze", hint: frozen ? "Resume animations" : "Pause animations", run: toggleFreeze },
      { name: "changes", hint: "Show kept changes", run: openChanges },
      ...(canReview ? [{ name: "review", hint: "Send what you changed for review, as a pull request", run: () => setReviewing(true) }] : []),
      {
        name: "apply",
        hint: "Write kept changes to source (shows the diff first)",
        run: () => {
          openChanges();
          void planChanges();
        },
      },
      {
        name: "agent",
        hint: "Ask your coding agent (over MCP) to change the selection",
        arg: "text",
        needsSelection: true,
        run: (text) => {
          if (!text.trim()) {
            notify("Say what the agent should do, e.g. /agent turn this into a modal");
            return;
          }
          void askAgent(text.trim());
        },
      },
      {
        name: "send",
        hint: "Copy a prompt for your coding agent and open the file",
        run: () => {
          openChanges();
          void sendChanges();
        },
      },
      { name: onCanvas ? "preview" : "edit", hint: onCanvas ? "Use the app as it is" : "Change the page", run: () => setShowing(onCanvas ? "preview" : "edit") },
      { name: "exit", hint: "Leave Dev Mode", run: onExit },
    ],
    [
      frozen,
      voiceOut,
      toggleVoice,
      create,
      onCanvas,
      setShowing,
      goToComponent,
      goToParent,
      openSelected,
      toggleFreeze,
      onExit,
      openChanges,
      planChanges,
      sendChanges,
      askAgent,
      notify,
      selected,
    ],
  );

  // "ProjectCard (all 6)", "ProjectCard (2 of 6)" or "ProjectCard": what a request would change.
  const target = useMemo(() => {
    if (!selection) return null;
    const parts = selectionLabel(selection).split(" · ");
    return parts.length === 3 ? `${parts[0]} (${parts[1]})` : parts[0];
  }, [selection]);

  const hoveredList = useMemo(() => (hovered && hovered !== selected ? [hovered] : []), [hovered, selected]);
  const selectedList = useMemo(() => (selected ? [selected] : []), [selected]);
  const diagHoverList = useMemo(() => (diagHover && diagHover.isConnected ? [diagHover] : []), [diagHover]);
  const instanceList = useMemo(
    () => (selection && selection.scope === "component" ? selection.group.filter((el) => el !== selection.el) : []),
    [selection],
  );

  return (
    <>
      {onCanvas ? (
        <Canvas
          selected={selected}
          onPick={pickFromMap}
          onSelectElement={select}
          query={mapQuery}
          onQueryChange={setMapQuery}
          onShowPage={() => setShowing("preview")}
          adding={adding}
          onAdding={() => setAdding(false)}
          right={editing ? "code" : dockOpen ? "panel" : null}
          onReview={(job, ids) => setComposeJob(job && { job, ids, written: false, key: Date.now() })}
          open={composeJob}
          draftsVersion={draftsVersion}
          creating={creating}
          onCreating={() => setCreating(null)}
          onChat={setChat}
          chatSlot={chatSlot}
          settingsSlot={settingsSlot}
          behavior={tab === "behavior"}
          widenSlot={widenSlot}
          onWords={openWords}
          onSay={(text) => voiceRef.current && say(text)}
          unsaved={changes.filter((c) => c.status === "kept" || c.status === "previewing").length}
        />
      ) : (
        <>
          <PreviewBar showing={showing} onShow={setShowing} onExit={onExit} />
          <Highlighter elements={instanceList} variant="instance" />
          <Highlighter elements={hoveredList} variant="hover" label={hovered ? describe(hovered) : undefined} />
          <Highlighter elements={selectedList} variant="selected" />
          <Highlighter elements={diagHoverList} variant="hover" label={diagHover ? describe(diagHover) : undefined} />
          {thinking && <Highlighter elements={thinking} variant="thinking" label="Thinking…" />}
        </>
      )}

      {typing && !onCanvas && (
        <LiveText key={typing.key} spot={typing} asWritten={asWritten} onRefuse={refuseText} onDone={(el, text) => void retype(el, text)} onWords={openWords} />
      )}

      {selection && !onCanvas && !typing && (
        <ActionBar
          element={selection.el}
          label={selectionLabel(selection)}
          canGoUp={parentTarget(selection.el) !== null}
          onParent={goToParent}
          minLeft={8}
          maxRight={window.innerWidth - sideWidth - 24}
        />
      )}

      {editing && (
        <CodeEditor target={editing} onClose={() => setEditing(null)} onSaved={onCodeSaved} />
      )}

      {dockOpen && !editing && !previewing && (
        <Dock
          key={selection ? (selection.el.getAttribute(POINT_EDIT.attr) ?? selection.el.tagName) : "changes"}
          selected={selection?.el ?? null}
          group={selection?.group ?? []}
          scope={selection?.scope ?? "instance"}
          onScope={(scope) => setSelection((s) => (s ? { ...s, scope } : s))}
          tab={tab}
          onTab={setTab}
          onSelect={(el) => select(el)}
          onClose={() => {
            setChangesOpen(false);
            if (onCanvas && selection) setDockClosed(true);
            else select(null);
          }}
          changes={changes}
          onUndo={undoChange}
          onHoverElement={setDiagHover}
          onFix={runFix}
          onEditCode={setEditing}
          busy={thinking !== null}
          settingsSlot={onCanvas ? setSettingsSlot : undefined}
          widenSlot={setWidenSlot}
          apply={{
            state: applyState,
            writable: keptWritable,
            onPlan: () => void planChanges(),
            onWrite: () => void writeChanges(),
            onCancel: () => setApplyState({ stage: "idle" }),
            onUndoApply: (id) => void undoApplied(id),
            onSend: () => void sendChanges(),
            onSendAgent: agentAvailable() ? () => void sendToAgent() : undefined,
            agent: agentAvailable()
              ? {
                  installed,
                  run: agentRun,
                  auto: auto && installed?.includes(auto) ? auto : null,
                  onAuto: chooseAuto,
                  onStart: (name) => {
                    const waiting = changesRef.current.filter((c) => c.status === "sent" && c.agent?.status !== "checking").map((c) => c.id);
                    void startAgent(name, waiting);
                  },
                  onStop: () => void stopAgent().then(noteRun),
                  onClose: () => closeRun(),
                  onUndo: (id) => void undoApplied(id),
                }
              : undefined,
            onReview: canReview ? () => setReviewing(true) : undefined,
            onWithdraw: (c) => void withdrawChange(c),
            onOpen: (c) => void openChange(c),
            onRebase: rebaseChange,
            options: optionsJob ? undefined : { fits: fitsOptions, onWrite: (c) => writeWithOptions(c) },
          }}
        />
      )}

      {preview && (
        <PreviewCard
          change={preview}
          options={fitsOptions(preview)}
          showingBefore={showingBefore}
          onKeep={keepPreview}
          onDiscard={discardPreview}
          onToggleBefore={toggleBefore}
          onRetry={retry}
        />
      )}

      {twins && !preview && (
        <TwinCard
          tag={twins.change.tag}
          groups={twins.groups}
          onSkip={() => setTwins(null)}
          onUpdate={() => void updateTwins()}
        />
      )}

      {wordsJob && (
        <WordsCard
          {...wordsJob}
          onClose={() => setWordsJob(null)}
          onWritten={(message, text) => {
            setWordsJob(null);
            emit("apply");
            notify(message, false, { label: "Undo", run: () => undoWrite() });
            const written = lastWrite()?.applyId;
            void comesToShow(text).then((shows) => {
              if (!shows && lastWrite()?.applyId === written) notify(`${message} The page doesn't show it yet.`, false, { label: "Reload", run: () => location.reload() });
            });
          }}
        />
      )}

      {codeOffer && (
        <CodeChangeCard
          key={`${codeOffer.file}:${codeOffer.request}`}
          offer={codeOffer}
          onClose={() => setCodeOffer(null)}
          onWritten={(summary) => {
            notify(`Written to ${fileName(codeOffer.file)}: ${summary}`);
            emit("apply");
          }}
        />
      )}

      {optionsJob && (
        <CodeChangeCard
          key={optionsJob.key}
          job={optionsJob.job}
          onClose={() => setOptionsJob(null)}
          onWritten={(summary, applyId, verified) => {
            patchChanges((c) => (optionsJob.ids.includes(c.id) ? { status: "applied", applyId, verified } : null));
            notify(`Written to ${fileName(optionsJob.job.file)}: ${summary}`);
            emit("apply");
            if (verified) emit("verified");
          }}
          onUndone={() => patchChanges((c) => (optionsJob.ids.includes(c.id) ? { status: "undone" } : null))}
        />
      )}

      {composeJob && (
        <CodeChangeCard
          key={composeJob.key}
          job={composeJob.job}
          spent={composeJob.written ? composeJob.ids : undefined}
          onClose={() => {
            setComposeJob(null);
            // Only a write changes which drafts exist.
            if (composeJob.written) setDraftsVersion((v) => v + 1);
          }}
          onWritten={(summary) => {
            notify(`Written: ${summary}`);
            emit("apply");
            setComposeJob((j) => (j ? { ...j, written: true } : j));
          }}
          onUndone={() => setComposeJob((j) => (j ? { ...j, written: false } : j))}
        />
      )}

      {!previewing && <CommandBar
        target={target}
        commands={commands}
        componentNames={componentNames}
        onPrompt={prompt}
        onCreate={create}
        chat={chat}
        chatSlot={setChatSlot}
        voiceOut={voiceOut}
        onToggleVoice={toggleVoice}
        busy={thinking !== null}
        focusSignal={focusSignal}
        frozen={frozen}
        message={notice}
        messageAction={notice ? noticeAction : null}
        onExit={onExit}
        onAdd={
          runtimeConfig().composeEndpoint
            ? () => {
                setShowing("edit");
                setAdding(true);
              }
            : undefined
        }
      />}

      {reviewing && (
        <ReviewDialog
          requests={changes
            .filter((c) => c.status === "kept")
            .map((c) => ({
              summary: c.patch.summary || c.request,
              target: c.target,
              file: c.file,
              line: c.line,
              details: c.patch.ops.flatMap(describeOp).join(" ") || undefined,
            }))}
          onClose={() => setReviewing(false)}
        />
      )}

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </>
  );
}
