import type * as t from "@babel/types";
import { parseCode, walk } from "../code/checks.js";

/**
 * Controls that can't do what they're there for, read from the code. Only what is certain:
 * anything a parent component might take care of is left alone.
 */

const nameOf = (el: t.JSXOpeningElement): string => {
  const parts: string[] = [];
  let at: t.Node = el.name;
  while (at.type === "JSXMemberExpression") {
    parts.unshift(at.property.name);
    at = at.object;
  }
  return [at.type === "JSXIdentifier" ? at.name : "", ...parts].join(".");
};
const attrOf = (el: t.JSXOpeningElement, name: string) =>
  el.attributes.find((a): a is t.JSXAttribute => a.type === "JSXAttribute" && a.name.type === "JSXIdentifier" && a.name.name === name);
const textOf = (el: t.JSXOpeningElement, name: string) => {
  const value = attrOf(el, name)?.value;
  const inner = value?.type === "JSXExpressionContainer" ? value.expression : value;
  return inner?.type === "StringLiteral" ? inner.value : undefined;
};
/** Written without a value, or as anything but false. */
const isOn = (el: t.JSXOpeningElement, name: string) => {
  const a = attrOf(el, name);
  return !!a && !(a.value?.type === "JSXExpressionContainer" && a.value.expression.type === "BooleanLiteral" && !a.value.expression.value);
};
const spreads = (el: t.JSXOpeningElement) => el.attributes.some((a) => a.type === "JSXSpreadAttribute");
/** Boxes that only arrange what's in them. Any other component may handle the press itself, as a menu's trigger does. */
const ARRANGES = /^(?:Card|Stack|HStack|VStack|Group|Flex|Box|Space|Grid|Row|Col|Paper|Container|Center|Wrap|SimpleGrid|ButtonGroup)(?:\.(?:Root|Body|Header|Footer|Section|Item|Col|Compact))?$|^Card[A-Z]\w*$/;
/** What a plain button may have and still do nothing. */
const LOOKS = /^(?:type|className|style|sx|css|key|id|title|size|variant|color|colorPalette|colorScheme|radius|shape|block|danger|fullWidth|disabled|loading|leftSection|rightSection|icon|startIcon|endIcon|tabIndex|w|h|p|m|mt|mb|ml|mr|mx|my|px|py|width|flex|flexShrink|alignSelf|aria-label|aria-describedby|aria-disabled)$/;

/** The request says what to show when something isn't right. */
const promisesMessage = (topic: string) =>
  /\b(?:invalid|empty|blank|missing|wrong|required|without|no answer|must|at least|at most|error|validat\w*)\b/i.test(topic) &&
  /\b(?:shows?|says?|displays?|tells?|warns?|explains?|messages?|errors?|validat\w*)\b/i.test(topic);

const plainText = (text: string) => text.replace(/&apos;|&rsquo;|[’‘]/g, "'").replace(/&nbsp;|\s+/g, " ").trim().toLowerCase();

/**
 * Quoted texts of the request whose value has to follow what the person does: a count ("2 comments", "3 of 5 done"),
 * a labelled value ("Total: $25.00"), or an amount or time in a sentence ("Ends at 10:35"). Rules and limits stay as
 * they are, and so does a number the request itself gives as a fact.
 */
export function livingTexts(topic: string): string[] {
  const quotes = [...topic.matchAll(/(\bsays\s+)?["“]([^"“”\n]{3,60})["”]/g)];
  const facts = new Set(topic.replace(/["“][^"“”\n]*["”]/g, " ").match(/\d+(?:[.,:]\d+)*/g) ?? []);
  return [...new Set(quotes.filter(([, says, text]) => {
    if (says || !/\p{L}/u.test(text)) return false;
    if (/^(?:at (?:least|most)|use|enter|choose|pick|type|between|only|up to|no more|max\w*|min\w*)\b|\b(?:must|between|format|like|at least|at most|up to)\b/i.test(text)) return false;
    if (/^[^:]{2,30}: ?\*{2,}$/.test(text)) return true;
    const numbers = text.match(/\d+(?:[.,:]\d+)*/g) ?? [];
    if (!numbers.some((n) => Number(n.replace(/[,:]/g, "")) > 0) || numbers.every((n) => facts.has(n))) return false;
    return /^(?!1 )\d+ (?:of \d+|\p{L}+s)\b/u.test(text) || /^[^:]{2,30}: ?[$€£]?\d[\d.,:]*\D{0,8}$/.test(text) || /[$€£]\d|\b\d{1,2}:\d\d\b/.test(text);
  }).map(([, , text]) => text))];
}

/** Such a text typed into the component whole, so it can never change. */
function typedIn(ast: t.File, topic: string): string[] {
  const living = new Map(livingTexts(topic).flatMap((text): [string, string][] => {
    const masked = /: ?(\*{2,})$/.exec(text)?.[1];
    return [[plainText(text), text], ...(masked ? [[masked, text] as [string, string]] : [])];
  }));
  const found = new Map<string, number>();
  // A card that only shows something may well have it typed in. So may one that only opens and closes.
  let changes = false;
  walk(ast, (node) => {
    if (node.type !== "CallExpression") return;
    const called = node.callee.type === "Identifier" ? node.callee.name : node.callee.type === "MemberExpression" && node.callee.property.type === "Identifier" ? node.callee.property.name : "";
    if (called === "useReducer" || (called === "useState" && node.arguments[0]?.type !== "BooleanLiteral")) changes = true;
  });
  if (living.size && changes)
    walk(ast, (node, ancestors) => {
      const text = node.type === "JSXText" || node.type === "StringLiteral" ? node.value
        : node.type === "TemplateLiteral" && !node.expressions.length ? node.quasis[0].value.cooked ?? "" : undefined;
      const said = text === undefined ? undefined : living.get(plainText(text));
      // Beside a value, as in {n}2 items, in an attribute or in a list of choices, it is something else.
      if (!said || found.has(said) || /^(?:JSXAttribute|ObjectProperty|ArrayExpression)$/.test(ancestors.at(-1)?.type ?? "")) return;
      found.set(said, node.loc?.start.line ?? 1);
    });
  return [...found].map(([text, line]) =>
    `Behavior: "${text}" is typed in as fixed text on line ${line}, so it stays the same whatever the person does. The value in it is the request's example for one moment. Keep the words, and work the value out from state while rendering.`);
}

/** The submit handler turns something down and remembers that, for a message. One worked out while rendering shows anyway. */
function turnsDown(ast: t.File, el: t.JSXOpeningElement): boolean {
  const value = attrOf(el, "onSubmit")?.value;
  let handler: t.Node | undefined = value?.type === "JSXExpressionContainer" ? value.expression : undefined;
  if (handler?.type === "Identifier") {
    const { name } = handler;
    handler = undefined;
    walk(ast, (n) => {
      if (n.type === "FunctionDeclaration" && n.id?.name === name) handler = n;
      else if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.id.name === name && n.init) handler = n.init;
    });
  }
  if (!handler) return false;
  const sets: number[] = [];
  let stops = -1;
  walk(handler, (n, ancestors) => {
    if (n.type === "CallExpression" && n.callee.type === "Identifier" && /^set[A-Z]/.test(n.callee.name)) sets.push(n.start!);
    if (n.type === "ReturnStatement" && ancestors.some((a) => a.type === "IfStatement")) stops = Math.max(stops, n.start!);
  });
  return sets.some((at) => at < stops);
}

export function wiring(code: string, file: string, topic: string): string[] {
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return [];
  }
  const problems: string[] = typedIn(ast, topic);
  walk(ast, (node, ancestors) => {
    if (node.type !== "JSXElement") return;
    const el = node.openingElement;
    const name = nameOf(el);
    const line = el.loc?.start.line ?? 1;
    const form = name === "form" || (/^[A-Z]/.test(name) && (textOf(el, "component") ?? textOf(el, "as")) === "form");
    if (form && attrOf(el, "onSubmit") && !spreads(el) && !isOn(el, "noValidate") && promisesMessage(topic) && turnsDown(ast, el)) {
      let rule: string | undefined;
      walk(node, (inner) => {
        if (rule || inner.type !== "JSXOpeningElement" || inner === el) return;
        if (isOn(inner, "required") || isOn(inner, "isRequired")) rule = "required";
        else if (/^(?:email|url)$/.test(textOf(inner, "type") ?? "")) rule = `type="${textOf(inner, "type")}"`;
        else if (attrOf(inner, "pattern")) rule = "pattern";
      });
      if (rule)
        problems.push(`Behavior: the browser answers before the component does. A field has ${rule}, so an empty or wrong entry stops the form with the browser's own popup, onSubmit on line ${line} never runs, and the message the request asks for doesn't show. Add noValidate to that form, and let its onSubmit check every field and show the message.`);
    }
    if (name !== "button" && name !== "Button") return;
    if (name === "button" && textOf(el, "type") !== "button") return;
    // A library's button is a plain one unless it says submit or sits in a form.
    if (name === "Button" && (textOf(el, "type") ?? textOf(el, "htmlType") ?? "button") !== "button") return;
    if (el.attributes.some((a) => a.type !== "JSXAttribute" || a.name.type !== "JSXIdentifier" || !LOOKS.test(a.name.name))) return;
    const off = attrOf(el, "disabled");
    if (off && (!off.value || (off.value.type === "JSXExpressionContainer" && off.value.expression.type === "BooleanLiteral" && off.value.expression.value))) return;
    // Up to the component around it: something there may handle the press.
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const up = ancestors[i];
      if (up.type === "JSXAttribute") return;
      if (up.type !== "JSXElement") continue;
      const around = nameOf(up.openingElement);
      if (/^[A-Z]/.test(around) ? !ARRANGES.test(around) : false) return;
      if (up.openingElement.attributes.some((a) => a.type === "JSXSpreadAttribute" || (a.type === "JSXAttribute" && /^on[A-Z]/.test(String(a.name.name))))) return;
      if (around === "form" || textOf(up.openingElement, "component") === "form") return;
    }
    const label = node.children.map((c) => (c.type === "JSXText" ? c.value.trim() : "")).join(" ").trim();
    problems.push(`Behavior: the button on line ${line}${label && label.length < 40 ? ` ("${label}")` : ""} has no onClick, so pressing it does nothing. Give it a handler that changes state, and show on screen what it did.`);
  });
  return [...new Set(problems)].slice(0, 3);
}
