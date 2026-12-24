/** The rules for what a chef writes, one set for the phone and the server. Each answers in words a person can act on. */
import type { ChefContact, ChefDraft, ChefPaper } from "./types";

const ALLERGEN = "(?:allergens?|allerg(?:y|ies)|gluten|wheat|(?:tree[ -])?nuts?|peanuts?|dairy|lactose|milk|eggs?|soy|sesame|(?:shell)?fish|co?eliac)";
const GAP = "[\\s\\p{Pd}]*";
/** Nobody can check these from here, and a person who trusts one can be hurt by it. */
const PROMISE = new RegExp([
  `\\b${ALLERGEN}${GAP}(?:free|safe|friendly|proof)\\b`, `\\bfree (?:of|from) (?:\\w+ )?${ALLERGEN}\\b`,
  `\\b(?:no|zero|without) ${ALLERGEN}\\b`, "\\bsafe for\\b", `\\b(?:hypo|anti)${GAP}aller`,
  "\\b(?:cure|heal|treat|reverse|prevent)s?\\b.{0,30}\\b(?:diabetes|disease|cancer|illness|condition|obesity|inflammation)",
].join("|"), "iu");
const REACH = /https?:|www\.|\S@\S|\b\w+\.(?:com|net|org|co|io|me|app)\b|\d{3}[\s).-]*\d{3}[\s.-]*\d{4}|(?:^|\s)@\w{3,}/i;
const STATES = ("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA "
  + "RI SC SD TN TX UT VT VA WA WV WI WY").split(" ");
const LOWEST = 20, HIGHEST = 5000;

export function wordsProblem(text: string): string | null {
  if (PROMISE.test(text)) return "Leave out promises about allergies or health. People can ask you about them directly.";
  if (REACH.test(text)) return "Leave links, emails and phone numbers out of here. They go in the contact step.";
  return null;
}

export function contactProblem({ kind, value }: ChefContact): string | null {
  if (kind === "email") return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(value) ? null : "This does not look like an email address.";
  if (kind === "phone") {
    const digits = value.replace(/\D/g, "").length;
    return /^\+?[\d\s().-]+$/.test(value) && digits >= 10 && digits <= 15 ? null : "Write the phone number with its area code.";
  }
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && !url.port && /\.[a-z]{2,}$/i.test(url.hostname)) return null;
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
  // A cook who comes home needs no food permit in many places, and a caterer does.
  if (service === "home" && /\bcater/i.test(`${name ?? ""} ${about ?? ""}`)) return "Leave out the word catering: it needs other permits. Write personal chef.";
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
