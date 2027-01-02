// In-memory intent detection, handoff event, and session state for the training-program builder card.
import { questionOnly } from "@/lib/coach/source";
import { onAccountGone } from "@/lib/device/account";

const KIND = "program(?:me)?|routine|split|plan";
const TRAINING = "training|workouts?|strength|lifting|gym|fitness|exercise|running|cardio|mobility|muscle|hypertrophy|cycling|rowing|swimming|marathon|triathlon";
const VERB = "build|make|create|design";
/** "a beginner routine", "a 3 day workout plan". What comes between, and the word itself, decide if it is about training. */
const NEW_ONE = new RegExp(`\\b(?:${VERB})\\s+(?:(?:me|us)\\s+)?(?:an?|another)\\s+((?:[\\w-]+\\s+){0,4}?)(${KIND}|workout)\\b(?!\\s+(?:meal|snack|shake|smoothie|drink|breakfast|lunch|dinner|recipe|bowl|food|summary|log|playlist|post|photo|reminder|note(?:book)?|list|entry|tracker)s?(?![\\w-]))(?=([^.?!\\n]{0,60}))`, "gi");
const NAMED = new RegExp(`\\b(?:${VERB})\\s+(?:(?:me|us|my)\\s+)?(?:new\\s+)?(?:${TRAINING})\\s+(?:${KIND})\\b`, "i");
/** "Build my program". "Make my program easier" is about the one they have. */
const MINE = /\b(?:build|create|design)\s+(?:me\s+)?my\s+(?:own\s+|new\s+|next\s+)?program(?:me)?\b/i;
/** The second plan of a request: "Make a meal plan and a workout plan". "Make time for cooking and a workout routine" asks for none. */
const SECOND = new RegExp(`(\\b(?:${VERB})\\s[^.?!\\n]{0,60}?\\b(?:${KIND}|workout|(?:check)?list)s?)\\s(?:and|plus)\\s+(?=(?:an?|another)\\s)`, "gi");
const TRAINS = new RegExp(`\\b(?:${TRAINING})\\b`, "i");
/** What a plan is for, said after it: "a plan for the gym", "a 12 week plan to get stronger". */
const TRAINS_FOR = new RegExp(`^\\s+(?:for|to|so|that)\\b(?!.*\\b(?:after|before)\\b).*?\\b(?:${TRAINING}|stronger|fitter|race(?!\\s+day)|5k|10k)\\b`, "i");
const NOT_TRAINING = /\b(?:meals?|foods?|diet|eat(?:ing)?|nutrition|breakfast|lunch|dinner|supper|snacks?|recipes?|cook(?:ing)?|grocer(?:y|ies)|shopping|sleep)\b/i;
/** "A protein plan for training" is about food. "A high protein workout plan" is one for training. */
const NUTRIENTS = /\b(?:protein|macros?|calories?|kcal|carbs?|hydration|water|electrolytes?|supplements?|creatine)\b/i, ENDS_IN_TRAINING = new RegExp(`\\b(?:${TRAINING})\\s*$`, "i");
const TIME_OF_DAY = /\b(?:bedtime|morning|evening)\b/i;
/** The builder has no plan of runs or rides. The coach makes that one (`change_runs`), so the ask for it does not count, unless they want lifting in it.
 *  "To lose weight" and "around my gym days" are not that. */
const RUNS_PLAN = new RegExp(`\\b(?:${VERB})\\s+(?:(?:me|us)\\s+)?(?:(?!(?:plan|for|to|next|with|around|and|strength|lifting|weights?|gym)\\b)[\\w-]+\\s+){0,5}?(?:running|cycling|biking|bike|run|ride)\\s+plan\\b(?!\\s+(?:with|and|plus|including)\\s+(?:[\\w-]+\\s+){0,3}?(?:strength|lift(?:ing|s)?|weights?|gym|workouts?)\\b)(?:(?!\\b(?:and|plus|then)\\s+(?:${VERB})\\b)[^.?!\\n])*`, "gi");
export const OPEN_PROGRAM_BUILDER_EVENT = "coach:open-program-builder";
export type ProgramBuilderSource = { title?: string; initialText?: string };
/** `undo` is the committed program's own Undo, gone once it can do no more; `note` is what it answered, `partly` that a routine did not come back. */
export type BuilderSessionState = {
  open: boolean; initialText?: string; done: boolean; undone: boolean; partly?: boolean; source?: ProgramBuilderSource;
  undo?: () => Promise<{ undid: "all" | "part" | "none"; message: string; again?: true }>; note?: string;
};
/** The chat that a card belongs to. A new chat is its own key, and gets its `id` when it is saved. */
export type BuilderChat = { id: string | null };

const CLOSED_SESSION: BuilderSessionState = { open: false, done: false, undone: false };
const sessions = new Map<string | BuilderChat, BuilderSessionState>();
let newChat: BuilderChat = { id: null };
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const keyOf = (chat: BuilderChat | string | null | undefined) =>
  typeof chat === "object" && chat ? chat.id ?? chat : chat?.trim() ? chat : newChat;

/** The person asks for a new training program. The builder covers the chat then, so a meal plan or "make my workout easier" is not enough.
 * What the question is about does not count: a recipe or a post can say "make this plan" too. */
export function isProgramBuilderIntent(message: string): boolean {
  const text = questionOnly(message).replace(SECOND, "$1. Make ").replace(RUNS_PLAN, " ");
  const hasQuestion = /\?\s*$/.test(text.trim()) && /\b(?:what|how|when|should|can)\b/i.test(text);
  if (/^i (?:want to|can|would like to) (?:get stronger|build (?:muscle|strength)|train|work out)\b/i.test(text)
      && /\b(?:[2-6]|two|three|four|five|six) (?:days|times) (?:a |per |each )?week\b/i.test(text)
      && !hasQuestion
      && !NOT_TRAINING.test(text) && !NUTRIENTS.test(text)
      && !/\b(?:eat|travel|traveling|away|instead|change|can.t|cannot|no gym|next|injur\w*|hurts?|pain)\b/i.test(text)) return true;
  if (NAMED.test(text) || MINE.test(text)) {
    const clauses = text.split(/[.!?\n]+/).filter((c) => NAMED.test(c) || MINE.test(c));
    if (clauses.some((c) => !/\b(?:meal|food|recipe|grocery|shopping|diet|breakfast|lunch|dinner|snack|smoothie|shake)\s+(?:plan|routine|list)\b/i.test(c)
      && !/\b(?:plan|routine|program(?:me)?|split)\s+(?:for|of)\b[^.?!\n]{0,40}\b(?:meals?|foods?|eating|diet|breakfast|lunch|dinner|groceries|nutrition|macros?|protein|calories)\b/i.test(c))) {
      return true;
    }
  }
  return [...text.matchAll(NEW_ONE)].some(([, between, what, after]) => {
    if (NOT_TRAINING.test(between) || (NUTRIENTS.test(between) && !ENDS_IN_TRAINING.test(between) && !/^workout$/i.test(what))) return false;
    if (TRAINS.test(between + what)) {
      if (/^\s+(?:(?:program(?:me)?|routine|split|plan)\s+)?(?:for|of)\b[^.?!\n]{0,40}\b(?:meals?|foods?|eating|diet|breakfast|lunch|dinner|groceries|nutrition|macros?|protein|calories)\b/i.test(after)) return false;
      return true;
    }
    if (TIME_OF_DAY.test(between)) return false;
    return !/^(?:plan|split)$/i.test(what) || (TRAINS_FOR.test(after) && !NOT_TRAINING.test(after) && !NUTRIENTS.test(after));
  });
}
export const extractSourceTitle = (text: string): string | null => /(?:^|\n)Source\s*·\s*([^\n]+)/.exec(text)?.[1]?.trim() || null;
export function splitSourceLine(content: string): { body: string; sourceLine: string | null } {
  const match = /\n+(Source\s*·\s*[^\n]+)\s*$/.exec(content);
  return match ? { body: content.slice(0, match.index), sourceLine: match[1].trim() } : { body: content, sourceLine: null };
}
export function openProgramBuilder(source?: ProgramBuilderSource): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OPEN_PROGRAM_BUILDER_EVENT, { detail: { source } }));
}
export const readBuilderSession = (chat: BuilderChat | string | null | undefined): BuilderSessionState =>
  sessions.get(keyOf(chat)) ?? CLOSED_SESSION;
export const writeBuilderSession = (chat: BuilderChat | string | null | undefined, next: BuilderSessionState): void => {
  sessions.set(keyOf(chat), next); notify();
};
export const clearBuilderSession = (): void => { sessions.clear(); newChat = { id: null }; notify(); };
/** The chat that work begins in. Keep it until the work is done: the new chat on the screen can be another one by then. */
export const builderChat = (threadId: string | null): BuilderChat => (threadId === null ? newChat : { id: threadId });
/** The new chat `from` was saved as `id`, and its open card goes with it. */
export const moveBuilderSession = (id: string, from: BuilderChat = newChat): void => {
  const card = sessions.get(from);
  if (card?.open) sessions.set(id, card);
  sessions.delete(from); from.id = id;
  if (from === newChat) newChat = { id: null };
  notify();
};
/** The coach closed before the first answer of the new chat `from`. The next new chat is another one, with a card of its own. */
export const leaveNewChat = (from: BuilderChat): void => { if (from === newChat) { newChat = { id: null }; notify(); } };
/** That first answer never came, so the chat is still a new one. Its card is back, unless the new chat now has one. */
export const returnToNewChat = (chat: BuilderChat): void => {
  if (chat.id === null && !readBuilderSession(null).open) { newChat = chat; notify(); }
};
// The cards name one person's week. They go when that person signs out.
onAccountGone(() => clearBuilderSession());
export const subscribeBuilderSession = (listener: () => void): (() => void) => {
  listeners.add(listener); return () => { listeners.delete(listener); };
};
export const closedBuilderSession = (): BuilderSessionState => CLOSED_SESSION;
