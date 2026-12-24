/**
 * What the coach learns from a message (docs/specs/coach-account-memory.md). Pure.
 * The model proposes lines "topic|fact|quote|id"; this file decides. A fact is kept only when the
 * clause around the quote carries every word of it, in the same sense, about the person who writes.
 * A fact about health or people is asked about first. In doubt it keeps nothing: Settings takes the rest.
 */
import { z } from "zod";
import { checkFact, FACT_TOPICS, factWords, type CoachFact, type FactTopic, type MemoryOp } from "@/lib/coach/account-memory";
import {
  AGAINST, CHANGED, CLAIMS_MORE, FIRST_PERSON, FORGETS, HOW_OFTEN, isPromise, MY_BODY, namesSomeone, NO, NOT_SURE, OFFERS, OFTEN, ONCE, OTHERS, OVER, PEOPLE, QUESTION, SENSITIVE, SINCE, STARTS_PLAIN, STORY, TASTE, WANT, YES,
} from "@/lib/coach/learn-words";
import type { MemoryAsk } from "@/lib/coach/memory-note";
import { mentionsSymptom } from "@/lib/profile/taste-safety";

export const LEARN_MAX = 3, LEARN_LINE_MAX = 480;
export const learnWireSchema = z.array(z.string().max(LEARN_LINE_MAX)).max(LEARN_MAX);
/** A line that is too long or no text is dropped, and no list is an empty one: it never costs the turn. */
export const learnParseSchema = z.preprocess(
  (v) => Array.isArray(v) ? v.filter((e) => typeof e === "string" && e.length <= LEARN_LINE_MAX).slice(0, LEARN_MAX) : [], z.array(z.string()));

/** `known`: the message told a fact that the memory has already. `was`: a changed or forgotten fact as it was, by id. */
export type Learned = { ops: MemoryOp[]; asks: MemoryAsk[]; known: boolean; was: Record<string, { topic: FactTopic; text: string }> };
export type Told = { message: string; lastCoach: string | null; facts: readonly CoachFact[] };
export const NOTHING_LEARNED: Learned = { ops: [], asks: [], known: false, was: {} };

/** Words that say nothing by themselves, the verbs that only frame a taste included: `TASTE` and `AGAINST` read those. */
const EMPTY = new Set(("a an the and or but so of to in on at for with by from as my mine me i im ive id ill he they them their we us our it its this that these those there is are am was were be been being do does did doing done have has had having "
  + "will would can could must shall should not no never none nothing dont doesnt didnt isnt arent wasnt wont cant cannot without any some much many very really just also too about around usually often always sometimes generally now each every "
  + "like love enjoy prefer hate dislike avoid called yes yeah yep yup nope nah ok okay sure please thanks well btw remember know tell goal").split(" "));
const SAME: Record<string, string> = { goes: "go", going: "go", ate: "eat", eaten: "eat", children: "child", mon: "monday", tue: "tuesday", tues: "tuesday", wed: "wednesday", weds: "wednesday", thu: "thursday", thur: "thursday", thurs: "thursday", fri: "friday",
  ...Object.fromEntries("zero one two three four five six seven eight nine ten eleven twelve".split(" ").map((w, i) => [w, String(i)])),
  ...Object.fromEntries("twenty thirty forty fifty sixty seventy eighty ninety".split(" ").map((w, i) => [w, String(i * 10 + 20)])) };
const PAST = /..ed$|^(?:ate|ran|went|slept|drank|bought|had)$/, ORDERED = /^(?:\d+|before|after|until|till|than)$/, FRAME: Partial<Record<FactTopic, RegExp>> = { style: /^(?:want|answer|reply|tone|coach)$/, health: /^tak$/ };

/** Plain words, with "6:30 am" and "6.30am" as one number and one word. */
const spaced = (text: string) => factWords(text.replace(/(\d)[:.](?=\d\d)/g, "$1")).replace(/(\d)(?=[a-z])/g, "$1 ").replace(/\btwice\b/g, "2 times");
function stem(word: string): string {
  const cut = word.replace(/ies$/, "y").replace(/(?<=\w{3})(?:ing|ed|es|s)$/, "").replace(/([^aeiou\d])\1$/, "$1");
  return cut.length > 3 ? cut.replace(/e$/, "") : cut;
}
const EMPTY_STEMS = new Set([...EMPTY].map(stem));
/** The words that carry the fact, in their order. */
const content = (text: string) => spaced(text).split(" ").filter((w) => w && !EMPTY.has(w)).map((said) => ({ said, stem: stem(SAME[said] ?? said) })).filter((w) => !EMPTY_STEMS.has(w.stem));
const stems = (text: string) => content(text).map((w) => w.stem);
const shares = (a: string, b: string) => { const known = new Set(stems(b)); return stems(a).some((w) => known.has(w)); };
const against = (text: string) => (factWords(text).replace(/\bcant get enough\b/g, "love").match(AGAINST) ?? []).length;
/** Two "no" can say yes, so "never skips" is not "skips" and not "eats" either. */
const sameSense = (a: string, b: string) => { const [x, y] = [against(a), against(b)]; return x === y || (x > 0 && y > 0 && x % 2 === y % 2); };
const sorted = (text: string) => [...new Set(stems(text))].sort().join(" ");
/** The same words in another order are the same fact. */
export const sameFact = (a: string, b: string) => factWords(a) === factWords(b) || (sorted(a) === sorted(b) && sameSense(a, b));

/** The pieces keep their spaces, so joined they are the text again; "6.30" is one word. */
const sentences = (text: string) => text.split(/(?<=[.!?])(?=\s)|(?=\n)/);
const holds = (text: string, words: string) => ` ${spaced(text)} `.includes(` ${words} `);
const CLAUSE = /[,;:]\s|\s[–—-]\s|\sbut\s|\sand\s(?=(?:i|i['’]?m|never|do ?n['’]?t|do not|hate)\b)|\s(?=(?:so |then )?(?:what|what['’]?s|how|should|can you|could you|can i|could i|which|where should|when should)\b)/i;
const isFoodRule = (text: string) => { const c = checkFact(text); return !c.ok && c.why === "food_rule"; };

/** The words that decide about the fact: the clause of the quote (of the fact, for a longer quote), or the whole sentence when it has no "I" and no taste of its own. */
function around(message: string, quote: string, fact: string): string | null {
  const words = spaced(quote), sentence = words ? sentences(message).find((s) => holds(s, words))?.trim() : undefined;
  if (!sentence) return null;
  const clauses = sentence.split(CLAUSE), wanted = stems(fact), reminder = /\bremember\b/i.test(sentence), asked = sentence.endsWith("?") && !reminder;
  const inOne = clauses.findIndex((c) => holds(c, words)), at = inOne >= 0 ? inOne : clauses.findIndex((c) => { const had = stems(c); return wanted.every((w) => had.includes(w)); });
  const clause = factWords(at < 0 ? sentence : clauses[at]), own = FIRST_PERSON.test(clause);
  // A question tells nothing. In "I train at noon, what should I eat?" only the last clause asks.
  if ((QUESTION.test(clause) && !reminder) || (asked && (at < 0 || at === clauses.length - 1 || !own))) return null;
  return at >= 0 && (own || TASTE.test(clause)) ? clauses[at] : sentence;
}
/** For a short answer, what the coach's last question asks, said by the person: "Do you train in the morning?" and "Nope". */
function answered({ message, lastCoach }: Told, fact: string): string | null {
  const answer = spaced(message), question = sentences(lastCoach ?? "").findLast((s) => s.trim())?.trim() ?? "", words = factWords(question);
  if (answer.split(" ").length > 6 || !question.endsWith("?") || !/\b(?:do|does|are|is|can|what|when|which|where|how (?:many|often|long|much)) .*\byou(?:r|rs)?\b/.test(words) || OFFERS.test(words)) return null;
  const mine = `i ${words.replace(/\b(?:do|does|are|is|can|what|when|which|where|how|you|your|yours)\b/g, " ")}`, two = / or /.test(words);
  if (YES.test(answer) || NO.test(answer)) return two ? null : YES.test(answer) ? mine : `${mine} never`;
  // An answer with words of its own: the fact holds all of them, and of two offered things only the one that was chosen.
  const own = stems(message), wanted = stems(fact), rest = wanted.filter((w) => !own.includes(w));
  return own.length > 0 && own.every((w) => wanted.includes(w)) && (!two || rest.length < 2) ? `${message} ${mine}` : null;
}

const WEEKDAY = /^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/, days = (words: { stem: string }[]) => words.filter((w) => WEEKDAY.test(w.stem));
/** Does this clause say the fact: every word of it, in the same sense, as something that stays true? */
function carries(fact: string, clause: string, topic: FactTopic): boolean {
  const words = factWords(clause), told = factWords(fact), had = content(clause), mine = content(fact).filter((w) => !FRAME[topic]?.test(w.stem));
  if (NOT_SURE.test(words) || (ONCE.test(words) && !SINCE.test(words)) || !sameSense(fact, clause)) return false;
  if (WANT.test(words) && !WANT.test(told) && topic !== "goal" && topic !== "style") return false;
  if ((topic !== "style" && TASTE.test(told) && !TASTE.test(words)) || (OFTEN.test(told) && !HOW_OFTEN.test(words))) return false;
  // "Rice to pasta" is not "pasta to rice", and "legs on Monday and arms on Friday" is not "legs on Friday".
  const at = mine.map((w) => had.findIndex((h) => h.stem === w.stem)), fewer = days(mine).length < days(had).length;
  if (/\b(?:prefer|rather|more than|over)/.test(words) && at.some((n, i) => i > 0 && n < at[i - 1])) return false;
  if (fewer && mine.some((w, i) => i > 0 && WEEKDAY.test(w.stem) && !had.some((h, n) => n > 0 && h.stem === w.stem && had[n - 1].stem === mine[i - 1].stem))) return false;
  return mine.length > 0 && mine.every((w, i) => {
    const there = had.filter((h) => h.stem === w.stem);
    // "I trained at noon" is one day. "2 eggs at 8" is not "8 eggs at 2", and "after lunch" is not "lunch after".
    if (!there.length || (!PAST.test(w.said) && there.every((h) => PAST.test(h.said)))) return false;
    return !ORDERED.test(w.stem) || i === mine.length - 1 || had.some((h, at) => h.stem === w.stem && had[at + 1]?.stem === mine[i + 1].stem);
  });
}
/** A sentence about someone else tells nothing about the person, unless the fact names them. */
function aboutThem(fact: string, clause: string): boolean {
  const words = factWords(clause), named = PEOPLE.test(factWords(fact));
  return !MY_BODY.test(words) && (named || !(OTHERS.test(words) || PEOPLE.test(words)));
}
function askFirst(topic: FactTopic, fact: string, clause: string, message: string): boolean {
  // "I work late on Friday" may be one Friday.
  const oneDay = / \w+days\b/.test(factWords(fact).replace(/\b(?:week|birth|holi)days\b/g, "")) && days(content(clause)).length === 1 && !HOW_OFTEN.test(factWords(clause));
  const words = factWords(clause), all = `${factWords(fact)} ${words}`, plain = topic === "style" || FIRST_PERSON.test(words) || STARTS_PLAIN.test(words);
  const sentence = sentences(message).find((s) => s.includes(clause)) ?? "";
  return oneDay || topic === "health" || topic === "people" || !plain || SENSITIVE.test(`${all} ${factWords(sentence)}`) || PEOPLE.test(all) || namesSomeone(fact) || mentionsSymptom(clause) || (against(fact) > 0 && mentionsSymptom(message));
}
/** Only when they ask for it, or say that it is over. Without a subject ("forget that") one fact goes, no more. */
function mayForget(old: CoachFact, message: string, before: number): boolean {
  const words = factWords(message), subject = stems(message).filter((w) => !["forget", "delet", "remov", "eras", "memory", "fact"].includes(w));
  if (FORGETS.test(words)) return subject.length ? shares(old.text, message) : before === 0;
  return OVER.test(words) && !ONCE.test(words) && !message.trim().endsWith("?") && shares(old.text, message);
}

export function learnFrom(lines: readonly string[] | undefined, told: Told, newId: () => string): Learned {
  const learned: Learned = { ops: [], asks: [], known: false, was: {} }, { message, facts } = told, used = new Set<string>(), ruled = isFoodRule(message), story = STORY.test(factWords(message));
  const leave = (old: CoachFact) => { used.add(old.id); learned.was[old.id] = { topic: old.topic, text: old.text }; return { id: old.id, rev: old.rev }; };
  for (const line of (lines ?? []).slice(0, LEARN_MAX)) {
    const parts = line.split("|").map((p) => p.trim());
    if (parts.length < 3 || parts.length > 4) continue;
    const [kind, raw, quote, ref = ""] = parts, topic = FACT_TOPICS.find((t) => t === kind.toLowerCase()) ?? "life";
    const old = /^m\d+$/i.test(ref) ? facts[Number(ref.slice(1)) - 1] : undefined;
    if (old && used.has(old.id)) continue;
    if (!raw) { if (old && mayForget(old, message, learned.ops.length)) learned.ops.push({ op: "remove", ...leave(old) }); continue; }
    const fact = checkFact(raw); if (!fact.ok || story) continue;
    const { text } = fact, clause = [around(message, quote, text), holds(message, spaced(quote)) ? answered(told, text) : null].find((c) => c && carries(text, c, topic) && aboutThem(text, c));
    // Next to a food rule, "I never eat it" is part of the rule.
    if (!clause || isFoodRule(clause) || (ruled && (topic === "food" || topic === "health" || against(text) > 0)) || used.has(factWords(text))) continue;
    used.add(factWords(text));
    // A fact on another subject is new: it does not write over the one the model named.
    const twin = facts.find((f) => sameFact(f.text, text)), changed = old && old !== twin && shares(old.text, text) ? old : undefined;
    if (twin) { learned.known = true; if (changed) learned.ops.push({ op: "remove", ...leave(changed) }); continue; }
    const replaces = changed && leave(changed), kept = { topic, body: text, basis: "said" as const };
    if (askFirst(topic, text, clause, message)) learned.asks.push({ id: newId(), topic, text, ...(replaces ? { replaces } : {}) });
    else learned.ops.push(replaces ? { op: "replace", ...replaces, ...kept } : { op: "add", id: newId(), ...kept });
  }
  return learned;
}
/** A card or a list mark of the same turn keeps the taste where the meals use it. */
export const withoutTastes = (l: Learned): Learned => ({ ...l, ops: l.ops.filter((o) => !("topic" in o) || o.topic !== "food"), asks: l.asks.filter((a) => a.topic !== "food") });

export const NOT_LEARNED = "I can use that in this chat, but it is not in my memory. You can add it in Settings, under What your coach knows.";
export const BELONGS_IN_RULES = "I do not keep allergies or diets in my memory. They belong in your food rules, so that every meal follows them.";
/** The reply without what it says about its memory. What is left must match the actions of the turn. */
export function withoutMemoryClaims(reply: string, learned: Learned): string {
  const changed = learned.ops.some((o) => o.op !== "add");
  return sentences(reply).filter((s) => !(isPromise(s.trim(), true) && !CLAIMS_MORE.test(s)) && !(changed && CHANGED.test(s.trim()))).join("");
}
/** "I'll remember that" is only true when the line under the reply says so. `acted`: the turn did something that the reply may note. */
export function honest(reply: string, learned: Learned, { message, acted }: { message: string; acted: boolean }): string {
  if (!isPromise(reply, acted)) return reply;
  const told = sentences(message).filter((s) => !QUESTION.test(factWords(s))).join("");
  const said = isFoodRule(message) ? BELONGS_IN_RULES : learned.ops.length || learned.asks.length || learned.known || ONCE.test(factWords(told)) ? null : NOT_LEARNED;
  if (!said) return reply;
  // A bare promise goes. A sentence that says more stays as it is.
  const rest = sentences(reply).filter((s) => !(isPromise(s.trim(), acted) && s.trim().split(/\s+/).length <= 8)).join("").trim();
  return rest ? `${rest}\n\n${said}` : said;
}
