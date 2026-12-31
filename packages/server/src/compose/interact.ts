import type { Page } from "playwright";

// Exercise real browser events in the offline preview only. Never expose field contents.
export async function interact(page: Page) {
  const actions: string[] = [];
  const problems: string[] = [];
  const frame = page.locator("[data-frame]");
  // Check explicit accessible relationships against the live, rendered tree.
  const broken = await frame.evaluate(root => {
    const ids = new Map<string, number>();
    for (const e of Array.from(root.querySelectorAll("[id]"))) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
    const failures = new Set<string>();
    for (const node of Array.from(root.querySelectorAll("[aria-labelledby],[aria-describedby],[aria-controls]"))) {
      for (const attr of ["aria-labelledby", "aria-describedby", "aria-controls"]) {
        const value = node.getAttribute(attr)?.trim();
        // What isn't open yet may not be drawn yet: a closed menu, or the panel of a tab that isn't selected.
        if (!value || (attr === "aria-controls" && (node.getAttribute("aria-expanded") === "false" || node.getAttribute("aria-selected") === "false"))) continue;
        const refs = value.split(/\s+/);
        if (refs.some(id => (ids.get(id) ?? 0) > 1)) failures.add(attr + " references a duplicate ID. Give each instance a unique target.");
        if (refs.every(id => !document.getElementById(id))) failures.add(attr + " has no rendered target. Match it to an existing ID.");
      }
    }
    return [...failures];
  });
  problems.push(...broken);
  const settle = () => page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  page.setDefaultTimeout(1200);
  const field = frame.locator('input:is([type=email],[type=search],[type=text],:not([type])):enabled:not([readonly]):visible, textarea:enabled:not([readonly]):visible').first();
  if (await field.count()) {
    await field.fill((await field.getAttribute("type")) === "email" ? "demo@example.test" : "test");
    await settle();
    actions.push("input");
    // One for a code or an amount takes digits only, and letters are rightly left out.
    if (await field.count() && !(await field.inputValue())) {
      await field.fill("1");
      await settle();
    }
    if (await field.count() && !(await field.inputValue())) problems.push("Editable text field discards input. Check controlled state.");
  }
  const select = frame.locator("select:enabled:visible").first();
  if (await select.count()) {
    const index = await select.evaluate(el => Array.from((el as HTMLSelectElement).options)
      .findIndex(o => !o.selected && !o.disabled && !o.closest("optgroup:disabled") && !!o.value));
    if (index >= 0) {
      await select.selectOption({ index });
      await settle();
      actions.push("select");
    }
  }
  const toggle = frame.locator('input[type=checkbox]:enabled:visible').first();
  if (await toggle.count() && await toggle.getAttribute("aria-disabled") !== "true") {
    const handle = await toggle.elementHandle();
    const checked = await toggle.isChecked();
    await toggle.press("Space");
    await settle();
    actions.push("checkbox");
    if (handle && await handle.evaluate((el, was) => el.isConnected && (el as HTMLInputElement).checked === was, checked))
      problems.push("Checkbox does not toggle with Space. Check disabled state and onChange.");
  }
  const buttons = frame.locator('button:enabled:visible:not([aria-disabled=true])');
  const stateful = buttons.and(page.locator('[aria-expanded=false],[aria-pressed],[role=tab][aria-selected=false]'));
  const button = await stateful.count() ? stateful.first() : buttons.first();
  if (await button.count()) {
    const handle = await button.elementHandle();
    const attr = await button.evaluate(el => ["aria-expanded","aria-pressed","aria-selected"].find(a => el.hasAttribute(a)));
    const before = attr && await button.getAttribute(attr);
    await button.press("Enter");
    await settle();
    actions.push("button");
    if (attr && handle && before === "false" && await handle.evaluate((el,key) => el.isConnected && el.getAttribute(key) === "false", attr))
      problems.push(`Enter did not activate the button with ${attr}=false. Update the control's state.`);
    const dialog = page.locator("dialog[open]:visible").first();
    if (await dialog.count()) {
      await page.keyboard.press("Escape");
      await settle();
      actions.push("escape");
      if (await dialog.count()) problems.push("Open dialog did not dismiss on Escape.");
    }
  }
  return { actions, problems };
}
