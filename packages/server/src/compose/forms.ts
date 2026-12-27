import type { NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import type { FieldRules, FormChange, FormField, FormRun, PartForm, SettingValue } from "@point-edit/core";
import { walk } from "../code/checks.js";
import { projectPages } from "../graph/ways.js";
import { attr, cantKeep, Change, FIELD, find, free, goWays, isTs, quotes, SAFE, squash, textAt, valueOf, type Fail, type Here, type Ways } from "./actions.js";
import { attribute, attributesOf, literalOf, tagName, written } from "./literals.js";
import { importLine, importPath } from "./place.js";
import type { Spot } from "./move.js";
import { indentAt } from "./several.js";
import { submitProps, type Shape } from "./shapes.js";
import { atHand, exported } from "./sources.js";
import { projectGraph } from "../graph/graph.js";

/**
 * Forms the way the browser has them: each field has a name and rules, what's
 * typed stays in the field, and sending it reads them all at once. Nothing to
 * keep in step, and it works with any component that hands its name on.
 */

type Field = { element: t.JSXElement; tag: t.JSXOpeningElement; name: string; label: string; type: string; why?: string };
const BOX = /^(?:div|section|fieldset|article)$/;
const FIELDS = /(?:Input|Field|Select|TextArea|Textarea|Checkbox|Switch|Picker|Slider|RadioGroup|Autocomplete)$/;
const RULES = { required: "required", minLength: "minLength", maxLength: "maxLength", min: "min", max: "max" } as const;
const wordsIn = (node: t.Node) => {
  const words: string[] = [];
  walk(node, (n) => void (n.type === "JSXText" && n.value.trim() && words.push(squash(n.value))));
  return words.join(" ");
};
const camel = (s: string) => {
  const words = s.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().split(/[\s_-]+/).filter(Boolean).slice(0, 4);
  const name = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join("");
  return /^[a-z]/.test(name) ? name : "";
};

function fieldsOf(root: NodePath): Field[] {
  const out: Field[] = [];
  const labels = new Map<string, string>();
  root.traverse({
    JSXElement({ node }) {
      const at = textAt(node.openingElement, "htmlFor");
      if (at) labels.set(at, wordsIn(node));
    },
  });
  root.traverse({
    JSXElement(p) {
      const { node } = p;
      const tag = node.openingElement;
      const called = tagName(tag.name);
      const html = FIELD.test(called);
      if (!html && !FIELDS.test(called)) return;
      p.skip();
      const type = textAt(tag, "type") ?? (called === "input" ? "text" : html ? called : /Checkbox|Switch/.test(called) ? "checkbox" : /Select|Picker|Autocomplete/.test(called) ? "select" : /Number|Slider/.test(called) ? "number" : /text-?area/i.test(called) ? "textarea" : "text");
      if (/^(?:submit|button|reset|image|hidden)$/.test(type)) return;
      const around = p.findParent((x) => x.isJSXElement() && tagName(x.node.openingElement.name) === "label");
      const id = textAt(tag, "id");
      const label = textAt(tag, "label") ?? textAt(tag, "aria-label") ?? (id && labels.get(id)) ?? (around && wordsIn(around.node)) ?? textAt(tag, "placeholder") ?? (html ? "" : wordsIn(node));
      const own = attr(tag, "name");
      const name = textAt(tag, "name");
      const why = tag.attributes.some((a) => a.type === "JSXSpreadAttribute")
        ? "Code sets it up, such as a form library. Change it there, or ask the AI."
        : own && name === undefined
          ? "Its name is worked out in code."
          : p.findParent((x) => x.isFunction() && x.isDescendant(root))
            ? "It's repeated by a list in code, so each would have the same name."
            : undefined;
      out.push({ element: node, tag, name: name ?? "", label: label || name || type, type, ...(why && { why }) });
    },
  });
  return out;
}

const messageOf = (code: string, tag: t.JSXOpeningElement) => {
  const own = attr(tag, "onInvalid");
  const hit = own && /setCustomValidity\(\s*(["'`])((?:\\.|(?!\1).)*)\1\s*\)/.exec(code.slice(own.start!, own.end!));
  return hit?.[2].replace(/\\(["'\\])/g, "$1");
};
function rulesOf(code: string, { tag, type }: Field): FieldRules {
  const out: Record<string, SettingValue> = {};
  if (attr(tag, "required") && literalOf(valueOf(attr(tag, "required"))) !== false) out.required = true;
  if (type === "email") out.email = true;
  for (const n of ["minLength", "maxLength", "min", "max"]) {
    const v = literalOf(valueOf(attr(tag, n)));
    if (v !== undefined && v !== "" && Number.isFinite(Number(v))) out[n] = Number(v);
  }
  const message = messageOf(code, tag);
  return { ...out, ...(message && { message }) } as FieldRules;
}

type Run = FormRun & { call: string; param?: NonNullable<Shape["takes"]>[number]; gives: Shape; bring: (change: Change) => void };
/** The functions a form could be sent to: the component's own, those its hooks give, and the project's that wait for something. */
function runsOf(here: Here): Run[] {
  const { root, file, code } = here;
  const make = (id: string, name: string, call: string, shape: Pick<Shape, "takes" | "gives">, bring: Run["bring"], from?: string): Run => {
    const takes = shape.takes ?? [];
    const needed = takes.filter((p) => !p.optional);
    const [param] = takes;
    const base = { id, name, call, gives: shape.gives ?? { kind: "other" as const }, bring, ...(param && { param }), ...(from && { file: from }) };
    if (needed.length > 1) return { ...base, why: `It has to be given ${needed.length} things (${needed.map((p) => p.name).join(", ")}), so call it in the code.` };
    if (!param) return { ...base, asks: [] };
    if (param.any || /^(?:FormData|.*Event)$/.test(param.is ?? "")) return base;
    if (/^(?:text|number|boolean|choice)$/.test(param.kind)) return { ...base, asks: [{ name: param.name, kind: param.kind, ...(param.optional && { optional: true }) }] };
    const fields = param.fields ?? [];
    const plain = (f: Shape) => /^(?:text|number|boolean|choice)$/.test(f.kind) || f.any;
    const hard = fields.find((f) => !f.optional && !f.maybe && !plain(f));
    if (!fields.length || hard) return param.optional ? { ...base, param: undefined, asks: [] } : { ...base, why: hard ? `It also needs ${hard.name}, which a field can't hold. Call it in the code.` : `It has to be given ${param.name} (${param.text.slice(0, 60)}), so call it in the code.` };
    return { ...base, asks: fields.filter(plain).map((f) => ({ name: f.name, kind: f.kind, ...((f.optional || f.maybe) && { optional: true }) })) };
  };
  const out: Run[] = atHand(here)
    .filter((f) => f.kind === "run" && !/^(?:children|render)/.test(f.name))
    .map((f) => {
      const binding = here.path.scope.getBinding(f.name)?.identifier as t.Identifier | undefined;
      const maybe = Boolean(binding && f.shape) && (!isTs(file) || new RegExp(`\\b${f.name}\\?\\s*[:(]`).test(code));
      return make(f.id, f.name, `${f.name}${maybe ? "?." : ""}`, { takes: f.takes, gives: f.shape }, () => {});
    });
  const has = new Set(out.map((r) => r.name));
  for (const f of exported(root)) {
    if (f.file === file && f.kind !== "request") continue;
    const as = [...projectGraph(root).files.get(f.file!)!.facts.exports].find(([, e]) => "local" in e && e.local === f.name)![0];
    const line = importLine(as === "default" ? f.name : as, as === "default" ? "default" : "named", importPath(file, f.file!)).replace(`{ ${as} }`, as === f.name ? `{ ${as} }` : `{ ${as} as ${f.name} }`);
    const bring = (change: Change) => void (f.file !== file && change.imports.push({ name: f.name, line }));
    if (f.kind === "request" && f.takes.length && !has.has(f.name)) out.push(make(f.id, f.name, f.name, { takes: f.takes, gives: f.shape }, bring, f.file));
    if (f.kind !== "hook" || f.takes.length) continue;
    for (const x of f.shape.fields ?? []) {
      // One that takes nothing has no use for what's typed.
      if (!x.takes?.length || has.has(x.name) || f.shape.maybe) continue;
      // Of `save` and `saveAsync` only the second can be waited for, to say how it went.
      if (!x.waits && f.shape.fields!.some((y) => y.name === `${x.name}Async` && y.waits)) continue;
      const held = free(x.name, code);
      out.push(
        make(`${f.id}.${x.name}`, x.name, held, x, (change) => {
          bring(change);
          change.lines.push(f.picks ? `const ${held} = ${f.name}((state) => state.${x.name});` : `const { ${held === x.name ? held : `${x.name}: ${held}`} } = ${f.name}();`);
        }, f.file),
      );
    }
  }
  return out;
}

function boxOf(here: Here): { form: NodePath<t.JSXElement>; made: boolean } | Fail {
  const { path, name } = here;
  if (name === "form") return { form: path as NodePath<t.JSXElement>, made: false };
  if (path.findParent((p) => p.isJSXElement() && tagName(p.node.openingElement.name) === "form")) return { error: "It's inside a form. Pick the form itself." };
  let inner = false;
  path.traverse({ JSXElement: (p) => void (tagName(p.node.openingElement.name) === "form" && (inner = true)) });
  if (inner) return { error: "There's a form inside it. Pick that one." };
  if (!BOX.test(name)) return { error: "Pick a form, or a box with the fields in it." };
  return { form: path as NodePath<t.JSXElement>, made: true };
}

export function readForm(root: string, spot: Spot): PartForm | Fail {
  const here = find(root, spot);
  if ("error" in here) return here;
  const box = boxOf(here);
  if ("error" in box) return box;
  const fields = fieldsOf(box.form);
  if (!fields.length) return { error: "There are no fields in it yet. Add one first, such as an Input." };
  const sends = attr(here.tag, "onSubmit") ?? attr(here.tag, "action");
  const why = cantKeep(here);
  return {
    made: box.made,
    fields: fields.map((f, index): FormField => ({ index, label: f.label.slice(0, 60), name: f.name || (f.why ? "" : unique(camel(f.label) || f.type, fields.map((x) => x.name))), type: f.type, rules: rulesOf(here.code, f), ...(f.why && { why: f.why }) })),
    runs: runsOf(here).map(({ id, name, file, asks, why: no }) => ({ id, name, ...(file && { file }), ...(asks && { asks }), ...(no && { why: no }) })),
    pages: projectPages(root).paths.filter((p) => !/[:*$[]/.test(p)),
    ...(sends && { sends: squash(here.code.slice(sends.start!, sends.end!)).slice(0, 120) }),
    ...(why && { why }),
  };
}
const unique = (name: string, taken: string[]) => {
  let out = name;
  for (let i = 2; taken.includes(out); i++) out = `${name}${i}`;
  return out;
};

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
function wrongRules({ rules: r, name }: FormChange["fields"][number], type: string): string | undefined {
  const lengths = [r.minLength, r.maxLength];
  if (lengths.some((n) => n !== undefined && !(isNumber(n) && Number.isInteger(n) && n >= 0))) return `How long ${name} is has to be a whole number.`;
  if ([r.min, r.max].some((n) => n !== undefined && !isNumber(n))) return `The smallest and largest ${name} have to be numbers.`;
  if (isNumber(r.minLength) && isNumber(r.maxLength) && r.minLength > r.maxLength) return `The shortest ${name} is longer than the longest.`;
  if (isNumber(r.min) && isNumber(r.max) && r.min > r.max) return `The smallest ${name} is more than the largest.`;
  if (r.email && !/^(?:text|email)$/.test(type)) return `${name} is a ${type} field, so it can't be an email address.`;
  return undefined;
}

function setRules(change: Change, field: Field, rules: FieldRules, itself = "event.currentTarget"): Fail | undefined {
  const { code } = change.here;
  const { tag } = field;
  const before = rulesOf(code, field);
  const drop = (name: string) => {
    const own = attr(tag, name);
    if (!own) return;
    const from = own.start! - /\s*$/.exec(code.slice(0, own.start!))![0].length;
    change.edits.push({ at: from, drop: own.end! - from, text: "" });
  };
  for (const [rule, prop] of Object.entries(RULES) as [keyof typeof RULES, string][]) {
    const [was, now] = [before[rule], rules[rule] || (rules[rule] === 0 ? 0 : undefined)];
    if (was === now) continue;
    const own = attr(tag, prop);
    if (own?.value && literalOf(own.value) === undefined) return { error: `${prop} of ${field.label} is worked out in code, so change it there.` };
    if (now === undefined) drop(prop);
    else change.give(tag, prop, attribute(prop, now));
  }
  if (Boolean(before.email) !== Boolean(rules.email)) change.give(tag, "type", attribute("type", rules.email ? "email" : "text"));
  const message = rules.message?.trim() || undefined;
  if (before.message === message) return;
  if (["onInvalid", "onInput"].some((n) => attr(tag, n) && !/setCustomValidity\(/.test(code.slice(attr(tag, n)!.start!, attr(tag, n)!.end!)))) return { error: `${field.label} does something of its own when it's typed in, so add the message in the code.` };
  if (!message) return (drop("onInvalid"), drop("onInput"), undefined);
  change.give(tag, "onInvalid", `onInvalid={(event) => ${itself}.setCustomValidity(${written(message, quotes(code))})}`);
  // Said once, the browser keeps the field wrong until it's taken back.
  if (!attr(tag, "onInput")) change.give(tag, "onInput", `onInput={(event) => ${itself}.setCustomValidity("")}`);
  return;
}

/** The value of a field, as what's asked for. */
function valueFor(field: { name: string; type: string }, ask: { kind: string; optional?: boolean; choices?: string[] } | undefined, ts: boolean): string {
  const got = `data.get(${JSON.stringify(field.name)})`;
  const kind = ask?.kind ?? (field.type === "number" || field.type === "range" ? "number" : field.type === "checkbox" ? "boolean" : "text");
  if (kind === "boolean") return `data.has(${JSON.stringify(field.name)})`;
  if (kind === "number") return ask?.optional ? `${got} ? Number(${got}) : undefined` : `Number(${got})`;
  if (kind === "choice" && ts) return `String(${got})${` as ${(ask!.choices ?? []).map((c) => JSON.stringify(c)).join(" | ")}`}`;
  return ask?.optional ? `String(${got} ?? "") || undefined` : `String(${got} ?? "")`;
}

function sendButton(form: t.JSXElement): t.JSXOpeningElement | undefined {
  const all: t.JSXOpeningElement[] = [];
  walk(form, (n) => void (n.type === "JSXOpeningElement" && (/Button$/.test(tagName(n.name)) || tagName(n.name) === "button" || (tagName(n.name) === "input" && textAt(n, "type") === "submit")) && all.push(n)));
  const says = (x: t.JSXOpeningElement) => textAt(x, "type");
  const free = all.filter((x) => !attr(x, "onClick") && !attr(x, "href") && !attr(x, "to") && !x.attributes.some((a) => a.type === "JSXSpreadAttribute"));
  return all.find((x) => attributesOf(x).some((a) => literalOf(valueOf(a)) === "submit")) ?? free.filter((x) => tagName(x.name) === "button" && !attr(x, "type")).at(-1) ?? free.filter((x) => says(x) !== "reset").at(-1);
}

export function changeForm(root: string, spot: Spot, wanted: FormChange): Ways {
  const here = find(root, spot);
  if ("error" in here) return here;
  const { code, file, element, tag } = here;
  const box = boxOf(here);
  if ("error" in box) return box;
  const fields = fieldsOf(box.form);
  const list = Array.isArray(wanted.fields) ? wanted.fields : [];
  const byName = new Map<string, string>();
  for (const w of list) {
    const field = fields[w.index];
    if (!field) return { error: "The form changed since you picked it. Pick it again." };
    if (field.why) return { error: `${field.label}: ${field.why}` };
    if (!/^[A-Za-z][\w-]{0,60}$/.test(w.name)) return { error: `Give ${field.label} a name of letters and numbers, such as firstName.` };
    if (byName.has(w.name) && !(field.type === "radio" && byName.get(w.name) === "radio")) return { error: `Two fields are called ${w.name}. Each needs a name of its own.` };
    byName.set(w.name, field.type);
    const wrong = wrongRules(w, field.type);
    if (wrong) return { error: wrong };
  }
  const { submit } = wanted;
  const run = submit && runsOf(here).find((r) => r.id === submit.run);
  if (submit) {
    const stopped = cantKeep(here);
    if (stopped) return { error: stopped };
    if (!run) return { error: "That function isn't there any more. Pick another one." };
    if (run.why) return { error: run.why };
    if (attr(tag, "onSubmit") ?? attr(tag, "action")) return { error: "This form does something when it's sent already. Take that away under Actions first, or change it in the code." };
    if (submit.after && "go" in submit.after && !(SAFE.test(submit.after.go) && submit.after.go.startsWith("/"))) return { error: "Go to a page of your app, such as /thanks." };
  }

  // What it's sent, checked against what it asks for before anything is written.
  let sent = "";
  if (run?.param) {
    const { param, asks } = run;
    const named = [...byName].map(([name, type]) => ({ name, type }));
    const shapeOf = (name: string) => (/^(?:text|number|boolean|choice)$/.test(param.kind) ? param : param.fields?.find((f) => f.name === name));
    if (param.is === "FormData") sent = "data";
    else if (/Event$/.test(param.is ?? "")) sent = "event";
    else if (!asks) sent = `{ ${named.map((f) => entry(f.name, valueFor(f, undefined, isTs(file)))).join(", ")} }`;
    else if (/^(?:text|number|boolean|choice)$/.test(param.kind)) {
      if (named.length !== 1) return { error: `${run.name} takes one thing, ${param.name}, and the form has ${named.length} fields.` };
      sent = valueFor(named[0], param, isTs(file));
    } else {
      const extra = named.filter((f) => !asks.some((a) => a.name === f.name)).map((f) => f.name);
      if (extra.length) return { error: `${run.name} doesn't take ${extra.join(", ")}. It takes ${asks.map((a) => a.name).join(", ")}: name the fields after those.` };
      const missing = asks.filter((a) => !a.optional && !byName.has(a.name)).map((a) => a.name);
      if (missing.length) return { error: `${run.name} also needs ${missing.join(", ")}. Add a field for it, or give one that name.` };
      sent = `{ ${named.map((f) => entry(f.name, valueFor(f, { ...shapeOf(f.name)!, optional: asks.find((a) => a.name === f.name)!.optional }, isTs(file)))).join(", ")} }`;
    }
  }

  const write = (go: ((c: Change) => string) | undefined, submitProp: string | undefined, itself?: string): ReturnType<Change["finish"]> => {
    const change = new Change(here);
    const form = element;
    if (box.made) {
      change.edits.push({ at: tag.name.start!, drop: tag.name.end! - tag.name.start!, text: "form" });
      const close = form.closingElement!.name;
      change.edits.push({ at: close.start!, drop: close.end! - close.start!, text: "form" });
    }
    for (const w of list) {
      const field = fields[w.index];
      if (field.name !== w.name) change.give(field.tag, "name", attribute("name", w.name));
      const bad = setRules(change, field, w.rules ?? {}, itself);
      if (bad) return bad;
    }
    if (submit && run) {
      const status = ["status", "formStatus"].find((n) => free(n, code) === n) ?? free("formStatus", code);
      const set = `set${status[0].toUpperCase()}${status.slice(1)}`;
      const goes = submit.after && "go" in submit.after;
      const states = ["idle", "sending", ...(goes ? [] : ["sent"]), "failed"].map((s) => `"${s}"`).join(" | ");
      run.bring(change);
      change.state(status, '"idle"', `<${states}>`);
      const gone = go?.(change);
      const checks = (run.gives.fields ?? []).find((f) => /^(?:ok|success)$/.test(f.name) && f.kind === "boolean")?.name;
      const call = `await ${run.call}(${sent})`;
      const clears = submit.after && "clear" in submit.after;
      const usesData = /\bdata\b/.test(sent);
      const i = indentAt(code, tag.start!);
      const lines = [
        "event.preventDefault();",
        `if (${status} === "sending") return;`,
        ...(clears ? ["const form = event.currentTarget;"] : []),
        ...(usesData ? [`const data = new FormData(${clears ? "form" : "event.currentTarget"});`] : []),
        `${set}("sending");`,
        "try {",
        ...(checks ? [`  const answer = ${call};`, `  if (!answer.${checks}) throw new Error("${run.name} said no");`] : [`  ${call};`]),
        ...(goes ? [`  ${set}("idle");`, `  ${gone};`] : [`  ${set}("sent");`]),
        ...(clears ? ["  form.reset();"] : []),
        "} catch {",
        `  ${set}("failed");`,
        "}",
      ];
      change.give(tag, "onSubmit", `onSubmit={async (event) => {\n${lines.map((l) => `${i}  ${l}\n`).join("")}${i}}}`);
      const button = sendButton(form);
      const off = `${status} === "sending"`;
      const kids = form.closingElement!.start!;
      const inner = `${i}  `;
      const more: string[] = [];
      if (button) {
        const html = /^[a-z]/.test(tagName(button.name));
        const explicit = attributesOf(button).some((a) => literalOf(valueOf(a)) === "submit");
        if (!explicit) {
          if (html) change.give(button, "type", 'type="submit"');
          else if (submitProp) change.give(button, submitProp, `${submitProp}="submit"`);
        }
        const own = attr(button, "disabled");
        const held = own && valueOf(own);
        const was = own && (own.value ? (literalOf(own.value) === false ? "" : code.slice(held!.start!, held!.end!)) : "true");
        change.give(button, "disabled", `disabled={${off}${was ? ` || (${was})` : ""}}`);
      } else more.push(`<button type="submit" disabled={${off}}>`, "  Send", "</button>");
      const say = (when: string, role: string, words: string) => more.push(`{${status} === "${when}" && <p role="${role}">{${written(words, quotes(code))}}</p>}`);
      const plain = (w: string) => !/[{}<>&\\"\n]/.test(w);
      const tell = (when: string, role: string, words: string) => (plain(words) ? more.push(`{${status} === "${when}" && <p role="${role}">${words}</p>}`) : say(when, role, words));
      if (!goes) tell("sent", "status", submit.done?.trim() || "Thank you. It was sent.");
      tell("failed", "alert", submit.failed?.trim() || "That didn't work. Try again.");
      const line = code.lastIndexOf("\n", kids - 1) + 1;
      const alone = !code.slice(line, kids).trim();
      change.edits.push({ at: alone ? line : kids, text: `${alone ? "" : "\n"}${more.map((m) => `${inner}${m}\n`).join("")}${alone ? "" : i}` });
    }
    return change.finish();
  };

  const gos = submit?.after && "go" in submit.after ? goWays(here, written(submit.after.go, quotes(code)), true) : [undefined];
  const button = submit && sendButton(element);
  const props = button && /^[A-Z]/.test(tagName(button.name)) ? submitProps(root, file, code, button.start!) : [];
  if (button && /^[A-Z]/.test(tagName(button.name)) && !props.length && !attributesOf(button).some((a) => literalOf(valueOf(a)) === "submit")) return { error: `${tagName(button.name)} doesn't say how it sends a form. Use a plain button for that, or connect it in the code.` };
  const out: { code: string; note?: string }[] = [];
  let refused: Fail | undefined;
  // Some components hear their field from the box they draw around it.
  const around = list.some((w) => w.rules?.message && /^[A-Z]/.test(tagName(fields[w.index].tag.name))) ? [isTs(file) ? "(event.target as HTMLInputElement)" : "event.target"] : [];
  for (const [go, itself] of [undefined, ...around].flatMap((itself) => gos.map((go) => [go, itself] as const))) {
    const done = write(go, props[0], itself);
    if ("error" in done) refused ??= done;
    else out.push(done);
  }
  if (out.length && out[0].code === code) return { error: "Nothing changed." };
  return out.length ? out : refused!;
}
const entry = (name: string, value: string) => `${/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name)}: ${value}`;
