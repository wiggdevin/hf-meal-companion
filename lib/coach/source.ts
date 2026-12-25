// What a question to Dash can be about: a recipe, a post or a meal on the page it was asked from.

/** The longest message that the server takes (lib/coach/types.ts). */
export const MESSAGE_MAX = 2000;

export type SourceFlow = "swap" | "basket" | "today" | "research" | "plan";
/** `text` is what goes with the question, word for word as Dash shows it. */
export type AskSource = { title: string; text: string; flow: SourceFlow };

/** Leaves room in one message for a question. */
const TEXT_MAX = 1500, TITLE_MAX = 80;
const cut = (words: string, max: number) => words.length <= max ? words : `${words.slice(0, max - 2).replace(/\s+\S*$/, "")} …`;
export const askSource = (title: string, text: string, flow: SourceFlow): AskSource =>
  ({ title: cut(title.replace(/\s+/g, " ").trim(), TITLE_MAX), text: cut(text.trim(), TEXT_MAX), flow });

/** The message: the question, then what it is about. */
export const withSource = (question: string, { title, text }: AskSource): string => `${question.trim()}\n\nSource · ${title}\n${text}`;
const ABOUT = /\n+Source[^\S\n]*·[^\S\n]*([^\n]*)\n?/;
/** The person's own words. What they had open can be another person's post, so nothing in it counts as said by them. */
export const questionOnly = (message: string): string => message.split(ABOUT, 1)[0];
/** The words of a saved message that its writer wrote. */
export const wordsOf = ({ role, content }: { role: string; content: string }): string => role === "user" ? questionOnly(content) : content;
/** What a message is about, or null when it is only the question. */
export function sourceIn(message: string): Pick<AskSource, "title" | "text"> | null {
  const at = ABOUT.exec(message);
  return at && { title: at[1].trim(), text: message.slice(at.index + at[0].length).trim() };
}
export const fitsOneMessage = (message: string): boolean => message.length <= MESSAGE_MAX;
