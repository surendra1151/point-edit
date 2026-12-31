/** "Please create me a …", "I want to add a …", "I need a …", up to what it is. */
export const START = "^(?:please |can you |could you |i want to |i'd like to |let'?s )*(?:(?:create|build|generate|design|draft|make|add|insert|put)(?: me| us)?|i (?:want|need)) ";
export const LEAD = new RegExp(`${START}(?:an?|another|some|new|one|two|three|\\d+) \\w`, "i");
/** Named as a component: "create me a new component", "a weather card component". */
export const COMPONENT = /^(?:.* )?(?:an?|another|new)(?: [\w-]+){0,4}? components?\b/i;
/** Whether a request asks for one element. The canvas, which adds them, knows once it's loaded (elementAsk.ts). */
export const element = { asked: (_text: string) => false };

/**
 * A request in the command bar for something new. With a part selected,
 * "add a chart" is a change to it, unless it says it's a component.
 */
export const creates = (text: string, selected: boolean) => {
  const ask = text.trim().replace(/\s+/g, " ");
  return LEAD.test(ask) ? !selected || COMPONENT.test(ask) : /^(?:an?|new) /i.test(ask) && COMPONENT.test(ask);
};
