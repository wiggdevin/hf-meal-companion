/**
 * What the coach learns from a message (docs/specs/coach-account-memory.md). Pure.
 * The model proposes lines "topic|fact|quote|id"; this file decides. A fact is kept only when the
 * clause around the quote carries every word of it, in the same sense, about the person who writes.
 * It is kept without a question only when it is a plain statement and leaves nothing out (`plain`).
 */
import { z } from "zod";
import { checkFact, FACT_TOPICS, type CoachFact, type FactTopic, type MemoryOp } from "@/lib/coach/account-memory";
import { factWords, namesFood, tellsFoodRule } from "@/lib/coach/fact-rules";
import { foodRulesTold, ruleWords } from "@/lib/coach/rule-told";
import {
  A_TIME, AGAINST, AIMS, ALWAYS, ASKS_TO_KEEP, CHANGED, CHANGES, CUTS, DATED, DOSE, FILLER, FIRST_PERSON, FOOD_SAID, FORGETS, GOALS, HOW_OFTEN, isPromise, LEAVES_OUT, LIGHT, LIGHT_FOR_STYLE, MEALS, MOMENT, MY_BODY, namesIn, NEVER, NO, NO_FOOD, NOT_PLAIN, NOT_SURE, NOT_THEIRS,
  NOW, OFFERS, OFTEN, ONCE, ORDERS, OTHERS, OVER, OWN_LIST, PEOPLE, PLAIN, PORTIONED, QUESTION, REMINDS, SAYS, SENSITIVE, SINCE, STAYS, STOCK, STORY, STYLE, SUPPLEMENT, TAKES, TALK, TASTE, TO_MEMORY, USUAL, WANT, YES,
} from "@/lib/coach/learn-words";
import type { MemoryAsk } from "@/lib/coach/memory-note";
import { mentionsSymptom } from "@/lib/profile/taste-safety";

/** Three facts, and one line that points at a food rule. */
export const LEARN_MAX = 4, LEARN_LINE_MAX = 480;
export const learnWireSchema = z.array(z.string().max(LEARN_LINE_MAX)).max(LEARN_MAX);
/** A line that is too long or no text is dropped, and no list is an empty one: it never costs the turn. */
export const learnParseSchema = z.preprocess(
  (v) => Array.isArray(v) ? v.filter((e) => typeof e === "string" && e.length <= LEARN_LINE_MAX).slice(0, LEARN_MAX) : [], z.array(z.string()));

/** `known`: the message told a fact that the memory has already. `was`: a changed or forgotten fact as it was, by id. `rules`: where the model saw an allergy or a diet in the message, in the words of the person. */
export type Learned = { ops: MemoryOp[]; asks: MemoryAsk[]; known: boolean; was: Record<string, { topic: FactTopic; text: string }>; rules: string[] };
export type Told = { message: string; lastCoach: string | null; facts: readonly CoachFact[] };
export const NOTHING_LEARNED: Learned = { ops: [], asks: [], known: false, was: {}, rules: [] };

/** Words that say nothing by themselves, the verbs that only frame a taste included: `TASTE` and `AGAINST` read those. */
const EMPTY = new Set(("a an the and or but so of to in on at for with by from as my mine me i im ive id ill he they them their we us our it its this that these those there is are am was were be been being do does did doing done have has had having "
  + "will would can could must shall should not no never none nothing dont doesnt didnt isnt arent wasnt wont cant cannot without any some much many very really just also too about around usually often always sometimes generally now each every "
  + "like love enjoy prefer hate dislike avoid called yes yeah yep yup nope nah ok okay sure please thanks well btw remember know tell goal").split(" "));
const SAME: Record<string, string> = { goes: "go", going: "go", ate: "eat", eaten: "eat", children: "child", mon: "monday", tue: "tuesday", tues: "tuesday", wed: "wednesday", weds: "wednesday", thu: "thursday", thur: "thursday", thurs: "thursday", fri: "friday",
  ...Object.fromEntries("zero one two three four five six seven eight nine ten eleven twelve".split(" ").map((w, i) => [w, String(i)])),
  ...Object.fromEntries("twenty thirty forty fifty sixty seventy eighty ninety".split(" ").map((w, i) => [w, String(i * 10 + 20)])) };
const PAST = /(?!^(?:need|feed|speed|seed|weed)$)..ed$|^(?:ate|ran|went|slept|drank|bought|had)$/, ORDERED = /^(?:\d+|before|after|until|till|than)$/, FRAME: Partial<Record<FactTopic, RegExp>> = { style: /^(?:want|answer|reply|tone|coach)$/, health: /^tak$/ };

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
const against = (text: string) => (factWords(text).replace(/\bcant get enough\b/g, "love").match(AGAINST) ?? []).length;
/** Two "no" can say yes, so "never skips" is not "skips" and not "eats" either. */
const sameSense = (a: string, b: string) => { const [x, y] = [against(a), against(b)]; return x === y || (x > 0 && y > 0 && x % 2 === y % 2); };
const sorted = (text: string) => [...new Set(stems(text))].sort().join(" ");
/** The same words in another order are the same fact. */
export const sameFact = (a: string, b: string) => factWords(a) === factWords(b) || (sorted(a) === sorted(b) && sameSense(a, b));

/** The pieces keep their spaces, so joined they are the text again; "6.30" is one word. */
const sentences = (text: string) => text.split(/(?<=[.!?])(?=\s)|(?=\n)/);
const holds = (text: string, words: string) => ` ${spaced(text)} `.includes(` ${words} `);
const CLAUSE = /[,;:]\s|\s[–—-]\s|\sbut\s|\sand\s(?=(?:i|i['’]?m|never|do ?n['’]?t|do not|hate)\b)|\sbecause\s(?=(?:i|i['’]?m|my|we|it|they)\b)|\s(?=(?:so |then )?(?:what|what['’]?s|how|should|can you|could you|can i|could i|which|where should|when should)\b)/i;
const isRule = (text: string) => tellsFoodRule(text) || LEAVES_OUT.test(factWords(text));
/** What a food does to them, or that they cut it, whatever topic the model picks: "I get hives from strawberries" as `health`. Not "My knee hurts when I run", and not a wish: "I want to eat less sugar". */
const cutsFood = (fact: string, clause: string, topic: FactTopic) => { const words = factWords(clause);
  return (topic === "food" || namesFood(factWords(`${fact} ${clause}`), false)) && (mentionsSymptom(fact) || mentionsSymptom(clause) || (CUTS.test(words) && !(topic === "goal" && WANT.test(words)))); };
/** They tell a food rule: not "can I have fish?", not "log my burger without cheese". */
const ruleTold = (s: string) => { const words = factWords(s); return (ASKS_TO_KEEP.test(words) || (!s.trim().endsWith("?") && !QUESTION.test(words) && !ORDERS.test(words))) && isRule(s); };
const tellsRule = (message: string) => foodRulesTold(message).length > 0 || sentences(message).some(ruleTold);

/** Around a plain statement: a filler, a question, an order or another plain one. "When I travel", "because my gym is closed" and "sorry, 7" say more.
 * "What can I have tonight?" makes "I work late" one evening, and does nothing to a statement that `stays`. */
const quiet = (text: string, stays: boolean) => { const w = factWords(text), asks = text.trim().endsWith("?") || QUESTION.test(w), once = ONCE.test(w);
  // "Would this work?" is about the statement.
  if (asks && /^(?:is|does|would|will|could|can|how about|what about) (?:this|that|it)\b/.test(w)) return false;
  return FILLER.test(`${w} `) || (asks && (stays || !once)) || (ORDERS.test(w) && (stays || !once) && !/(?<!for )\b(?:that|it|this|them)\b|\b\w+day\b/.test(w)) || (PLAIN.test(w) && !NOT_PLAIN.test(w) && !once); };
/** What decides about a fact: the clause of the quote, or the whole sentence when the clause has no "I" and no taste of its own. `alone`: all around it is quiet. */
type Said = { clause: string; sentence: string; alone: boolean };
function around(message: string, quote: string, fact: string): Said | null {
  const words = spaced(quote), all = sentences(message), nth = words ? all.findIndex((s) => holds(s, words)) : -1, sentence = all[nth]?.trim();
  if (!sentence) return null;
  const wanted = stems(fact), reminder = REMINDS.test(factWords(sentence)), asked = sentence.endsWith("?") && !reminder, clauses = clausesOf(sentence, wanted[0]);
  const inOne = clauses.findIndex((c) => holds(c, words)), at = inOne >= 0 ? inOne : clauses.findIndex((c) => { const had = stems(c); return wanted.every((w) => had.includes(w)); });
  const clause = factWords(at < 0 ? sentence : clauses[at]), own = FIRST_PERSON.test(clause);
  // A question tells nothing. In "I train at noon, what should I eat?" only the last clause asks.
  if ((QUESTION.test(clause) && !reminder) || (asked && (at < 0 || at === clauses.length - 1 || !own))) return null;
  const stays = STAYS.test(clause), calm = (c: string) => quiet(c, stays), others = !/:(?!\d)|["“]|[.,;!?\n]\s*(?:no|actually|sorry|wait|i mean|scratch that)\b/i.test(message) && all.every((s, i) => i === nth || (s.trim().endsWith("?") && calm(s)) || s.split(CLAUSE).every(calm));
  if (at < 0 || !(own || TASTE.test(clause))) return { clause: sentence, sentence, alone: others };
  const from = sentence.indexOf(clauses[at]), before = sentence.slice(0, from < 0 ? sentence.indexOf(clauses[at].slice(2)) : from);
  // "My wife says: I eat late" is not theirs.
  if (/[:"“]\s*$/.test(before) && (PEOPLE.test(factWords(before)) || SAYS.test(factWords(before)))) return null;
  return { clause: clauses[at].replace(/^\W*(?:please )?(?:(?:can|could|will) you (?:please )?)?(?:remember|note|keep in mind) that /i, ""), sentence, alone: others && clauses.every((c, i) => i === at || calm(c)) };
}
/** "I skip breakfast and eat lunch at 11" says two things: the second starts with the verb of the fact. */
function clausesOf(sentence: string, verb: string | undefined): string[] {
  return sentence.split(CLAUSE).flatMap((c) => {
    const at = [...c.matchAll(/\sand\s(?=(\S+))/gi)].find((m) => verb !== undefined && stems(m[1])[0] === verb && FIRST_PERSON.test(factWords(c.slice(0, m.index))));
    return at ? [c.slice(0, at.index), `I ${c.slice(at.index + at[0].length)}`] : [c];
  });
}
/** For a short answer, what the coach's last question asks, said by the person: "Do you train in the morning?" and "Nope". */
function answered({ message, lastCoach }: Told, fact: string): Said | null {
  const answer = spaced(message), question = sentences(lastCoach ?? "").findLast((s) => s.trim())?.trim() ?? "", words = factWords(question);
  if (answer.split(" ").length > 6 || !question.endsWith("?") || !/\b(?:do|does|are|is|can|what|when|which|where|how (?:many|often|long|much)) .*\byou(?:r|rs)?\b/.test(words) || OFFERS.test(words) || mentionsSymptom(question)) return null;
  const as = (clause: string): Said => ({ clause, sentence: `${question} ${message}`, alone: false });
  const mine = `i ${words.replace(/\b(?:do|does|are|is|can|what|when|which|where|how|you|your|yours)\b/g, " ")}`, two = / or /.test(words);
  if (YES.test(answer) || NO.test(answer)) return two || DOSE.test(words) ? null : as(YES.test(answer) ? mine : `${mine} never`);
  // An answer with words of its own: the fact holds all of them, and of two offered things only the one that was chosen.
  const own = stems(message), wanted = stems(fact), rest = wanted.filter((w) => !own.includes(w));
  return own.length > 0 && own.every((w) => wanted.includes(w)) && (!two || rest.length < 2) ? as(`${message} ${mine}`) : null;
}

const WEEKDAY = /^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/, days = (words: { stem: string }[]) => words.filter((w) => WEEKDAY.test(w.stem));
/** Does this clause say the fact: every word of it, in the same sense, as something that stays true? */
function carries(fact: string, clause: string, topic: FactTopic): boolean {
  const words = factWords(clause), told = factWords(fact), had = content(clause), mine = content(fact).filter((w) => !FRAME[topic]?.test(w.stem));
  if (NOT_SURE.test(words) || (topic !== "style" && ORDERS.test(words)) || (ONCE.test(words) && !SINCE.test(words)) || !sameSense(fact, clause)) return false;
  if (WANT.test(words) && !WANT.test(told) && topic !== "goal" && topic !== "style") return false;
  if ((topic !== "style" && TASTE.test(told) && !TASTE.test(words.replace(/\b(?:something|things?|stuff|feel|feels|looks?|sounds?|tastes?) like\b|\blike an?\b/g, ""))) || (OFTEN.test(told) && !HOW_OFTEN.test(words))) return false;
  // "I'm having pancakes" is now.
  if (NOW.test(words) && !/ing\b/.test(told.replace(/\b(?:morning|evening)\b/g, ""))) return false;
  if (topic !== "life" && topic !== "health" && (/\b(?:didnt|did not|was|wasnt|were|werent)\b/.test(words) || PAST.test(told.split(" ")[0]))) return false;
  // "I'm on the bus" and "I have eggs" are this moment, and "more rice please" is an order.
  if (MOMENT.test(words) || (topic === "food" && STOCK.test(words)) || (topic === "style" ? !STYLE.test(words) : !/^(?:people|health|life)$/.test(topic) && !FIRST_PERSON.test(words) && !TASTE.test(words))) return false;
  // A part of a "no" is no whole one: "I don't always eat breakfast".
  if (against(clause) > 0 && [...words.matchAll(/\b(?:always|every|much|just|all|both|usually|often)\b/g)].some(([w]) => !told.split(" ").includes(w) && !new RegExp(`\\b${w} \\w+day\\b`).test(words))) return false;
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
/** "Takes creatine 5 g" is kept only from somebody who says that they take it. */
function takesIt(fact: string, { clause, sentence }: Said, topic: FactTopic): boolean {
  const told = factWords(fact), all = factWords(sentence), bare = SUPPLEMENT.exec(told)?.index === 0 && told.split(" ").length < 3;
  return topic !== "health" || !(/^tak/.test(told) || bare || (SUPPLEMENT.test(told) && PORTIONED.test(told))) || TAKES.test(factWords(clause)) || (OWN_LIST.test(all) && !NOT_THEIRS.test(all));
}
/** A sentence about someone else tells nothing about the person, unless the fact names them: not "my bf hates olives". */
function aboutThem(fact: string, clause: string): boolean {
  const words = factWords(clause), told = factWords(fact), whose = /^(?:(?:and|but|so|also) )?my (\w+)/.exec(words)?.[1], their = (re: RegExp) => re.test(words) && !re.test(told);
  return !MY_BODY.test(words) && namesIn(clause).every((name) => fact.includes(name)) && !their(PEOPLE) && !their(OTHERS) && (whose === undefined || /^(?:favou?rite|usual|weekly|daily|goal|supplements?|vitamins?|stack|morning|evening|nightly)$/.test(whose) || stems(told).includes(stem(whose)));
}
const FOLLOWS = new Set(USUAL.map(stem)), WITH_GOALS = new Set([...USUAL, ...GOALS].map(stem)), HOW_TO_TALK = new Set([...LIGHT_FOR_STYLE, ...TALK].map(stem));
/** Every word after the verb is on a list: "on crutches", "in my car" and "2 meals left" are not. Only of food any word fits, in its own place. */
function usual(topic: FactTopic, clause: string): boolean {
  const words = factWords(clause), food = topic === "food" ? FOOD_SAID.exec(words) : null, places = [...clause.matchAll(/\b(?:in|from|shop at) ([A-Z][a-z]+)\b(?!['’])/g)].map((m) => stem(factWords(m[1])));
  if (topic === "style") return stems(clause).every((w) => HOW_TO_TALK.has(w));
  if ((topic === "goal" && !AIMS.test(words)) || (/\b(?:budget|spend)\b/.test(words) && !(A_TIME.test(words) && /\d/.test(words)))) return false;
  // "I eat oats" may be this meal; "every morning" makes it a habit.
  if (food && ((food[1] && !HOW_OFTEN.test(words)) || stems(food[2]).length > 4 || NO_FOOD.test(food[2]) || (!food[1] && /\d/.test(food[2])))) return false;
  const list = topic === "goal" ? WITH_GOALS : FOLLOWS, rest = (food ? words.replace(food[0], " ") : words.replace(PLAIN, " ")).replace(/\bon (?:food|groceries)\b/, " ");
  return stems(rest).every((w) => list.has(w) || /\d/.test(w) || WEEKDAY.test(w) || places.includes(w) || (food !== null && /^(?:big|favou?rit)$/.test(w)));
}
/** The coach asked about today, or offered two things: the answer holds for that. */
const forNow = (lastCoach: string | null) => { const q = sentences(lastCoach ?? "").findLast((s) => s.trim())?.trim() ?? "", w = factWords(q); return q.endsWith("?") && (ONCE.test(w) || OFFERS.test(w) || / or |day\b/.test(w)); };
/** Kept without a question only when the clause is a plain statement and the fact leaves nothing out. */
function plain(topic: FactTopic, fact: string, { clause, sentence, alone }: Said, { message, lastCoach }: Told): boolean {
  const words = factWords(clause), told = factWords(fact), lasts = /\d|noon|days|nights|morning|evening|home/.test(told) || TASTE.test(told), all = `${told} ${factWords(sentence)}`, raw = told.split(" "), kept = new Set(stems(fact)), light = (w: string) => LIGHT.has(w) || (w === "now" && lasts) || (topic === "style" && LIGHT_FOR_STYLE.has(w));
  const rest = spaced(clause.replace(/\bevery (?=\w+day\b)/gi, "")).split(" ").filter((w) => !light(w) && !raw.includes(w) && !kept.has(stem(SAME[w] ?? w)));
  // "I work late on Friday" may be one Friday.
  const oneDay = days(content(clause)).length === 1 && !HOW_OFTEN.test(words);
  return alone && rest.length === 0 && !oneDay && usual(topic, clause) && !forNow(lastCoach) && (topic === "style" ? ALWAYS.test(words) : PLAIN.test(words) && !NOT_PLAIN.test(words) && (topic === "goal" || !DATED.test(words)))
    && topic !== "health" && topic !== "people" && !SENSITIVE.test(all) && !SUPPLEMENT.test(all) && !PEOPLE.test(all) && (topic === "food" || namesIn(fact).length === 0) && !mentionsSymptom(sentence) && (against(fact) === 0 || !mentionsSymptom(message));
}
const FORGET_STEMS = new Set("forget delete remove erase memory memories fact stopped quit gave up used more longer about what when where which how remember".split(" ").map(stem));
/** Only when they ask for it, or say of themselves that it is over. "Forget that" alone means what they told last. */
function mayForget(old: CoachFact, { message, facts }: Told): boolean {
  const words = factWords(message), known = new Set(stems(old.text)), about = (text: string) => stems(text).filter((w) => !FORGET_STEMS.has(w));
  if (FORGETS.test(words)) { const subject = about(message); return subject.length ? subject.every((w) => known.has(w)) : old === facts[0]; }
  // "I no longer hate rice" says nothing about "Likes rice".
  const taste = TASTE.test(factWords(old.text)), fits = (said: string) => !taste || (TASTE.test(said) && /\b(?:hat|dislik)(?:e|ed|ing)\b/.test(said) === against(old.text) > 0);
  return sentences(message).some((s) => { const said = factWords(s), subject = about(s);
    return !s.trim().endsWith("?") && OVER.test(said) && fits(said) && !ONCE.test(said) && subject.length > 0 && subject.every((w) => known.has(w)); });
}
/** What a fact fixes: a time or a number, a day, a place. A taste that turned fixes the same food. */
const fixes = (text: string) => [/\d|noon|midnight|nights?\b|mornings?\b|evenings?\b|early|late|\bdays\b/.test(`${text} ${stems(text).join(" ")}`), days(content(text)).length > 0 || /week(?:day|end)s/.test(text), / (?:in|from|at) (?:[A-Z]|home|work|the (?:gym|office))/.test(text)];
/** "I train at 6 now" stands in for "Trains at noon". "I also train on Fridays", "I work in Leeds now" and "I live alone now" do not. */
function standsIn(old: string, fact: string, sentence: string): boolean {
  const meals = (t: string) => (factWords(t).match(MEALS) ?? []).sort().join();
  if (!CHANGES.test(factWords(sentence)) || stems(old)[0] !== stems(fact)[0] || meals(old) !== meals(fact)) return false;
  return sorted(old) === sorted(fact) || fixes(old).some((has, i) => has && fixes(fact)[i]);
}

export function learnFrom(lines: readonly string[] | undefined, told: Told, newId: () => string): Learned {
  const learned: Learned = { ops: [], asks: [], known: false, was: {}, rules: [] }, { message, facts } = told, used = new Set<string>(), ruled = tellsRule(message), story = STORY.test(factWords(message));
  const leave = (old: CoachFact) => { used.add(old.id); learned.was[old.id] = { topic: old.topic, text: old.text }; return { id: old.id, rev: old.rev }; };
  let count = 0;
  for (const line of (lines ?? []).slice(0, LEARN_MAX)) {
    const parts = line.split("|").map((p) => p.trim());
    if (parts.length < 3 || parts.length > 4) continue;
    const [kind, raw, quote, ref = ""] = parts, topic = FACT_TOPICS.find((t) => t === kind.toLowerCase()) ?? "life";
    if (/^rules?$/i.test(kind)) { if (holds(message, spaced(quote))) learned.rules = [...learned.rules, ruleWords(quote)]; continue; }
    if (++count >= LEARN_MAX) break;
    const old = /^m\d+$/i.test(ref) ? facts[Number(ref.slice(1)) - 1] : undefined;
    if (old && used.has(old.id)) continue;
    if (!raw) { if (old && mayForget(old, told)) learned.ops.push({ op: "remove", ...leave(old) }); continue; }
    const fact = checkFact(raw); if (!fact.ok || story || NEVER.test(factWords(message))) continue;
    const { text } = fact, fits = (s: Said | null) => s && carries(text, s.clause, topic) && takesIt(text, s, topic) && aboutThem(text, s.clause) ? s : null;
    const said = fits(around(message, quote, text)) ?? (holds(message, spaced(quote)) ? fits(answered(told, text)) : null);
    // Next to a food rule, "I never eat it" is part of the rule.
    if (!said || isRule(text) || isRule(said.clause) || cutsFood(text, said.clause, topic) || ((ruled || learned.rules.length > 0) && (topic === "food" || topic === "health" || against(text) > 0)) || used.has(factWords(text))) continue;
    used.add(factWords(text));
    const twin = facts.find((f) => sameFact(f.text, text)), changed = old && old !== twin && standsIn(old.text, text, said.sentence) ? old : undefined;
    if (twin) { learned.known = true; if (changed) learned.ops.push({ op: "remove", ...leave(changed) }); continue; }
    const replaces = changed && leave(changed), kept = { topic, body: text, basis: "said" as const };
    if (!plain(topic, text, said, told)) learned.asks.push({ id: newId(), topic, text, ...(replaces ? { replaces } : {}) });
    else learned.ops.push(replaces ? { op: "replace", ...replaces, ...kept } : { op: "add", id: newId(), ...kept });
  }
  return learned;
}
/** A card or a list mark of the same turn keeps the taste where the meals use it. */
export const withoutTastes = (l: Learned): Learned => ({ ...l, ops: l.ops.filter((o) => !("topic" in o) || o.topic !== "food"), asks: l.asks.filter((a) => a.topic !== "food") });

export const NOT_LEARNED = "I can use that in this chat, but it is not in my memory. You can add it in Settings, under What your coach knows.";
export const BELONGS_IN_RULES = "I do not keep allergies or diets in my memory. They belong in your food rules, so that every meal follows them.";
/** The reply without what it says about its memory alone. What is left must match the actions of the turn. */
export function withoutMemoryClaims(reply: string, learned: Learned, message: string): string {
  const rest = reply.replace(TO_MEMORY, "").replace(/(^|[.!?]) *[.!]/g, "$1");
  // With an order in the same message ("delete my lunch"), "I've deleted it" can be about that.
  const changed = learned.ops.some((o) => o.op !== "add") && !message.split(CLAUSE).flatMap(sentences).map(factWords).some((s) => ORDERS.test(s) && !FORGETS.test(s));
  return changed ? sentences(rest).filter((s) => !CHANGED.test(s.trim())).join("") : rest;
}
/** "I'll remember that you train at noon." says nothing else. "Noted, have lentil soup." does. */
const BARE = new Set("remember keep kept keeping mind note noted memory add added save saved got forget forgotten bear make made sure going go time now next great good done new detail details update updated coach store stored you your allergy allergies allergic diet".split(" ").map(stem));
const bare = (sentence: string, told: string[]) => stems(sentence).every((w) => BARE.has(w) || (told.includes(w) && !/[,;:]/.test(sentence)));
/** Where the coach says itself that the food rules take it: "Add it to your food rules". Not "Add rice, it fits your food rules". */
const SAYS_WHERE = /\b(?:add|put|save|enter|record|update|change|belongs?|goes?)\b[^.,:;!?\n]{0,40}\b(?:to|in|into|on|under)\s(?:(?:your|the|my)\s)?(?:food rules?|avoid list)\b/i;
/** What the turn did next to the reply. `acted`: something that the reply may note. `card`: a card under it asks for a taste. `ruled`: a card, a list mark or the rules of this person hold all that the message tells. */
export type Beside = { message: string; acted: boolean; card?: boolean; ruled?: boolean };
/** "I'll remember that" is only true when the line under the reply says so. An allergy never passes without a word about the food rules: "Got it, I'll avoid almonds" stores nothing. */
export function honest(reply: string, learned: Learned, { message, acted, card = false, ruled = false }: Beside): string {
  if (!isPromise(reply, acted)) return !ruled && (learned.rules.length > 0 || foodRulesTold(message).length > 0) && !SAYS_WHERE.test(reply) ? `${reply}\n\n${BELONGS_IN_RULES}`.trim() : reply;
  // Next to a rule that is held, "I'll remember that your gym closes at 9" still says too much.
  const words = factWords(sentences(message).filter((s) => { const w = factWords(s); return (!QUESTION.test(w) || REMINDS.test(w)) && !(ruled && tellsRule(s)); }).join(" ")), kept = learned.ops.length > 0 || learned.known;
  const said = !ruled && (learned.rules.length > 0 || tellsRule(message)) ? BELONGS_IN_RULES : card ? null : !kept && !learned.asks.length && (FIRST_PERSON.test(words) || REMINDS.test(words)) && !ONCE.test(words) ? NOT_LEARNED : null;
  // Under the reply it still asks: "Shall I remember this?"
  const asks = !card && !kept && learned.asks.length > 0;
  if (!said && !asks) return reply;
  const rest = sentences(reply).filter((s) => !(isPromise(s.trim(), acted) && bare(s, stems(message)))).join("").trim();
  return said ? `${rest}\n\n${said}`.trim() : rest || "Okay.";
}
