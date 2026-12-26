/** The rules for what a chef writes, one set for the phone and the server. Each answers in words a person can act on. */
import type { ChefContact, ChefDraft, ChefPaper } from "./types";

const ALLERGEN = "(?:allergens?|allerg(?:y|ies)|gluten|wheat|(?:tree[ -])?nuts?|peanuts?|dairy|lactose|milk|eggs?|soy|sesame|(?:shell)?fish|co?eliacs?)";
/** What nobody sells by itself: "Gluten - free delivery" is a promise, however the dash is written. "Fish - free delivery" is not.
 *  Dairy and wheat are sold ("from a local dairy - free delivery"), so they count where a sentence or a part of it starts. */
const NEVER_SOLD = "(?:allergens?|allerg(?:y|ies)|gluten|lactose|(?:tree[ -])?nut|peanut|soy|co?eliacs?|(?<=(?:^|[.!?,;:\\n]) *)(?:dairy|wheat))";
const GAP = "[^\\S\\n]*\\p{Pd}*[^\\S\\n]*", FEW = "(?:(?:any|all|added|the|top|major|big|common|eight|nine|\\d+) ){0,3}";
/** "sugar, gluten or dairy": what may stand in a list before the allergen. Closed words only, so "no frozen meat or fish" stays. */
const LIST = `(?:(?:(?:added|refined) )?(?:sugar|salt|oils?|grains?|additives|preservatives|${ALLERGEN})(?:,? (?:and|or)|,) ){0,4}`;
/** What makes a word about the body a claim. "My mother had high cholesterol" and "No detox, no diets" are none. */
const BODY = "(?:blood[ -]+(?:sugars?|pressure|glucose)|cholesterol|insulin|(?:auto)?immun(?:e|ity))";
const HELPS = "(?:(?:lower|reduc|boost|balanc|stead|stabl|stabili[sz]|improv|control|manag|regulat|support|strengthen|protect|help|fight)\\w*|keeps?|good|great|better|best|healthy|perfect) (?:[\\p{L}\\d'\u2019-]+ ){0,4}";
const KEPT = "(?:microwave|freezer|oven|dishwasher|days?|reheating|freezing)";
/** The usual ways to say it. No list is complete, so a reviewer reads every listing too. Nobody can check these from
 *  here, and a person who trusts one can be hurt by it. */
const PROMISE = new RegExp([
  // "Eggs - free range" and "Smoked fish - free tasting" are no promise. "Gluten-free tasting" is one: no spaces around the dash.
  `\\b${ALLERGEN}${GAP}(?:free(?!(?:(?<=\\s\\p{Pd}\\sfree)|(?<=eggs free))[ \\p{Pd}]range\\b)(?!(?<=\\s\\p{Pd}\\sfree) (?:delivery|tastings?|samples?)\\b)|safe|friendly|proof|approved)\\b`,
  // Only with spaces around the dash does "Dairy - free-range eggs" speak of the eggs: "my gluten-free range" is a promise.
  `\\b${NEVER_SOLD}${GAP}free\\b(?!(?<=\\s\\p{Pd}\\sfree)[ \\p{Pd}]range\\b)`,
  // A warning that it can happen is honest. A promise that it cannot is not.
  `\\b(?:no|zero|without|never|avoid(?:s|ed|ing)?|prevent(?:s|ed|ing)?|free (?:of|from)|eliminat\\w*) (?:[\\p{L}\\d'\u2019-]+ ){0,3}cross${GAP}(?:contaminat|contact\\b)`,
  // Health: what food does to a body is for a doctor to say.
  `\\b${HELPS}${BODY}\\b`, `\\b${BODY}${GAP}(?:safe|friendly|free|balanc|boost|support|lower|control)`, `\\b(?:low|no|zero)${GAP}cholesterol\\b`, "(?<!\\b(?:no|no more|not a|never a|without) )\\bdetox",
  `\\bfree (?:of|from) ${LIST}${FEW}(?:[\\p{L}\\d'-]+ )?${ALLERGEN}\\b`,
  `(?:\\b(?:no|zero|without|not contain)|n['\u2019]?t contain) ${LIST}${FEW}${ALLERGEN}\\b`,
  `\\b(?:suitable|ok|okay|good|great|perfect) for (?:people with |a )?(?:${ALLERGEN}|diabet(?:ics?|es))\\b`,
  `\\b(?:hypo|anti)${GAP}aller`, `\\bdiabet(?:ic|es)${GAP}(?:safe|friendly|approved)\\b`,
  `\\bsafe for\\b(?! (?:the |your |up to )?(?:(?:\\d+ ?(?:\\p{Pd}|to) ?)?\\w+ )?${KEPT}\\b)`,
  "\\b(?!treated for\\b|healing (?:after|from)\\b)(?:cur|heal|treat|revers|prevent)(?:e?s|e|ed|ing)?\\b.{0,30}\\b(?:diabetes|disease|cancer|illness|condition(?!e|i)|obesity|inflammation)",
].join("|"), "iu");
/** A title or a certificate that the listing does not prove. What was checked stands under the listing, with its date. */
const TITLE = /\b(?:dieti[ct]ians?|nutritionists?|certified(?![ -](?:black )?angus\b)|certifications?|(?<!\bgift )certificates?|accredited)\b/i;
const REACH = /https?:|www\.|\S@\S|\b\w+\.(?:com|net|org|co|io|me|app)\b|\b[\w-]+\.[a-z]{2,}\/\w|\d{3}[\s)./-]*\d{3}[\s./-]*\d{4}|(?:^|\s)@\w{3,}/i;
/** As a person reads it: without invisible characters, and with every kind of dash as one. */
const asRead = (text: string) => text.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "").replace(/[\u2212_]/g, "-");
const STATES = ("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA "
  + "RI SC SD TN TX UT VT VA WA WV WI WY").split(" ");
const LOWEST = 20, HIGHEST = 5000;

export function wordsProblem(written: string): string | null {
  const text = asRead(written);
  if (PROMISE.test(text)) return "Leave out promises about allergies or health. People can ask you about them directly.";
  if (TITLE.test(text)) return "Leave out titles and certificates. The listing shows what we checked.";
  if (REACH.test(text)) return "Leave links, emails and phone numbers out of here. They go in the contact step.";
  return null;
}

export function contactProblem({ kind, value }: ChefContact): string | null {
  if (kind === "email") return /^[^\s@<>()[\]"?#%,;:\\]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(value) ? null : "This does not look like an email address.";
  if (kind === "phone") {
    const digits = value.replace(/\D/g, "").length;
    return /^\+?[\d\s().-]+$/.test(value) && digits >= 10 && digits <= 15 ? null : "Write the phone number with its area code.";
  }
  try {
    const url = new URL(value);
    // `new URL` repairs "https:chef.example.com", which a link would open inside this app: both slashes are asked for.
    if (/^https:\/\/[^\s\\/]\S*$/i.test(value) && !url.username && !url.password && !url.port && /\.[a-z]{2,}$/i.test(url.hostname)) return null;
  } catch { /* said below */ }
  return "Write the whole address, starting with https://";
}

export const paperProblem = ({ expiresOn }: Pick<ChefPaper, "expiresOn">, today: string): string | null =>
  expiresOn < today ? "This paper has run out. Send the new one." : null;

/** The first thing wrong with what is there. What is missing counts only with `whole`, when it is sent. */
export function draftProblem({ listing, details, papers }: ChefDraft, today: string, whole = false): string | null {
  const { name, service, city, state, about, styles, weekFrom, weekTo, contact } = listing;
  for (const text of [name, city, about]) {
    const wrong = text === undefined ? null : wordsProblem(text);
    if (wrong) return wrong;
  }
  if (name !== undefined && !/[\p{L}\p{N}]/u.test(name)) return "Write a name with letters or numbers.";
  // A cook who comes home needs no food permit in many places, and a caterer does.
  if (service === "home" && /\bcater(?:s|ed|er|ers|ing)?\b/i.test(asRead(`${name ?? ""} ${about ?? ""}`))) return "Leave out the word catering: it needs other permits. Write personal chef.";
  if (about !== undefined && about.length < 20) return "Write a sentence or two about your food.";
  if (state !== undefined && !STATES.includes(state)) return "Write the state with its two letters, such as TX.";
  if ([weekFrom, weekTo].some((p) => p !== undefined && (p < LOWEST || p > HIGHEST))) {
    return `Write a price for a week between $${LOWEST} and $${HIGHEST}.`;
  }
  if (weekFrom !== undefined && weekTo !== undefined && weekTo < weekFrom) return "The higher price comes second.";
  const reach = (contact && contactProblem(contact))
    ?? (details.phone === undefined ? null : contactProblem({ kind: "phone", value: details.phone }));
  if (reach || !whole) return reach;
  if ([name, service, city, state, about, styles, weekFrom, weekTo, contact, details.legalName, details.phone]
    .some((v) => v === undefined)) return "Something is still missing. Go through the steps once more.";
  return papers.map((p) => paperProblem(p, today)).find(Boolean) ?? null;
}
