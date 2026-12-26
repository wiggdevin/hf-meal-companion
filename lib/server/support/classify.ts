// Sorts a support message by fixed rules. No model reads it, and nothing of it is kept or returned.
// Only a short message that is plainly about ONE known subject gets that subject. Everything else goes to a person:
// a rule that catches too much costs one manual reply, a rule that misses sends a standard reply to someone in need.

export const CASE_CATEGORIES = ["account_access", "billing", "cancellation", "technical", "restricted", "unknown"] as const;
export type CaseCategory = (typeof CASE_CATEGORIES)[number];
export type CasePriority = "normal" | "urgent";
export type Classification = { category: CaseCategory; priority: CasePriority };

/** A longer message rarely has one subject only. */
const LONGEST_PLAIN = 600;

/** Somebody may be in danger, or somebody else may be in the account. */
const URGENT = [
  /\b(suicid\w*|kill(ing)? myself|end(ing)? my life|self[- ]?harm\w*|hurt(ing)? myself|(want|going) to die|overdos\w*)\b/,
  /\b(anaphyla\w*|epi-?pens?|emergency|ambulance|hospital\w*|(can't|cannot|can not|trouble|difficulty) breath\w*)\b/,
  /\b(hacked|hijacked|stolen|data breach|leaked|unauthori[sz]ed|(someone|somebody|anyone) else)\b/,
];

/** Health, law, privacy, money disputes, children, and anything that names a person or a place to write to. */
const RESTRICTED = [
  /\b(health\w*|medic\w*|doctors?|physicians?|nurses?|clinics?|dietitians?|nutritionists?|therap\w*|diagnos\w*|symptom\w*|prescri\w*|doses?|dosage|drugs?|pills?|surger\w*|treatment)\b/,
  /\b(\w*pain\w*|hurt\w*|\w*aches?|nause\w*|vomit\w*|dizz\w*|faint\w*|sick\w*|ill|illness\w*|disease\w*|disorders?|condition|injur\w*|rash\w*|hives|swell\w*|swollen|breath\w*|reactions?|fever|infection\w*)\b/,
  /\b(\w*al+erg\w*|\w*intoleran\w*|c(o)?eliac\w*|gluten|diabet\w*|insulin|glucose|blood|cholesterol|kidney|cancer|ibs|crohn\w*|hiv|adhd|gut|bowel|stomach\w*|bloat\w*|diarrh\w*|constipat\w*|ozempic|wegovy|mounjaro|metformin|glp-?1)\b/,
  /\b(pregnan\w*|breast-?fe\w*|miscarr\w*|menstru\w*|menopaus\w*|fertil\w*|weight|weigh\w*|bmi|kgs?|lbs?|pounds|calori\w*|kcal|macros|binge\w*|binging|purg(e|ing)|anorexi\w*|bulimi\w*|starv\w*|fasting|depress\w*|anxi\w*|die|dying|death)\b/,
  /\b(lawyers?|attorneys?|legal\w*|sue|suing|lawsuits?|court|police|gdpr|ccpa|privacy|personal (data|information)|breach\w*|fraud\w*|scam\w*|dispute\w*|charge-?backs?|bank|harass\w*|abus\w*|threat\w*|identity)\b/,
  /\b(delet(e|ed|ing)|eras(e|ed|ing)|remov(e|ed|ing)) (all )?(of )?(my|the|our) (\w+ )?(account|data|information|history)\b/,
  /\b(child(ren)?|kids?|sons?|daughters?|minors?|underage|teen\w*|years? old|yo|husband|wife|partner|mother|father|mom|mum|dad)\b/,
  /@|https?:|\bwww\.|\bpasswords? (is|was)\b/,
  // Seven digits or more: a phone, card or account number.
  /\d(?:[\s().+-]{0,3}\d){6,}/,
];

const MEMBERSHIP = /\b(member|membership|subscription|subscribed|renew\w*|trial)\b/;
const CANCEL = /\b(cancel\w*|unsubscribe|stop|end|quit|turn(ing)? off)\b/;
const PRICE = /\b(price|pricing|cost|costs|pay|paid|paying|bill|receipt|card)\b/;
const APP_PART = /\b(app|page|screen|button|sync\w*|web ?site|site|browser|phone|notifications?)\b/;
const FAILS = /\b(crash\w*|fre+z\w*|froze\w*|glitch\w*|errors?|blank|buggy|broken|slow|(won't|doesn't|does not|not|isn't|stopped|never) (load|open|work|sync|sav|respond)\w*)\b/;

const SUBJECTS: Readonly<Record<Exclude<CaseCategory, "restricted" | "unknown">, (text: string) => boolean>> = {
  account_access: (t) => /\b(log|logged|logging|sign|signed|signing) ?-?(in|on)\b|\blog-?in\b|\bpasswords?\b|\blocked out\b|\b(verification|sign-in|login) (code|link|email)\b/.test(t),
  billing: (t) => /\b(billed|billing|charged|invoices?|refund\w*|payments?|(credit|debit) card)\b/.test(t) || (PRICE.test(t) && MEMBERSHIP.test(t)),
  cancellation: (t) => CANCEL.test(t) && MEMBERSHIP.test(t),
  technical: (t) => FAILS.test(t) && APP_PART.test(t),
};

/** One spelling for the rules: no accents, no invisible characters, plain apostrophes, single spaces, lower case. */
const plain = (message: string): string =>
  message.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

export function classify(message: string): Classification {
  const text = plain(message);
  if (URGENT.some((rule) => rule.test(text))) return { category: "restricted", priority: "urgent" };
  if (RESTRICTED.some((rule) => rule.test(text))) return { category: "restricted", priority: "normal" };
  const unknown = { category: "unknown", priority: "normal" } as const;
  // The rules read English. Another script could say anything.
  if (text.length > LONGEST_PLAIN || /[^\p{Script=Latin}\p{Script=Common}]/u.test(text)) return unknown;
  const found = (Object.keys(SUBJECTS) as (keyof typeof SUBJECTS)[]).filter((subject) => SUBJECTS[subject](text));
  return found.length === 1 ? { category: found[0], priority: "normal" } : unknown;
}
