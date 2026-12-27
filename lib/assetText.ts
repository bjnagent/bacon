/** Openings of a request, matched as phrases: single words such as "your", "is" or "recipe" are in the names of real companies. */
const REQUEST = /\b(?:ignore|disregard|explain|describe|summari[sz]e|essay|poem|please|(?:write|tell|give|show|make|teach|help) (?:me|us|a|an|my)|(?:what|why|who|when|where|how|should|can|could|would) (?:is|are|was|were|do|does|did|i|we|you))\b/i;
/** "First Trust NASDAQ Clean Edge Smart Grid Infrastructure Index Fund" is ten. */
const MAX_WORDS = 12;

/**
 * Could this be the name of something to research, as opposed to a question or
 * a request? Asked before anything is spent on text we couldn't match to a
 * listing. It lets doubtful cases through: turning away a real name is worse.
 */
export function looksLikeName(text: string): boolean {
  const s = text.trim();
  return !!s && s.split(/\s+/).length <= MAX_WORDS && !/[?\r\n]/.test(s) && !REQUEST.test(s);
}

export const NOT_A_NAME = "Enter just the ticker or name, such as NVDA, Nike or gold.";
