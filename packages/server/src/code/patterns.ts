/**
 * What people ask for, by the words they use for it. Each has a short guide
 * for building it so it works by keyboard and screen reader (in the project's
 * own styling), and the names projects and libraries give their own component
 * for it: with one of those, that's what to use. No library is known here.
 */

export type Pattern = {
  name: string;
  keywords: RegExp;
  /** What a component for it is called, the likeliest first. */
  parts: RegExp[];
  /** Does it too, where there's none of those. */
  instead?: RegExp;
  /** The part shows what a function sends, so that function has to be known too. */
  sent?: true;
  /** Suggests a file already has one, for finding an example in the project. */
  marker?: RegExp;
  /** How to build it. Not for what any AI writes well by itself. */
  guide?: string;
};

export const PATTERNS: Pattern[] = [
  {
    name: "Confirmation",
    keywords: /\bare you sure\b|\bconfirm(?:ation)?\b(?= (?:dialog|modal|box|step|before|first|that|the|if)|$)|\b(?:ask|warn)\b[^.]{0,40}\bbefore (?:\w+ing)\b|\bdouble[- ]check\b|\balert dialog\b/i,
    parts: [/^AlertDialog$/, /^ConfirmDialog$/],
    instead: /^(?:Dialog|Modal)$/,
    marker: /role=["\']alertdialog["\']/,
    guide: `- A native <dialog> opened with ref.current.showModal(), role="alertdialog", aria-labelledby its question and aria-describedby what will happen.
- Two buttons: the safe one first and focused when it opens, and one that names the action ("Delete account", not "OK"). Nothing happens before that one is pressed.
- CSS resets remove the browser's centering: give the <dialog> m-auto (or margin: auto) and a max width, and style ::backdrop.`,
  },
  {
    name: "Drawer / side panel",
    keywords: /\b(?:drawer|bottom sheet|side ?sheet|off-?canvas|slide-?(?:over|out)|flyout)\b|\bopens? (?:on|from) the (?:side|left|right|bottom)\b|\b(?:panel|sheet|cart|menu)\b[^.]{0,20}\bslides?\b/i,
    parts: [/^Drawer$/, /^Sheet$/, /^SlideOver$/, /^SidePanel$/],
    instead: /^(?:Dialog|Modal)$/,
    guide: `- A native <dialog> opened with showModal(), placed against its edge (margin: 0 0 0 auto and full height for the right side) and aria-labelledby its heading. The page behind is dimmed with ::backdrop.
- Slide it with a transform transition, and leave the movement out under prefers-reduced-motion.
- Close on Escape (native), with a close button that has an aria-label, and on a press on the backdrop. Focus goes back to what opened it (native).
- Its content scrolls inside (overflow-y: auto); its heading and actions stay in place.`,
  },
  {
    name: "Date picker",
    keywords: /\b(?:date|day|month|time) ?(?:range )?picker\b|\bpick (?:a|the) (?:date|day)\b|\bpick\b[^.]{0,30}\bdate\b|\bbirth(?:day|date)\b|\bdate of birth\b|\bdate (?:field|input|range)\b|\bcalendar\b/i,
    parts: [/^DatePicker$/, /^DateRangePicker$/, /^Calendar$/, /^DateInput$/],
    marker: /type=["\']date["\']|role=["\']grid["\']/,
    guide: `- To pick one date, prefer a labelled <input type="date"> with min and max: it works by keyboard and on phones.
- When a calendar has to be seen: a <table role="grid"> per month with a <button> for each day, aria-label with the full date, aria-pressed on the picked one and aria-current="date" on today. Buttons with an aria-label go to the previous and next month; arrow keys move by day and week.
- Work out days with Date and its local parts, and show them with Intl.DateTimeFormat. Never parse a shown date back.`,
  },
  {
    name: "Carousel",
    keywords: /\bcarousel\b|\bswipe through\b|\brotating\b|\bslide ?show\b|\b(?:image|photo|picture|testimonial|card)s? slider\b|\bslides? (?:with|of) \b/i,
    parts: [/^Carousel$/, /^Slider$/],
    marker: /aria-roledescription=["\']carousel["\']/,
    guide: `- A <section aria-roledescription="carousel" aria-label="…"> with a row that scrolls sideways (overflow-x: auto, scroll-snap-type: x mandatory, each slide scroll-snap-align: start), so it works by touch as well.
- Previous and next are <button type="button"> with aria-labels, that scroll the row by one slide and are disabled at the ends.
- Don't move by itself unless asked; then add a pause button, and stop on hover, focus and prefers-reduced-motion.`,
  },
  {
    name: "Search with suggestions",
    keywords: /\b(?:command (?:palette|menu|bar|box)|auto-?complete|combo ?box|type-?ahead)\b|\bsuggest(?:s|ions?)?\b[^.]{0,40}\btyp(?:e|ing)\b|\bas (?:I|you|they|one) types?\b|\bsearch\b[^.]{0,30}\bsuggest/i,
    parts: [/^Command$/, /^Combobox$/, /^Autocomplete$/],
    instead: /^(?:Search|CommandPalette)$/,
    marker: /role=["\']combobox["\']/,
    guide: `- An <input role="combobox" aria-expanded aria-controls={listId} aria-activedescendant={activeId}> with a label, over a role="listbox" of role="option" items with ids from useId.
- Arrow Up/Down move the active option while focus stays in the field; Enter picks it, Escape closes the list. A press picks with onMouseDown, before the field loses focus.
- Filter without regard to case, and say so when nothing matches.`,
  },
  {
    name: "Context menu",
    keywords: /\bcontext ?menu\b|\bright[- ]?click/i,
    parts: [/^ContextMenu$/],
    instead: /^(?:DropdownMenu|Menu)$/,
    marker: /onContextMenu/,
    guide: `- Open it in onContextMenu, after preventDefault(), at clientX and clientY (position: fixed), kept inside the window.
- role="menu" with <button type="button" role="menuitem"> items; focus the first one, Arrow Up/Down move between them.
- Close on Escape, on a press outside, on scroll and after choosing. Offer the same actions by a visible button too: phones and keyboards have no right click.`,
  },
  {
    name: "Hover card",
    keywords: /\bhover ?card\b|\bpreview\b[^.]{0,40}\bhover|\bhover\b[^.]{0,30}\b(?:preview|profile|card)\b/i,
    parts: [/^HoverCard$/],
    instead: /^(?:Popover|Tooltip)$/,
    guide: `- The trigger is a link or button, so it works by keyboard: show the card on mouseenter and focus after about 300 ms, hide it on mouseleave, blur and Escape.
- It stays open while the pointer is over the card itself. Position it absolutely in a small, relatively positioned container.
- Nothing may be only in the card: phones have no hover.`,
  },
  {
    name: "Code input",
    keywords: /\b(?:otp|one-?time (?:code|password)|pin (?:code|input)|verification code|(?:\d|four|six)[- ]digit (?:code|pin))\b/i,
    parts: [/^InputOTP$/, /^OTPInput$/, /^PinInput$/, /^InputOtp$/],
    marker: /one-time-code/,
    guide: `- One <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={6}> with a label and wide letter-spacing works with pasting and with codes phones fill in.
- With a box per digit: each has an aria-label ("Digit 1 of 6"), typing goes on to the next, Backspace in an empty one goes back, and pasting fills them all.`,
  },
  {
    name: "Popover",
    keywords: /\bpop-?over\b/i,
    parts: [/^Popover$/],
    instead: /^(?:DropdownMenu|Menu|Dropdown)$/,
    guide: `- Wrap only the trigger and the panel in a relatively positioned container with a ref, as small as the trigger (self-start w-fit in Tailwind).
- Trigger: <button type="button" aria-expanded={open} aria-controls={id}>. The panel is rendered only while open, absolutely positioned under it, with an aria-label or a heading. It holds any content, so it has no role="menu".
- Close on Escape (focus goes back to the trigger) and on a pointerdown outside. Remove document listeners in the effect's cleanup.`,
  },
  {
    name: "Select",
    keywords: /\b(?:drop ?-?down|select|picker|menu)\b[^.,]{0,20}\b(?:to|for|that lets \w+) (?:pick|choose|choosing|picking|select|selecting)\b|\b(?:choose|pick) (?:your|an?|the) [\w ]{1,30} from (?:a|the) list\b|\b(?:language|country|currency|timezone|font|theme) (?:picker|selector|chooser)\b|\bsort by\b|\bselect ?(?:box|field|menu)\b|\bdrop ?-?down (?:list )?(?:of|for) (?!actions)/i,
    parts: [/^Select$/, /^NativeSelect$/, /^Combobox$/],
    instead: /^(?:Dropdown|DropdownMenu|Menu)$/,
    marker: /<select\b|role=["\']listbox["\']/,
    guide: `- To pick one of a list, a native <select> with a <label> is right: it works by keyboard and on phones. Controlled with value and onChange, styled like the project's fields.
- With nothing picked yet, start with <option value="" disabled>Choose …</option>.
- Build your own list only when options need more than text: then a <button aria-haspopup="listbox" aria-expanded> with a role="listbox" of role="option" items with aria-selected, Arrow keys, Enter and Escape, in a container as small as the trigger.`,
  },
  {
    name: "Navigation bar",
    keywords: /\b(?:nav(?:igation)?|menu) ?-?bar\b|\bheader with (?:the )?links\b|\bnavigation menu\b|\btop nav(?:igation)?\b/i,
    parts: [/^NavigationMenu$/],
    instead: /^(?:Navbar|NavBar|Nav|AppBar|Menubar)$/,
    guide: `- A <nav aria-label="Main"> with a <ul> of links. The one for the page that's open has aria-current="page".
- Links are the project's own link component, or <a href>, never buttons with onClick.
- Where it gets too narrow the links wrap or go behind a <button aria-expanded aria-controls> with an aria-label.`,
  },
  {
    name: "Dropdown menu",
    keywords: /\b(drop ?-?down|menu|options list|more actions|kebab|three dots|actions? button|split button)\b/i,
    parts: [/^DropdownMenu$/, /^Dropdown$/, /^Menu$/],
    instead: /^Popover$/,
    marker: /aria-haspopup|role=["\']menu["\']/,
    guide: `- Wrap only the trigger and the menu in a relatively positioned container with a ref, as small as the trigger: self-start w-fit in Tailwind, or align-self: start and width: fit-content. A grid or flex row stretches its items, and a menu under a stretched container opens far below its trigger.
- Trigger: <button type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((o) => !o)}>.
- Menu: rendered only while open, absolutely positioned under the trigger, role="menu", id={menuId} (useId), with items as <button type="button" role="menuitem">.
- Look: the trigger is a control, not a call to action. Style it like the project's fields or its plain, outlined button (its border, background, text color and corners), with a down chevron at the end: an aria-hidden <svg>, or the project's icon, that turns over while open. No gradient or primary color unless the request asks for it.
- To pick one value, show the picked one on the trigger and mark it in the list. The menu is at least as wide as the trigger (min-w-full), its items change on hover and keyboard focus, and Arrow Up/Down move between them.
- Close on Escape (keydown listener, return focus to the trigger), on a pointerdown outside the container, and after choosing an item.
- Register document listeners in useEffect only while open, and remove them in the cleanup.`,
  },
  {
    name: "Modal dialog",
    keywords: /\b(modal|dialog|pop-?up|lightbox|overlay with|window (?:that|which) opens)\b/i,
    parts: [/^Dialog$/, /^Modal$/, /^AlertDialog$/],
    marker: /<dialog\b|role=["\']dialog["\']|showModal\(/,
    guide: `- Prefer the native <dialog> with ref.current.showModal() / close(), aria-labelledby pointing at its heading.
- Open from a <button type="button">; close on Escape (native), a close button with aria-label, and a backdrop click if the request implies it.
- Keep focus inside while open (native dialog does this) and return focus to the opener on close.
- CSS resets (Tailwind's preflight) remove the browser's centering: give the <dialog> m-auto (or margin: auto) and a max width, and style ::backdrop (backdrop:bg-black/50).`,
  },
  {
    name: "Tabs",
    keywords: /\btabs?\b|\btabbed\b/i,
    parts: [/^Tabs$/],
    marker: /role=["\']tablist["\']/,
    guide: `- role="tablist" containing <button type="button" role="tab" aria-selected={active} aria-controls={panelId} id={tabId} tabIndex={active ? 0 : -1}>.
- Panels: role="tabpanel" aria-labelledby={tabId}, only the active one rendered or the others hidden.
- Arrow Left/Right move between tabs; Home/End to first/last.`,
  },
  {
    name: "Tooltip",
    keywords: /\btool ?tips?\b|\bhint\b[^.]{0,20}\bhover\b|\bexplains?\b[^.]{0,30}\bhover\b|\bhover (?:text|hint)\b/i,
    parts: [/^Tooltip$/],
    marker: /role=["\']tooltip["\']/,
    guide: `- Trigger gets aria-describedby={tooltipId} while the tooltip shows.
- Show on mouseenter and focus, hide on mouseleave, blur and Escape. role="tooltip" on the tooltip.
- Never put interactive content inside a tooltip.`,
  },
  {
    name: "Accordion / disclosure",
    keywords: /\b(accordion|collaps\w*|expand\w*|show more|read more|disclosure|faqs?|frequently asked questions|questions and answers|q ?& ?a|fold(?:s|ing)? open)\b/i,
    parts: [/^Accordion$/, /^Collapsible$/, /^Collapse$/, /^Disclosure$/],
    marker: /<details\b|aria-expanded/,
    guide: `- Each header is a <button type="button" aria-expanded={open} aria-controls={panelId}>.
- The panel has id={panelId} and is hidden when closed (conditional render or the hidden attribute).`,
  },
  {
    name: "Option group",
    keywords: /\btoggle ?group\b|\bsegmented\b|\bbuttons to (?:align|switch|choose|pick)\b|\b(?:view|layout) (?:switcher|buttons)\b/i,
    parts: [/^ToggleGroup$/, /^ToggleButtonGroup$/, /^SegmentedControl$/, /^Segment(?:ed|Group)$/, /^ButtonGroup$/],
    marker: /aria-pressed/,
    guide: `- A role="group" with an aria-label around <button type="button" aria-pressed={active}> buttons, joined together. The chosen one is clear without color alone.
- An icon-only button has an aria-label.`,
  },
  {
    name: "Toggle switch",
    keywords: /\b(toggle|switch|enable or disable|on[ /-](?:and |or )?off)\b/i,
    parts: [/^Switch$/, /^Toggle$/],
    marker: /role=["\']switch["\']/,
    guide: `- <button type="button" role="switch" aria-checked={on} onClick={() => setOn((v) => !v)}> with a visible label (text or aria-label).
- Or a real <input type="checkbox"> with a <label>.`,
  },
  {
    name: "Toast",
    keywords: /\b(?:toasts?|snack ?bar)\b|\b(?:message|notification)\b[^.]{0,50}\b(?:goes away|pops up|disappears?|fades?)\b/i,
    parts: [/^Toaster$/, /^Toast$/, /^Snackbar$/, /^Sonner$/],
    instead: /^(?:useToast|Notification|Alert)$/,
    sent: true,
    guide: `- A role="status" element (role="alert" only for errors) that is always on the page and gets its text when something happens, or it isn't read out. Fixed to a corner, above everything.
- It goes away after about five seconds: a timer in useEffect with a cleanup, paused while hovered or focused. A close button with an aria-label.
- Anything the person has to act on doesn't go away by itself.`,
  },
  {
    name: "Alert",
    keywords: /\b(?:alert|callout|(?:warning|error|success|info) (?:message|box|banner|note))\b|\b(?:show|display)s? an? (?:warning|error|alert)\b|\b(?:banner that)\b/i,
    parts: [/^Alert$/, /^Callout$/],
    instead: /^(?:Banner|Notice)$/,
    guide: `- A box with an icon (aria-hidden), a short bold line and what to do about it. The kind is said in words, not by color alone.
- role="alert" only when it appears after something the person did; one that's there from the start is an ordinary <div>.`,
  },
  {
    name: "Pagination",
    keywords: /\bpagination\b|\bpage numbers\b|\bpage \d+ of \d+\b|\b(?:previous|prev) and next (?:page|button)s?\b/i,
    parts: [/^Pagination$/, /^Pager$/],
    marker: /aria-label=["\'](?:Pages|Pagination)["\']/,
    guide: `- A <nav aria-label="Pages"> with a <ul>: previous, the pages, next. The current page has aria-current="page"; previous and next are disabled at the ends.
- With many pages show the first, the last and those around the current one, with "…" between.
- Clamp the page when there are fewer results than before.`,
  },
  {
    name: "Breadcrumbs",
    keywords: /\bbread ?crumbs?\b/i,
    parts: [/^Breadcrumbs?$/],
    marker: /aria-label=["\'][Bb]readcrumbs?["\']/,
    guide: `- A <nav aria-label="Breadcrumb"> with an <ol>. All but the last are links; the last is text with aria-current="page". Separators are aria-hidden.`,
  },
  {
    name: "Slider",
    keywords: /\b(?:range )?slider\b|\b(?:price|budget) range\b|\bvolume control\b/i,
    parts: [/^Slider$/, /^RangeSlider$/],
    marker: /type=["\']range["\']/,
    guide: `- An <input type="range" min max step> with a <label>, controlled with value and onChange, and its value shown beside it (<output>). It works by keyboard and touch as it is.
- For a range from … to …, two of them, labelled "Minimum" and "Maximum", that can't pass each other.`,
  },
  {
    name: "Progress",
    keywords: /\bprogress (?:bar|ring|circle|indicator)\b|\bloading bar\b|\b(?:upload|download) progress\b/i,
    parts: [/^Progress$/, /^ProgressBar$/, /^LinearProgress$/],
    marker: /role=["\']progressbar["\']|<progress\b/,
    guide: `- role="progressbar" with aria-valuenow, aria-valuemin={0}, aria-valuemax={100} and an aria-label; the filled part's width is a style in percent, kept between 0 and 100. The number is shown as text as well.`,
  },
  {
    name: "Loading placeholder",
    keywords: /\bskeleton\b|\bloading (?:placeholder|state|screen)\b|\bshimmer\b|\bspinner\b|\bwhile (?:it's |it is )?loading\b/i,
    parts: [/^Skeleton$/],
    instead: /^(?:Spinner|Loader)$/,
    marker: /aria-busy/,
    guide: `- Boxes in the shape and size of what's coming, so nothing jumps, with a gentle pulse that stops under prefers-reduced-motion.
- The boxes are aria-hidden; what holds them has aria-busy="true" and a visually hidden "Loading…" in a role="status".`,
  },
  {
    name: "Avatar",
    keywords: /\bavatars?\b|\b(?:profile|user) (?:pictures?|photos?|images?)\b/i,
    parts: [/^Avatar$/, /^AvatarGroup$/],
  },
  {
    name: "Card",
    keywords: /\bcards?\b/i,
    parts: [/^Card$/, /^Paper$/],
  },
  {
    name: "Badge",
    keywords: /\b(?:badge|chip|pill|status (?:label|tag))s?\b/i,
    parts: [/^Badge$/, /^Tag$/, /^Chip$/],
  },
  {
    name: "Table",
    keywords: /\btable\b(?! of contents)|\bdata ?grid\b|\b(?:list|rows) (?:of|with) [\w ]{0,20}(?:with |and )?columns\b/i,
    parts: [/^Table$/, /^DataTable$/, /^DataGrid$/],
    marker: /<table\b/,
    guide: `- A real <table> with <th scope="col">, and a <caption> or aria-label that says what it lists. Numbers are right-aligned.
- What holds it scrolls sideways (overflow-x: auto) where it's too wide, not the page. An empty list says so in a row of its own.
- A column that sorts has a <button> in its <th> and aria-sort.`,
  },
  {
    name: "Checkbox",
    keywords: /\bcheck ?box(?:es)?\b|\btick(?:ed)? (?:off|box)|\bto-?do list\b|\bchecklist\b/i,
    parts: [/^Checkbox$/, /^CheckboxGroup$/],
    marker: /type=["\']checkbox["\']/,
    guide: `- A real <input type="checkbox" checked onChange> inside its <label>, so the words can be pressed too. Several that belong together are in a <fieldset> with a <legend>.`,
  },
  {
    name: "Radio group",
    keywords: /\bradio\b|\bonly one can be (?:chosen|picked|selected)\b|\bmultiple[- ]choice\b|\b(?:choose|pick|select) (?:one|between|from) (?:of )?/i,
    parts: [/^RadioGroup$/, /^Radio$/],
    marker: /type=["\']radio["\']/,
    guide: `- Real <input type="radio" name={name}> each inside its <label>, in a <fieldset> with a <legend>: arrow keys work by themselves. One name for the group, from useId.
- Shown as cards, the input is visually hidden, not removed, and the card shows has-[:checked] and focus.`,
  },
  {
    name: "Long text field",
    keywords: /\btext ?area\b|\b(?:comment|feedback) (?:box|field)\b|\bseveral lines\b|\b(?:big|large|long|multi-?line) (?:text|comment)?\s?(?:box|field|input)\b/i,
    parts: [/^Text[Aa]rea$/],
    marker: /<textarea\b/,
    guide: `- A <textarea rows={4}> with a <label>, controlled with value and onChange, resizable only up and down. A limit is shown as text and linked with aria-describedby.`,
  },
  {
    name: "Form field",
    keywords: /\b(input|field|form|text ?box|select|search box)\b/i,
    parts: [/^Input$/, /^TextField$/, /^TextInput$/, /^Form$/],
    marker: /<label\b/,
    guide: `- Every control has a <label htmlFor> (or aria-label when there is no visible label); ids from useId.
- Controlled inputs: value + onChange with useState. Errors linked with aria-describedby and aria-invalid.
- Buttons inside forms state their type ("submit" or "button").`,
  },
];

/** The request without the words that already say which part is meant: the "message" of "a warning message" isn't one of its own. */
export const withoutPatterns = (request: string, known: Pattern[]) => known.reduce((said, p) => said.replace(p.keywords, " "), request);

/** What a request is about, in the order it says so. "A dropdown to pick a country" is a select, and not a menu as well. */
export function patternsFor(request: string, limit = 3): Pattern[] {
  const taken: { from: number; to: number }[] = [];
  return PATTERNS.flatMap((pattern) => {
    const found = pattern.keywords.exec(request);
    if (!found) return [];
    const at = { from: found.index, to: found.index + found[0].length };
    if (taken.some((t) => at.from < t.to && t.from < at.to)) return [];
    taken.push(at);
    return [{ pattern, at: at.from }];
  }).sort((a, b) => a.at - b.at).slice(0, limit).map((f) => f.pattern);
}
export const patternFor = (request: string): Pattern | null => patternsFor(request).find((p) => p.guide) ?? null;

/** Of these names, the ones that are for it, the likeliest first. */
export function partsFor(pattern: Pattern, names: string[]): string[] {
  const exact = pattern.parts.flatMap((p) => names.filter((n) => p.test(n)));
  return exact.length ? exact : names.filter((n) => pattern.instead?.test(n));
}

/** A shared beginning means nothing for these: a `TextInput` isn't a part of `Text`. */
const ALONE = /^(?:Input|TextInput|TextField|Toggle|Badge|Tag|Chip|Form|Radio|Paper|Search|Nav|Menubar)$/;
/** A component of this name comes with parts of its own, such as a dialog with its title. */
export const isPattern = (name: string) => !ALONE.test(name) && PATTERNS.some((p) => [...p.parts, ...(p.instead ? [p.instead] : [])].some((r) => r.test(name)));
