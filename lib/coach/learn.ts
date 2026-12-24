/**
 * What the coach learns from a message (docs/specs/coach-account-memory.md). Pure.
 * The model proposes lines "topic|fact|quote|id"; this file decides. A fact is kept only when the
 * person's own words of this turn carry it, and a fact about health or people is asked about first.
 */
import { z } from "zod";
import { checkFact, FACT_TOPICS, factWords, type CoachFact, type FactTopic, type MemoryOp } from "@/lib/coach/account-memory";
import type { MemoryAsk } from "@/lib/coach/memory-note";
import { mentionsSymptom } from "@/lib/profile/taste-safety";

export const LEARN_MAX = 3, LEARN_LINE_MAX = 480;
export const learnWireSchema = z.array(z.string().max(LEARN_LINE_MAX)).max(LEARN_MAX);
/** A line that is too long or no text is dropped: it never costs the turn. */
export const learnParseSchema = z.preprocess(
  (v) => Array.isArray(v) ? v.filter((e) => typeof e === "string" && e.length <= LEARN_LINE_MAX).slice(0, LEARN_MAX) : v, z.array(z.string()));

/** `known`: the message told a fact that the memory has already. */
export type Learned = { ops: MemoryOp[]; asks: MemoryAsk[]; known?: true };
/** `onCard`: a card or a change of this turn already keeps the taste where the meals use it. */
export type Told = { message: string; lastCoach: string | null; facts: readonly CoachFact[]; onCard: boolean };

/** Words that carry no fact by themselves, the verbs that only frame a taste included. */
const EMPTY = new Set(("a an the and or but so of to in on at for with by from as my mine me i im ive id he they we us our it its this that these those there is are am was were be been being do does did have has had having "
  + "will would can could may might must shall should not no never none nothing dont doesnt didnt isnt arent wont cant cannot without any some much many more most very really just also only too about around usually often always sometimes generally now "
  + "like love enjoy prefer hate dislike want need get got keep make take go going yes yeah yep ok okay sure please thanks remember forget know tell person user people").split(" "));
const NUMBER: Record<string, string> = Object.fromEntries("zero one two three four five six seven eight nine ten eleven twelve".split(" ").map((w, i) => [w, String(i)]));
const AGAINST = /\b(?:no|not|never|none|nothing|without|cannot|\w+nt|hates?|dislikes?|avoids?|skips?|skipp\w+|stop\w*|quits?|off|free|less|rarely|hardly|gave up|any ?more|no longer)\b/;
const SENSITIVE = /\b(?:asthma|diabet\w*|pregnan\w*|breastfeed\w*|medic\w*|pills?|tablets?|doctors?|physio\w*|surger\w*|operation|injur\w*|condition|disease|disorder|syndrome|blood|cholesterol|cancer|chemo|depress\w*|therap\w*|diagnos\w*|insulin|heart|kidneys?|liver|thyroid|arthritis|adhd|autis\w*|menopaus\w*|periods?|disab\w*|wheelchair|addict\w*|smok\w*|christian|catholic|muslim|jewish|hindu|buddhis\w*|church|mosque|gay|lesbian|bisexual|transgender|politic\w*|visa|immigra\w*|salary|debts?)\b/;
const PEOPLE = /\b(?:wife|husband|partner|spouse|girlfriend|boyfriend|fiance\w*|mother|mom|mum|father|dad|parents?|sons?|daughters?|kids?|child|children|baby|babies|toddler|brothers?|sisters?|siblings?|grand\w+|aunt|uncle|cousins?|nieces?|nephews?|friends?|roommates?|flatmates?|housemates?|colleagues?|coworkers?|boss|neighbou?rs?|family)\b/;
const FORGET = /\b(?:forget|delete|remove|erase)\b/, OVER = /\b(?:no longer|any ?more|not true|wrong|stopped|used to|dont|doesnt|isnt|not)\b/;

const spaced = (text: string) => factWords(text).replace(/(\d)(?=[a-z])/g, "$1 ");
function stem(word: string): string {
  const cut = word.replace(/ies$/, "y").replace(/(?<=\w{3})(?:ing|ed|es|s)$/, "").replace(/([^aeiou\d])\1$/, "$1");
  return cut.length > 3 ? cut.replace(/e$/, "") : cut;
}
const tokens = (text: string) => spaced(text).split(" ").filter(Boolean).map((w) => NUMBER[w] ?? w);
const content = (text: string) => tokens(text).filter((w) => !EMPTY.has(w)).map(stem).filter((w) => !EMPTY.has(w));
const numbers = (text: string) => tokens(text).filter((w) => /^\d+$/.test(w));
const share = (a: string, b: string) => { const known = new Set(content(b)); return content(a).some((w) => known.has(w)); };
/** The same words in another order are the same fact. */
export const sameFact = (a: string, b: string) => factWords(a) === factWords(b)
  || ([...new Set(content(a))].sort().join(" ") === [...new Set(content(b))].sort().join(" ") && AGAINST.test(factWords(a)) === AGAINST.test(factWords(b)));
/** The pieces keep their spaces, so joined they are the text again; "6.30" is one word. */
const sentences = (text: string) => text.split(/(?<=[.!?])(?=\s)|(?=\n)/);
const holds = (text: string, words: string) => ` ${spaced(text)} `.includes(` ${words} `);

const QUESTION = /^(?:and |but |so |ok |hey )?(?:should|shall|do|does|did|can|could|would|will|is|are|am|was|were|has|have|what|whats|when|why|how|where|who|which)\b/;
const SUPPOSED = /^(?:and |but |so |what )?(?:if|suppose|supposing|imagine|assuming|say|maybe|perhaps)\b/;
const ONCE = /\b(?:today|tonight|tomorrow|yesterday|this (?:morning|afternoon|evening|week|weekend|time)|last (?:night|week)|right now|just now)\b/, SINCE = /\b(?:from|starting|since|remember)\b/;
/** A question, a supposition and one day's plan tell nothing that stays true. */
function lasting(message: string, words: string): boolean {
  const sentence = (sentences(message).find((s) => holds(s, words)) ?? message).trim(), clauses = sentence.split(/[,;:]\s|\s[–—-]\s/);
  const at = clauses.findIndex((c) => holds(c, words)), clause = factWords(at < 0 ? sentence : clauses[at]), asks = sentence.endsWith("?") && !/\bremember\b/i.test(sentence);
  if (asks && (at < 0 || at === clauses.length - 1 || QUESTION.test(clause))) return false;
  return !SUPPOSED.test(clause) && (!ONCE.test(clause) || SINCE.test(clause));
}

/** Do the person's words carry this fact? For a short answer, the question it answers counts too. */
function said(fact: string, quote: string, { message, lastCoach }: Told): boolean {
  const words = spaced(quote);
  if (!words || !holds(message, words) || !lasting(message, words)) return false;
  const asked = tokens(message).length <= 6 ? sentences(lastCoach ?? "").filter((s) => s.trim().endsWith("?")).join(" ") : "";
  if (AGAINST.test(factWords(fact)) !== AGAINST.test(factWords(`${quote} ${asked}`))) return false;
  const known = new Set(content(`${message} ${asked}`)), mine = content(fact), counted = new Set(numbers(`${message} ${asked}`));
  const carried = mine.filter((w) => known.has(w)).length;
  return carried > 0 && carried * 2 >= mine.length && numbers(fact).every((n) => counted.has(n));
}
const isFoodRule = (text: string) => { const c = checkFact(text); return !c.ok && c.why === "food_rule"; };
const askFirst = (topic: FactTopic, text: string) => topic === "health" || topic === "people" || SENSITIVE.test(factWords(text)) || PEOPLE.test(factWords(text)) || mentionsSymptom(text);

export function learnFrom(lines: readonly string[] | undefined, told: Told, newId: () => string): Learned {
  const ops: MemoryOp[] = [], asks: MemoryAsk[] = [], used = new Set<string>();
  let known = false;
  for (const line of (lines ?? []).slice(0, LEARN_MAX)) {
    const parts = line.split("|").map((p) => p.trim());
    if (parts.length < 3 || parts.length > 4) continue;
    const [kind, raw, quote, ref = ""] = parts, topic = FACT_TOPICS.find((t) => t === kind.toLowerCase()) ?? "life";
    const old = /^m\d+$/i.test(ref) ? told.facts[Number(ref.slice(1)) - 1] : undefined;
    if (old && used.has(old.id)) continue;
    if (!raw) {
      const message = factWords(told.message);
      if (!old || !(FORGET.test(message) || (OVER.test(message) && share(old.text, told.message)))) continue;
      used.add(old.id); ops.push({ op: "remove", id: old.id, rev: old.rev });
      continue;
    }
    const fact = checkFact(raw);
    if (!fact.ok || isFoodRule(quote) || !said(fact.text, quote, told) || (topic === "food" && told.onCard)) continue;
    const words = factWords(fact.text);
    if (told.facts.some((f) => sameFact(f.text, fact.text))) { known = true; continue; }
    if (used.has(words)) continue;
    used.add(words);
    // A fact on another subject is new: it does not write over the one the model named.
    const replaces = old && (old.topic === topic || share(old.text, fact.text)) ? { id: old.id, rev: old.rev } : undefined;
    if (replaces) used.add(replaces.id);
    const kept = { topic, body: fact.text, basis: "said" as const };
    if (askFirst(topic, `${fact.text}. ${quote}`)) asks.push({ id: newId(), topic, text: fact.text, ...(replaces ? { replaces } : {}) });
    else ops.push(replaces ? { op: "replace", ...replaces, ...kept } : { op: "add", id: newId(), ...kept });
  }
  return { ops, asks, ...(known ? { known } : {}) };
}

/** "I'll remember that" is only true when the line under the reply says so. */
const PROMISE = /\bI(?:['’]ll|['’]ve| will| have| won['’]t)(?: now| also| always)? (?:remember(?:ed)?|keep (?:that|this|it) in mind|kept (?:that|this|it) in mind|make a note|made a note|noted?|save[d]? (?:that|this|it) (?:to|in) (?:my |your )?memory|forg[eo]t(?:ten)?)\b/i;
export const NOT_LEARNED = "That is not in my memory. You can add it in Settings, under What your coach knows.";
/** `onCard`: a card or a change of this turn keeps it, so the reply needs no word about the memory. */
export function withoutPromise(reply: string, learned: Learned, onCard: boolean): string {
  if (learned.ops.length || learned.asks.length || !PROMISE.test(reply)) return reply;
  const rest = sentences(reply).filter((s) => !PROMISE.test(s)).join("").trim();
  if (rest && (onCard || learned.known)) return rest;
  return `${rest} ${learned.known ? "I know that already." : onCard ? "Your choices are below." : NOT_LEARNED}`.trim();
}
