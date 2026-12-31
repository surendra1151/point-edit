import type { Page } from "playwright";

/**
 * Uses the component the way a person would, and checks what the request
 * promised. Only what can be told for sure from outside: anything unclear is
 * left to the review. Findings never include text from the page.
 */

export const FRAME = "[data-frame]";
const MAX_PRESSES = 12;

export const settle = (page: Page) => page.evaluate(() => new Promise<void>((resolve) =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

/**
 * Presses each button once. A crash shows up as a page error. Pressing "Cancel" takes the "Delete" beside it away,
 * so what was seen but not pressed is brought back the way it first appeared.
 */
export async function pressEverything(page: Page, crashed: () => boolean) {
  let presses = 0;
  let waited = false;
  while (presses < MAX_PRESSES && !crashed()) {
    const pressed = await page.evaluate((frame) => {
      type Trail = { from: Map<string, HTMLElement | null>; done: Set<string>; last: HTMLElement | null; target?: string; tries: Map<string, number> };
      const trail: Trail = ((window as unknown as { peTrail?: Trail }).peTrail ??= { from: new Map(), done: new Set(), last: null, tries: new Map() });
      const nameOf = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
      const shown = Array.from(document.querySelectorAll<HTMLButtonElement>(`${frame} button:enabled`))
        .filter((b) => b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
      for (const b of shown) if (!trail.from.has(nameOf(b))) trail.from.set(nameOf(b), trail.last);
      const missed = (b: Element) => nameOf(b) === trail.target && !trail.done.has(trail.target);
      let reopened = false;
      let next: HTMLElement | undefined = shown.find(missed) ?? shown.find((b) => !b.hasAttribute("data-pe-pressed") && !trail.done.has(nameOf(b)))
        ?? shown.find((b) => !b.hasAttribute("data-pe-pressed") && !trail.target);
      if (!next) {
        const lost = [...trail.from].find(([name, opener]) => !trail.done.has(name) && (trail.tries.get(name) ?? 0) < 2 && opener?.isConnected);
        if (!lost) return false;
        trail.target = lost[0];
        trail.tries.set(lost[0], (trail.tries.get(lost[0]) ?? 0) + 1);
        reopened = true;
        next = lost[1] ?? undefined;
      }
      if (!next) return false;
      const button = next;
      button.setAttribute("data-pe-pressed", "");
      trail.done.add(nameOf(button));
      trail.last = button;
      button.click();
      return reopened ? "reopened" : "pressed";
    }, FRAME);
    if (!pressed) {
      // A dialog may take a moment to open or close.
      if (waited) break;
      waited = true;
      await page.waitForTimeout(250);
      continue;
    }
    waited = false;
    presses++;
    await (pressed === "reopened" ? page.waitForTimeout(250) : settle(page));
  }
  return presses;
}

/** The request lets someone change a quantity, and says an amount follows from it. */
export const promisesTotal = (topic: string) =>
  /quantit/i.test(topic) && /total|refund|price|cost/i.test(topic) &&
  !/wizard|multi-?step/i.test(topic) &&
  /quantity (?:limit|validation|control|stepper|picker|selector|input|field)|validate|edit|chang|adjust|cart|bag|remov/i.test(topic);

export const amounts = (page: Page) => page.evaluate((frame) =>
  (document.querySelector<HTMLElement>(frame)!.innerText.match(/[$€£¥]\s?-?\d[\d.,]*|\d[\d.,]*\s?[$€£¥]/g) ?? []).join("|"), FRAME);

/** Changes one quantity by one. "none": no control on screen; "stuck": the only values allowed are the current ones. */
const changeQuantity = (page: Page, nth: number, down: boolean) => page.evaluate(({ frame, nth, down }) => {
  const visible = (el: Element) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const name = (el: Element) => `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""} ${el.textContent ?? ""}`.trim();
  const root = document.querySelector(frame)!;
  const steppers = Array.from(root.querySelectorAll<HTMLButtonElement>("button:enabled"))
    .filter((b) => visible(b) && (/\b(?:increase|increment|plus)\b|\bone more\b/i.test(name(b)) || /^[+＋]$/.test(b.textContent?.trim() ?? "")));
  const lessers = Array.from(root.querySelectorAll<HTMLButtonElement>("button:enabled"))
    .filter((b) => visible(b) && (/\b(?:decrease|decrement|minus)\b|\bone less\b/i.test(name(b)) || /^[-−–]$/.test(b.textContent?.trim() ?? "")));
  const labelled = (el: HTMLInputElement | HTMLSelectElement) =>
    /quantit|qty/i.test(`${el.getAttribute("aria-label") ?? ""} ${el.name} ${el.id} ${Array.from(el.labels ?? []).map((l) => l.textContent).join(" ")}`);
  // A quantity may be kept as typed, in a text field. Then its label or its whole-number keyboard says what it is.
  const inputs = Array.from(root.querySelectorAll<HTMLInputElement>("input:enabled:not([readonly])"))
    .filter((i) => visible(i) && (i.type === "number" || (/^(?:text|tel)$/.test(i.type) && (i.inputMode === "numeric" || labelled(i)))));
  const selects = Array.from(root.querySelectorAll<HTMLSelectElement>("select:enabled")).filter((s) => visible(s) && labelled(s));
  const controls: (HTMLInputElement | HTMLSelectElement | HTMLButtonElement)[] = [...inputs, ...selects, ...steppers, ...lessers];
  const el = controls[nth];
  if (!el) return "none";
  if (el instanceof HTMLButtonElement) {
    el.click();
    return "changed";
  }
  let value: string;
  let first0 = false;
  if (el instanceof HTMLSelectElement) {
    const other = Array.from(el.options).find((o) => !o.selected && !o.disabled && Number(o.value) > 0);
    if (!other) return "stuck";
    value = other.value;
  } else {
    const now = Number(el.value) || 0;
    const max = el.max === "" ? Infinity : Number(el.max);
    const min = Math.max(1, Number(el.min) || 0);
    // The app may have a limit it only checks itself, so both directions get a try.
    const [first, second] = down ? [now - 1, now + 1] : [now + 1, now - 1];
    const allowed = (n: number) => n >= min && n <= max;
    // From nothing to one item always changes the total. From one to two shows whether it follows.
    if (el instanceof HTMLInputElement && now < 1 && max > 1) first0 = true;
    if (first0) value = "1";
    else if (allowed(first)) value = String(first);
    else if (allowed(second)) value = String(second);
    else return "stuck";
  }
  // React only notices a value set through the element's own setter.
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  if (first0) return "started";
  return "changed";
}, { frame: FRAME, nth, down });

/** Opens what's closed, ticks what's offered, then tries other buttons, one step at a time. */
const reveal = (page: Page) => page.evaluate((frame) => {
  const visible = (el: Element) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const root = document.querySelector(frame)!;
  const fresh = <T extends Element>(css: string) => Array.from(root.querySelectorAll<T>(`${css}:not([data-pe-tried])`)).filter(visible);
  const away = /remove|delete|clear|close|cancel|dismiss|reset|undo|checkout|submit|confirm|empty/i;
  const next = fresh<HTMLElement>("[aria-expanded=false]")[0] ?? fresh<HTMLElement>("input[type=checkbox]:enabled:not(:checked)")[0] ??
    fresh<HTMLSelectElement>("select:enabled").find((s) => !s.value) ??
    fresh<HTMLElement>("button:enabled").find((b) => !away.test(`${b.getAttribute("aria-label") ?? ""} ${b.textContent}`));
  next?.setAttribute("data-pe-tried", "");
  if (next instanceof HTMLSelectElement) {
    const option = Array.from(next.options).find((o) => o.value && !o.disabled);
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(next, option?.value ?? "");
    next.dispatchEvent(new Event("change", { bubbles: true }));
  } else next?.click();
  return !!next;
}, FRAME);

/** A total that doesn't follow the quantity, or a quantity nobody can reach. */
export async function checkTotal(page: Page, crashed: () => boolean): Promise<string[]> {
  let found = false;
  let shown = false;
  let priced = false;
  for (let step = 0; step < 10 && !crashed(); step++) {
    for (let turn = 0; turn < 12 && !crashed(); turn++) {
      const before = await amounts(page);
      shown ||= !!before;
      priced ||= /[1-9]/.test(before);
      const did = await changeQuantity(page, turn >> 1, turn % 2 === 1);
      if (did === "none") break;
      if (did === "stuck") return [];
      found = true;
      await settle(page);
      if (did !== "started" && !crashed() && (await amounts(page)) !== before) return [];
    }
    if (crashed() || !(await reveal(page))) break;
    await settle(page);
  }
  if (crashed()) return [];
  // Amounts written some other way ("30 USD") can't be followed, and items without a control we know may have their own.
  if (found ? !shown : priced) return [];
  return [found
    ? "Behavior: changing a quantity doesn't change any amount on screen. Compute the total from the current quantities."
    : "Behavior: no quantity control can be reached. Start with realistic sample items, so quantities and totals can be used right away."];
}

export const promisesConfirmation = (topic: string) => /confirm/i.test(topic) && !/wizard|multi-?step/i.test(topic);

/** Fills in the form, or the whole component when it has none, and presses its main button. Nothing at all changing on screen can't be a confirmation. */
export async function checkConfirmation(page: Page, crashed: () => boolean, checkout = false): Promise<string[]> {
  let dialog = false;
  page.on("dialog", (d) => {
    dialog = true;
    void d.dismiss().catch(() => {});
  });
  const fill = () => page.evaluate((frame) => {
    const form = document.querySelector<HTMLElement>(`${frame} form`) ?? document.querySelector<HTMLElement>(frame)!;
    const set = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    for (const el of Array.from(form.querySelectorAll("input, select, textarea"))) {
      if (el instanceof HTMLSelectElement && !el.disabled && !el.value)
        set(el, Array.from(el.options).find((o) => o.value && !o.disabled)?.value ?? "");
      else if (el instanceof HTMLTextAreaElement && !el.disabled && !el.value) set(el, "Sample text");
      else if (el instanceof HTMLInputElement && !el.disabled && !el.readOnly) {
        if (el.type === "checkbox" && !el.checked) el.click();
        else if (el.type === "email" && !el.value) set(el, "person@example.com");
        else if (el.type === "number" && !el.value) set(el, el.min || "1");
        else if (el.type === "text" && !el.value) set(el, /^(?:numeric|decimal)$/.test(el.inputMode) ? "1" : "Sample");
      }
    }
    return true;
  }, FRAME);
  if (checkout) {
    // Probe a conventional checkout independently of the generated plan. Do not
    // infer failure if controls have unfamiliar labels or navigation is blocked.
    for (let i = 0; i < 5 && !crashed(); i++) {
      await fill();
      await settle(page);
      const action = await page.evaluate(frame => {
        const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(frame + " button:enabled"))
          .filter(b => b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
        if (buttons.some(b => /^(?:confirm|place order|buy now|submit order)\b/i.test(b.innerText.trim()))) return "ready";
        const next = buttons.find(b => /^(?:next|continue|proceed)\b/i.test(b.innerText.trim()));
        next?.click();
        return next ? "next" : "unknown";
      }, FRAME);
      if (action === "ready") break;
      if (action === "unknown" || i === 4) return [];
      await settle(page);
    }
  } else await fill();
  if (crashed()) return [];
  await settle(page);
  // Without button labels: "Processing…" on the button, and then nothing, confirms nothing.
  const said = () => page.evaluate(() => {
    const labels = new Set(Array.from(document.querySelectorAll<HTMLElement>("button")).flatMap((b) => b.innerText.split("\n")).map((t) => t.trim()));
    return document.body.innerText.split("\n").map((t) => t.trim()).filter((t) => t && !labels.has(t)).join("\n");
  });
  const buttons = () => page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("button")).map((b) => b.innerText).join("\n"));
  const before = await said();
  const labelled = await buttons();
  const sent = await page.evaluate(({ frame, checkout }) => {
    const form = document.querySelector<HTMLFormElement>(`${frame} form`);
    const button = checkout
      ? Array.from(document.querySelectorAll<HTMLButtonElement>(frame + " button:enabled"))
        .find(b => b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && /^(?:confirm|place order|buy now|submit order)\b/i.test(b.innerText.trim()))
      : form
      ? form.querySelector<HTMLElement>("button[type=submit]:enabled, button:not([type]):enabled, input[type=submit]:enabled")
      : Array.from(document.querySelectorAll<HTMLElement>(`${frame} button:enabled`)).filter((b) =>
          b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && /^(?:add(?: to \w+)?|confirm|submit|save|send|book|place order|buy(?: now)?|invite)\b/i.test(b.innerText.trim())).at(-1);
    if (!button || (form && !form.checkValidity())) return false;
    button.click();
    return true;
  }, { frame: FRAME, checkout });
  if (!sent) return [];
  // A pretend request may take a moment.
  for (let i = 0; i < 15 && !crashed() && !dialog; i++) {
    if ((await said()) !== before) return [];
    await page.waitForTimeout(100);
  }
  // A button that ends up saying "Added" does confirm. One that's still busy, or back to how it was, doesn't.
  const now = crashed() ? "" : await buttons();
  if (now !== labelled && !/(?:ing|…|\.\.\.)\s*$/im.test(now)) return [];
  return crashed() || dialog ? [] : ["Behavior: pressing the main button with valid values changes nothing on screen, or only a busy label. Show the confirmation the request asks for."];
}

export const promisesUndo = (topic: string) => /\bundo\b/i.test(topic) && /remov|delet/i.test(topic);

/** Removes an item and takes it back. What was there has to be there again. */
export async function checkUndo(page: Page, crashed: () => boolean): Promise<string[]> {
  const press = (pattern: string) => page.evaluate(({ frame, pattern }) => {
    const button = Array.from(document.querySelectorAll<HTMLElement>(`${frame} button:enabled`)).find((b) =>
      b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && new RegExp(pattern, "i").test(`${b.getAttribute("aria-label") ?? ""} ${b.innerText}`));
    button?.click();
    return !!button;
  }, { frame: FRAME, pattern });
  const state = async () => ({
    items: await page.evaluate((frame) => Array.from(document.querySelectorAll<HTMLElement>(`${frame} button`)).filter((b) => /\b(?:remove|delete)\b/i.test(`${b.getAttribute("aria-label") ?? ""} ${b.innerText}`)).length, FRAME),
    amounts: await amounts(page),
  });
  for (let step = 0; step < 10 && !crashed(); step++) {
    const before = await state();
    if (await press("\\b(?:remove|delete)\\b")) {
      await settle(page);
      // It asks first, or that button takes one away rather than the whole item.
      if (crashed() || (await state()).items >= before.items) return [];
      if (!(await press("\\bundo\\b"))) return ["Behavior: after removing an item nothing on screen offers to undo it. Show an Undo button."];
      await settle(page);
      const after = await state();
      return crashed() || (after.items === before.items && after.amounts === before.amounts) ? []
        : ["Behavior: Undo doesn't bring back the removed item with its quantity and amounts. In the remove handler itself, save the items as they were before removing, and put exactly those back."];
    }
    if (!(await reveal(page))) return [];
    await settle(page);
  }
  return [];
}

/** Words that make a sentence about later, or about one case, rather than about how it begins. */
const LATER = /\b(?:if|when|whenever|while|once|after|afterwards|until|unless|then|for|instead|otherwise|without|with no|above|below|under|over|more than|less than|as in|such as|like|e\.g|or|at none|each|every|per|press\w*|click\w*|chang\w*|updat\w*|turns?|becomes?)\b/i;

/** Texts the request puts on screen from the very beginning. Only plain statements count: `with "12 days left"`, `Show "Total: $25.00"`, `starts empty with "Nothing yet"`. */
export function startingTexts(topic: string): string[] {
  const found: string[] = [];
  const quotes: string[] = [];
  const marked = topic.replace(/["“]([^"“”\n]{2,60})["”]/g, (_, text: string) => `«${quotes.push(text) - 1}»`);
  marked.split(/(?<=[.!?;])\s+|\n+/).forEach((sentence, i) => {
    const plain = sentence.replace(/«\d+»/g, " ");
    const said = (pattern: RegExp) => [...sentence.matchAll(pattern)].flatMap((m) => [...m[0].matchAll(/«(\d+)»/g)].map((q) => quotes[Number(q[1])]));
    if (/^\W*(?:it |the \w+ )?(?:starts?|begins?|opens?)\b/i.test(sentence) && !LATER.test(plain)) found.push(...said(/\b(?:with|at|as|on|showing|says?|shows?)\s+«\d+»/gi));
    if (LATER.test(plain)) return;
    // Without a number it may as well be a label, a title or a button, and those have checks of their own.
    const counts = (list: string[]) => found.push(...list.filter((text) => /\d/.test(text)));
    if (/^\W*(?:it )?(?:shows?|displays?)\s+«/i.test(sentence)) counts(said(/shows?\s+«\d+»(?:(?:,| and|, and)\s+«\d+»)*|displays?\s+«\d+»(?:(?:,| and|, and)\s+«\d+»)*/gi));
    if (i === 0) counts(said(/\b(?:with|says?|shows?)\s+«\d+»/gi));
  });
  return [...new Set(found)].slice(0, 4);
}

/** Whether it begins the way the request says. The words may be anywhere, so only a value or word that is nowhere counts. */
export async function checkStart(page: Page, topic: string): Promise<string[]> {
  const texts = startingTexts(topic);
  const shown = await page.evaluate((frame) => [
    document.body.innerText, ...Array.from(document.querySelectorAll<HTMLInputElement>(`${frame} :is(input,select,textarea)`)).map((e) => `${e.value} ${e.placeholder ?? ""}`),
    ...Array.from(document.querySelectorAll(`${frame} [aria-label]`)).map((e) => e.getAttribute("aria-label")),
  ].join(" "), FRAME);
  // It may be behind a tab or in a part that isn't open yet.
  if (await page.locator(`${FRAME} :is([aria-selected=false],[aria-expanded=false]:not([role=combobox],[aria-haspopup=listbox]))`).count()) return [];
  const words = (text: string) => text.toLowerCase().match(/\d+(?:[.,:]\d+)*|\p{L}+/gu) ?? [];
  const has = new Set(words(shown));
  return texts.filter((text) => words(text).some((w) => !has.has(w))).slice(0, 2).map((text) =>
    `Behavior: the request says it begins with "${text}", but that isn't on screen at first. Begin exactly as the request describes: its own numbers and items, and no sample entries, choices or presses that it doesn't mention.`);
}

/** Clicks checkboxes and switches where a person would, with a real pointer. The keyboard may work where the pointer doesn't. */
export async function checkToggles(page: Page, crashed: () => boolean): Promise<string[]> {
  let tried = 0;
  for (let nth = 0; nth < 4 && !crashed(); nth++) {
    const look = () => page.evaluate(({ frame, nth }) => {
      const all = Array.from(document.querySelectorAll<HTMLElement>(`${frame} :is(input[type=checkbox],button[role=switch],button[role=checkbox])`))
        .filter((e) => !(e as HTMLInputElement).disabled && e.getAttribute("aria-disabled") !== "true" && !(e as HTMLInputElement).readOnly);
      const e = all[nth] as HTMLInputElement | undefined;
      if (!e) return null;
      const spots: [number, number][] = [];
      const add = (el: Element, own: boolean) => {
        el.scrollIntoView({ block: "center" });
        const b = el.getBoundingClientRect();
        if (b.width < 6 || b.height < 6) return;
        const [x, y] = [b.left + b.width / 2, b.top + b.height / 2];
        const top = document.elementFromPoint(x, y);
        if (top && (el.contains(top) || (own && !!top.closest("label")?.contains(el)))) spots.push([x, y]);
      };
      add(e, true);
      const label = e.closest("label") ?? e.labels?.[0];
      if (label && !label.querySelector("a,button,select,input:not([type=checkbox])")) for (const part of [...Array.from(label.children), label]) add(part, false);
      return { spots: spots.slice(0, 4), on: e.checked ?? e.getAttribute("aria-checked"), said: document.body.innerText };
    }, { frame: FRAME, nth });
    const before = await look();
    if (!before) break;
    if (!before.spots.length) continue;
    tried++;
    for (const [x, y] of before.spots) {
      await page.mouse.click(x, y);
      await settle(page);
      await page.waitForTimeout(60);
      const after = await look();
      // Anything at all happening is an answer, such as a message that says why not.
      if (crashed() || !after || after.on !== before.on || after.said !== before.said) return [];
    }
  }
  return tried ? ["Behavior: clicking a checkbox or switch does nothing. Tie its label to it and update its state in the change handler. If it is made of parts (root, hidden input, control, label), give no part an id of its own: the root ties them together."] : [];
}

export const promisesRemoval = (topic: string) => /\b(?:delet|remov)\w*/i.test(topic) && !/\b(?:undo|quantit\w*)\b/i.test(topic);

/** Deletes something, says yes when asked, and looks whether anything is gone. */
export async function checkRemoval(page: Page, crashed: () => boolean): Promise<string[]> {
  const state = () => page.evaluate((frame) => {
    const root = document.querySelector<HTMLElement>(frame)!;
    return {
      lines: root.innerText.split("\n").map((l) => l.trim()).filter(Boolean),
      count: root.querySelectorAll("li,tr,input,button").length,
      asking: Array.from(document.querySelectorAll("dialog[open],[role=dialog],[role=alertdialog]")).some((d) => d.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })),
    };
  }, FRAME);
  const press = (inDialog: boolean) => page.evaluate(({ frame, inDialog }) => {
    const seen = (b: Element) => b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const roots = inDialog ? Array.from(document.querySelectorAll("dialog[open],[role=dialog],[role=alertdialog]")).filter(seen) : [document.querySelector(frame)!];
    const button = roots.flatMap((r) => Array.from(r.querySelectorAll<HTMLButtonElement>("button:enabled"))).filter((b) => seen(b) &&
      (inDialog ? /^(?:yes|ok|confirm|delete|remove)\b/i : /^(?:delete|remove)\b/i).test((b.getAttribute("aria-label") ?? b.innerText).trim())).at(inDialog ? -1 : 0);
    button?.click();
    return !!button;
  }, { frame: FRAME, inDialog });
  const first = await state();
  if (first.asking) return [];
  if (!(await press(false))) {
    // Something may have to be chosen first.
    const chosen = await page.evaluate((frame) => {
      const boxes = Array.from(document.querySelectorAll<HTMLInputElement>(`${frame} input[type=checkbox]:enabled`));
      const one = boxes.find((b) => !b.checked && !/\ball\b/i.test(`${b.getAttribute("aria-label") ?? ""} ${Array.from(b.labels ?? []).map((l) => l.textContent).join(" ")}`));
      one?.click();
      return !!one;
    }, FRAME);
    await settle(page);
    if (!chosen || crashed() || !(await press(false))) return [];
  }
  await page.waitForTimeout(250);
  if (crashed()) return [];
  if ((await state()).asking) {
    if (!(await press(true))) return [];
    await page.waitForTimeout(300);
  }
  const after = await state();
  if (crashed() || after.asking) return [];
  const left = [...after.lines];
  const gone = first.lines.some((line) => {
    const at = left.indexOf(line);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
  // Something new may be a second question, asked in place.
  return gone || after.count !== first.count || left.length ? [] : ["Behavior: deleting removes nothing: everything is still on screen afterwards. Keep the list in state, and take the item out of it in the handler that confirms the deletion."];
}

/** Opens something under a button: a menu, a list of options. */
export const opensList = (code: string) => /aria-haspopup|role=["'{]+(?:menu|listbox)["'}]/.test(code);

/**
 * A menu opens at its button, also where a grid or a row stretches the component. Alone on a page its box is as small
 * as the button, so there it looks right either way.
 */
export async function checkPopups(page: Page, crashed: () => boolean): Promise<string[]> {
  const triggers = page.locator(`${FRAME} :is([aria-haspopup]:not([aria-haspopup=dialog],[aria-haspopup=false]))[aria-expanded=false]:enabled:visible`);
  const count = Math.min(await triggers.count(), 3);
  // A closed one counts again as soon as it closes, so each is held on to.
  const held = await Promise.all(Array.from({ length: count }, (_, i) => triggers.nth(i).elementHandle()));
  for (const trigger of held) {
    if (crashed() || !trigger) break;
    await trigger.click();
    await settle(page);
    /** Pixels between the button and what it opened. Null when that isn't placed by a box around both: a library, or a sheet, works out its own place. */
    const gap = () => trigger.evaluate((button) => {
      const seen = (e: Element) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      const named = document.getElementById(button.getAttribute("aria-controls") ?? "");
      const list = named && seen(named) ? named : Array.from(document.querySelectorAll("[role=menu],[role=listbox]")).find(seen);
      let placed: Element | null | undefined = list;
      while (placed && getComputedStyle(placed).position !== "absolute") placed = placed.parentElement;
      const around = (placed as HTMLElement | null | undefined)?.offsetParent;
      if (!placed || !around || around === document.body || !around.contains(button) || placed.contains(button)) return null;
      const [b, p] = [button.getBoundingClientRect(), placed.getBoundingClientRect()];
      return Math.round(Math.max(p.top - b.bottom, b.top - p.bottom, p.left - b.right, b.left - p.right, 0));
    });
    const alone = await gap();
    if (alone !== null) {
      const style = await page.addStyleTag({ content: "[data-frame]>pe-root{display:grid!important;grid-template-columns:minmax(0,1fr)!important;height:600px!important}" });
      await settle(page);
      const stretched = await gap();
      await style.evaluate((e) => (e as Element).remove());
      if (alone > 48)
        return [`Behavior: the list opens ${alone}px away from its button. Put the button and the list alone in a relatively positioned box, and place the list right at the button (top: 100% with a small margin).`];
      if (stretched !== null && stretched > alone + 48)
        return ["Behavior: in a grid or a row that stretches this component, the list opens far below its button, because the positioned box around them grows with the row. Keep that box as small as the button: add self-start w-fit to it (align-self: start; width: fit-content), or put the button and the list in a box of their own with position: relative."];
    }
    await page.keyboard.press("Escape");
    await settle(page);
  }
  return [];
}

export const opensOver = (code: string) => /dialog|modal|drawer|sheet/i.test(code);

/** Something open from the start whose own Close button leaves it open: whether it's open is only given from outside, and nothing here does. */
export async function checkClose(page: Page, crashed: () => boolean): Promise<string[]> {
  const over = page.locator("dialog[open]:visible, [role=dialog]:visible, [role=alertdialog]:visible").first();
  if (crashed() || !(await over.count())) return [];
  const close = over.getByRole("button", { name: /^\s*(?:close|cancel|dismiss|×|✕|✖)/i }).first();
  if (!(await close.count())) return [];
  const label = ((await close.getAttribute("aria-label")) ?? (await close.innerText())).trim().slice(0, 40);
  await close.click();
  await settle(page);
  return (await over.count()) && (await close.count())
    ? [`Behavior: it is open from the start and its "${label}" button doesn't close it. Keep whether it's open in the component's own state, closed at first, with a button that opens it.`]
    : [];
}
