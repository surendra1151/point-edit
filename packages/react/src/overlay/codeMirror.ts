import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, type Diagnostic } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { ChangeSet, EditorSelection, EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { CodeCheck } from "@point-edit/core";

/** The editor's CodeMirror setup: JSX/TSX, the overlay's colours, and showing one component of a file. */

// ── Showing one component ────────────────────────────────────────────────────

/** Show only these lines (the rest stays in the document, out of sight and locked), or the whole file. */
export const showOnly = StateEffect.define<{ from: number; to: number } | null>();

class HiddenLines extends WidgetType {
  constructor(
    readonly count: number,
    readonly where: "above" | "below",
  ) {
    super();
  }
  eq(other: HiddenLines) {
    return other.count === this.count && other.where === this.where;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-pe-hidden";
    el.textContent = `${this.count} more ${this.count === 1 ? "line" : "lines"} ${this.where}. Whole file shows them.`;
    return el;
  }
}

export const shown = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(value, tr) {
    let next = value && tr.docChanged ? { from: tr.changes.mapPos(value.from, -1), to: tr.changes.mapPos(value.to, 1) } : value;
    for (const e of tr.effects) if (e.is(showOnly)) next = e.value;
    return next;
  },
  provide: (field) =>
    EditorView.decorations.compute([field, "doc"], (state): DecorationSet => {
      const part = state.field(field);
      if (!part) return Decoration.none;
      const hide = (from: number, to: number, where: "above" | "below") =>
        Decoration.replace({
          // A file's last line break isn't worth a mention.
          widget: state.sliceDoc(from, to).trim()
            ? new HiddenLines(state.doc.lineAt(to).number - state.doc.lineAt(from).number + 1, where)
            : undefined,
          block: true,
        }).range(from, to);
      const out = [];
      if (part.from > 0) out.push(hide(0, part.from - 1, "above"));
      if (part.to < state.doc.length) out.push(hide(part.to + 1, state.doc.length, "below"));
      return Decoration.set(out);
    }),
});

/** Hidden lines can't be changed by accident (select all, then type), and the cursor stays out of them. */
const lockHidden: Extension = [
  EditorState.changeFilter.of((tr) => {
    const part = tr.startState.field(shown);
    // With the line breaks around it, so Backspace on its first line can't join it to the hidden one.
    return part ? [0, part.from, part.to, tr.startState.doc.length] : true;
  }),
  EditorState.transactionFilter.of((tr) => {
    const part = tr.state.field(shown);
    if (!part) return tr;
    const inside = (pos: number) => Math.min(part.to, Math.max(part.from, pos));
    const now = tr.state.selection;
    if (now.ranges.every((r) => inside(r.from) === r.from && inside(r.to) === r.to)) return tr;
    return [
      tr,
      {
        selection: EditorSelection.create(
          now.ranges.map((r) => EditorSelection.range(inside(r.anchor), inside(r.head))),
          now.mainIndex,
        ),
        sequential: true,
      },
    ];
  }),
];

// ── The page knows the saved file's lines; the document may have moved on ────

/** Start counting again from now, or from the given changes. */
export const resetEdits = StateEffect.define<ChangeSet | null>();
/** Every change since the last save, to turn a saved position into today's. */
export const editsSinceSave = StateField.define<ChangeSet>({
  create: (state) => ChangeSet.empty(state.doc.length),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(resetEdits)) return e.value ?? ChangeSet.empty(tr.newDoc.length);
    return tr.docChanged ? value.compose(tr.changes) : value;
  },
});

// ── The selected element's lines ─────────────────────────────────────────────

export const markElement = StateEffect.define<{ from: number; to: number } | null>();
const elementLine = Decoration.line({ class: "cm-pe-element" });
export const elementMark = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(value, tr) {
    let next = value && tr.docChanged ? { from: tr.changes.mapPos(value.from, -1), to: tr.changes.mapPos(value.to, 1) } : value;
    for (const e of tr.effects) if (e.is(markElement)) next = e.value;
    return next;
  },
  provide: (field) =>
    EditorView.decorations.compute([field, "doc"], (state) => {
      const part = state.field(field);
      if (!part) return Decoration.none;
      const out = [];
      for (let n = state.doc.lineAt(part.from).number; n <= state.doc.lineAt(part.to).number; n++)
        out.push(elementLine.range(state.doc.line(n).from));
      return Decoration.set(out);
    }),
});

// ── Problems ─────────────────────────────────────────────────────────────────

export type Problem = { check: string; message: string; line?: number; column?: number };

/** The failed checks' problems. Their messages end in "(line 3, 9)", or "(3:14)" for a syntax error. */
export function problemsOf(checks: CodeCheck[]): Problem[] {
  return checks
    .filter((c) => c.status === "fail")
    .flatMap((c) =>
      c.problems.map((text): Problem => {
        const at = /\s*\((\d+):(\d+)\)/.exec(text);
        const on = /\s*\(line (\d+)(?:, \d+)*\)$/.exec(text);
        const message = (at ? text.replace(at[0], "") : on ? text.slice(0, on.index) : text).trim();
        const line = Number((at ?? on)?.[1]);
        return { check: c.label, message, line: line || undefined, column: at ? Number(at[2]) + 1 : undefined };
      }),
    );
}

export function diagnosticsOf(state: EditorState, problems: Problem[], severity: "error" | "warning"): Diagnostic[] {
  return problems.flatMap((p) => {
    if (!p.line || p.line > state.doc.lines) return [];
    const line = state.doc.line(p.line);
    const indent = line.from + (line.text.length - line.text.trimStart().length);
    const from = p.column ? Math.min(line.to, line.from + p.column - 1) : indent;
    return [{ from, to: Math.max(from, line.to), severity, message: p.message, source: p.check }];
  });
}

// ── Look ─────────────────────────────────────────────────────────────────────

const theme = EditorView.theme(
  {
    "&": { height: "100%", color: "rgb(255 255 255 / 0.87)", backgroundColor: "transparent", fontSize: "12px" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", lineHeight: "1.6" },
    ".cm-content": { caretColor: "#fff" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#fff" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": {
      backgroundColor: "rgb(255 255 255 / 0.2)",
    },
    ".cm-gutters": { backgroundColor: "#0a0a0a", color: "rgb(255 255 255 / 0.55)", border: "none" },
    ".cm-activeLine": { backgroundColor: "rgb(255 255 255 / 0.05)" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#fff" },
    ".cm-pe-element": { boxShadow: "inset 2px 0 0 #fff", backgroundColor: "rgb(255 255 255 / 0.07)" },
    ".cm-pe-hidden": {
      padding: "3px 8px",
      color: "rgb(255 255 255 / 0.5)",
      fontFamily: "ui-sans-serif, system-ui, sans-serif",
      fontSize: "11px",
      backgroundColor: "rgb(255 255 255 / 0.04)",
    },
    ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: "rgb(255 255 255 / 0.18)", outline: "none" },
    ".cm-selectionMatch": { backgroundColor: "rgb(255 255 255 / 0.1)" },
    ".cm-searchMatch": { backgroundColor: "rgb(255 255 255 / 0.3)" },
    ".cm-searchMatch-selected": { backgroundColor: "rgb(255 255 255 / 0.6)" },
    ".cm-panels": { backgroundColor: "#171717", color: "#fff", borderColor: "rgb(255 255 255 / 0.1)" },
    ".cm-textfield": { backgroundColor: "#0a0a0a", border: "1px solid rgb(255 255 255 / 0.2)", color: "#fff" },
    ".cm-button": { backgroundImage: "none", backgroundColor: "rgb(255 255 255 / 0.1)", border: "none", color: "#fff" },
    ".cm-tooltip": {
      backgroundColor: "#171717",
      border: "1px solid rgb(255 255 255 / 0.15)",
      color: "#fff",
      borderRadius: "6px",
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "#fff", color: "#0a0a0a" },
  },
  { dark: true },
);

const colours = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "#fff", fontWeight: "600" },
    { tag: [t.string, t.special(t.string)], color: "#b4b4b4" },
    { tag: [t.number, t.bool, t.null], color: "#d4d4d4" },
    { tag: [t.tagName, t.angleBracket], color: "#f5f5f5" },
    { tag: [t.attributeName, t.propertyName], color: "#9a9a9a" },
    { tag: [t.typeName, t.className], color: "#e5e5e5" },
    { tag: t.function(t.variableName), color: "#e5e5e5" },
    { tag: t.comment, color: "rgb(255 255 255 / 0.45)", fontStyle: "italic" },
    { tag: t.invalid, color: "#fca5a5" },
  ]),
);

/** The one change that turns one text into another, leaving what they start and end with alone. */
export function changeBetween(from: string, to: string) {
  const most = Math.min(from.length, to.length);
  let start = 0;
  while (start < most && from[start] === to[start]) start++;
  let end = 0;
  while (end < most - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end++;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

/** The file's own indentation: tabs, or the smallest run of spaces it uses. */
export function indentOf(code: string): string {
  const lines = code.split("\n");
  if (lines.filter((l) => l.startsWith("\t")).length > lines.filter((l) => l.startsWith("  ")).length) return "\t";
  const steps = lines.map((l) => /^( +)\S/.exec(l)?.[1].length ?? 0).filter((n) => n > 1);
  return " ".repeat(steps.length ? Math.min(4, ...steps) : 2);
}

export function createState(code: string, file: string, onChange: (state: EditorState) => void): EditorState {
  return EditorState.create({
    doc: code,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      highlightSpecialChars(),
      highlightSelectionMatches(),
      history(),
      drawSelection(),
      EditorState.allowMultipleSelections.of(true),
      indentUnit.of(indentOf(code)),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      search({ top: true }),
      // Class lists are long, and the panel is narrow.
      EditorView.lineWrapping,
      lintGutter(),
      javascript({ jsx: true, typescript: file.endsWith(".tsx") }),
      shown,
      lockHidden,
      elementMark,
      editsSinceSave,
      theme,
      colours,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...completionKeymap,
        indentWithTab,
      ]),
      EditorView.contentAttributes.of({ "aria-label": `Code of ${file}`, spellcheck: "false" }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onChange(u.state);
      }),
    ],
  });
}
