/** "Please create me a …", "I want to add a …", "I need a …", up to what it is. */
const ASK = /^(?:please |can you |could you |i want to |i'd like to |let'?s )*(?:(?:create|build|generate|design|draft|make|add|insert)(?: me| us)?|i (?:want|need)) (?:an?|another|some|new|one|two|three|\d+) \w/i;
/** Named as a component: "create me a new component", "a weather card component". */
const COMPONENT = /^(?:.* )?(?:an?|another|new)(?: [\w-]+){0,4}? components?\b/i;

/**
 * A request in the command bar for something new. With a part selected,
 * "add a button" is a change to it, unless it says it's a component.
 */
export const creates = (text: string, selected: boolean) => {
  const ask = text.trim().replace(/\s+/g, " ");
  return ASK.test(ask) ? !selected || COMPONENT.test(ask) : /^(?:an?|new) /i.test(ask) && COMPONENT.test(ask);
};
