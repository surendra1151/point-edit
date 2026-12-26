/**
 * Built-in skill pack: short, accessible reference patterns for the UI that
 * styling can't make. One is picked to match the request and handed to the
 * AI as the shape to follow (in the project's own styling).
 */

export type Pattern = { name: string; keywords: RegExp; guide: string };

export const PATTERNS: Pattern[] = [
  {
    name: "Dropdown menu",
    keywords: /\b(drop ?down|menu|popover|options list|more actions|kebab|split button)\b/i,
    guide: `- Wrap trigger and menu in a relatively positioned container with a ref.
- Trigger: <button type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((o) => !o)}>.
- Menu: rendered only while open, absolutely positioned under the trigger, role="menu", id={menuId} (useId), with items as <button type="button" role="menuitem">.
- Close on Escape (keydown listener, return focus to the trigger), on a pointerdown outside the container, and after choosing an item.
- Register document listeners in useEffect only while open, and remove them in the cleanup.`,
  },
  {
    name: "Modal dialog",
    keywords: /\b(modal|dialog|popup|pop-up|lightbox|confirm(ation)? box)\b/i,
    guide: `- Prefer the native <dialog> with ref.current.showModal() / close(), aria-labelledby pointing at its heading.
- Open from a <button type="button">; close on Escape (native), a close button with aria-label, and a backdrop click if the request implies it.
- Keep focus inside while open (native dialog does this) and return focus to the opener on close.
- CSS resets (Tailwind's preflight) remove the browser's centering: give the <dialog> m-auto (or margin: auto) and a max width, and style ::backdrop (backdrop:bg-black/50).`,
  },
  {
    name: "Tabs",
    keywords: /\btabs?\b|\btabbed\b/i,
    guide: `- role="tablist" containing <button type="button" role="tab" aria-selected={active} aria-controls={panelId} id={tabId} tabIndex={active ? 0 : -1}>.
- Panels: role="tabpanel" aria-labelledby={tabId}, only the active one rendered or the others hidden.
- Arrow Left/Right move between tabs; Home/End to first/last.`,
  },
  {
    name: "Tooltip",
    keywords: /\btool ?tip|hint on hover|hover text\b/i,
    guide: `- Trigger gets aria-describedby={tooltipId} while the tooltip shows.
- Show on mouseenter and focus, hide on mouseleave, blur and Escape. role="tooltip" on the tooltip.
- Never put interactive content inside a tooltip.`,
  },
  {
    name: "Accordion / disclosure",
    keywords: /\b(accordion|collaps|expand|show more|read more|disclosure|faq)\b/i,
    guide: `- Each header is a <button type="button" aria-expanded={open} aria-controls={panelId}>.
- The panel has id={panelId} and is hidden when closed (conditional render or the hidden attribute).`,
  },
  {
    name: "Toggle switch",
    keywords: /\b(toggle|switch|on\/off)\b/i,
    guide: `- <button type="button" role="switch" aria-checked={on} onClick={() => setOn((v) => !v)}> with a visible label (text or aria-label).
- Or a real <input type="checkbox"> with a <label>.`,
  },
  {
    name: "Form field",
    keywords: /\b(input|field|form|text ?box|select|checkbox|radio|search box|textarea)\b/i,
    guide: `- Every control has a <label htmlFor> (or aria-label when there is no visible label); ids from useId.
- Controlled inputs: value + onChange with useState. Errors linked with aria-describedby and aria-invalid.
- Buttons inside forms state their type ("submit" or "button").`,
  },
];

export function patternFor(request: string): Pattern | null {
  return PATTERNS.find((p) => p.keywords.test(request)) ?? null;
}

/** Source patterns that suggest a file already implements one, for finding an example in the project. */
export const EXAMPLE_MARKERS: Record<string, RegExp> = {
  "Dropdown menu": /aria-haspopup|role=["']menu["']/,
  "Modal dialog": /<dialog\b|role=["']dialog["']|showModal\(/,
  Tabs: /role=["']tablist["']/,
  Tooltip: /role=["']tooltip["']/,
  "Accordion / disclosure": /aria-expanded/,
  "Toggle switch": /role=["']switch["']/,
  "Form field": /<label\b/,
};

/** Names a project gives its own component for a pattern. With one, the general advice would only compete with it. */
export const OWN_PARTS: Record<string, RegExp> = {
  "Dropdown menu": /^(?:Dropdown|DropdownMenu|Menu|Popover)$/,
  "Modal dialog": /^(?:Dialog|Modal|AlertDialog)$/,
  Tabs: /^Tabs$/,
  Tooltip: /^Tooltip$/,
  "Accordion / disclosure": /^(?:Accordion|Collapsible|Disclosure)$/,
  "Toggle switch": /^(?:Switch|Toggle)$/,
};

/** A component of this name comes with parts of its own, such as a dialog with its title. */
export const isPattern = (name: string) => Object.values(OWN_PARTS).some((p) => p.test(name));
