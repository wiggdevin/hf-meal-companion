export const MAX_RULE_LENGTH = 80;
export const LITERAL_NAME_MESSAGE =
  "Enter one literal ingredient or cuisine name per rule. Save a full sentence or a list as guidance only.";

const NOT_A_NAME = new Set([
  "i", "i'm", "im", "my", "me", "we", "our", "you", "no", "not", "never", "avoid", "avoiding", "without",
  "except", "unless", "only", "if", "when", "because", "don't", "dont", "can't", "cant", "cannot", "won't",
  "shouldn't", "allergic", "allergy", "allergies", "intolerant", "intolerance", "sensitive", "sensitivity",
  "reaction", "reactions", "react", "reacts", "eat", "eats", "eating", "ate", "is", "are", "am", "be", "get",
  "gets", "feel", "feels", "cause", "causes", "causing", "trigger", "triggers", "make", "makes", "give",
  "gives", "upset", "upsets", "bother", "bothers", "hate", "hates", "dislike", "like", "containing", "contains",
  "contain", "with", "anything", "everything", "something", "any", "all", "to", "from", "and", "or", "less",
  "than", "under", "over",
]);
const HYPHENATED_INTENT = new Set([
  "avoid", "avoiding", "without", "never", "allergic", "allergy", "allergies",
  "intolerant", "intolerance", "sensitive", "sensitivity", "reaction",
]);
const LEVELS = new Set(["low", "high"]);
const NAME_CHARACTERS = /^[\p{L}\p{M}\p{N}' -]+$/u;
const ABBREVIATION = /(^|\s)[a-z]{1,3}\.(?=\s)/gi;

export function isLiteralName(text: string): boolean {
  const normal = text.normalize("NFKC").toLocaleLowerCase("en").replace(/[\u2010\u2011]/g, "-").replace(/\u2019/g, "'");
  if (!NAME_CHARACTERS.test(normal.replace(ABBREVIATION, "$1"))) return false;
  const words = normal.split(/\s+/).filter(Boolean);
  if (words.length === 2 && LEVELS.has(words[0])) return false;
  const last = words.at(-1) ?? "";
  if (last === "free" || last.endsWith("-free")) return false;
  return words.every((w) => !NOT_A_NAME.has(w) && w.split("-").every((p) => !HYPHENATED_INTENT.has(p)));
}

export const isSavableText = (text: string): boolean =>
  [...text].length >= 2 && text.length <= MAX_RULE_LENGTH && !/[\u0000-\u001f\u007f]/u.test(text);
