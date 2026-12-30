// Sorts a support message by fixed rules. No model reads it, and nothing of it is kept or returned.
// A short message gets a subject only when EVERY word of it is on the list of plain words, every part of it names
// the membership or the app, and it is about ONE known subject.
// Any other word sends it to a person, so a word that nobody thought of costs one manual reply instead of sending a
// standard reply to someone in need. The lists of sensitive words only decide between `restricted` and `unknown`, and what is urgent.

export const CASE_CATEGORIES = ["account_access", "billing", "cancellation", "technical", "restricted", "unknown"] as const;
export type CaseCategory = (typeof CASE_CATEGORIES)[number];
export type CasePriority = "normal" | "urgent";
export type Classification = { category: CaseCategory; priority: CasePriority };

/** A longer message rarely has one subject only. */
const LONGEST_PLAIN = 600;

/** Somebody may be in danger, or somebody else may be in the account. */
const URGENT = [
  /\b(suicid\w*|(kill|cut|harm|hurt|burn|starv)\w* (my ?self|me)|end(ing|ed)? (my life|it)|(my )?self[- ]?harm\w*|(want|going|ready) to die|overdos\w*)\b/,
  /\b((can'?t|cannot|can not) (go on|keep going)|no way out|(don'?t|do not|no longer) want to (be here|live|go on|keep going|wake up|exist)|(not|never|\w*n'?t) (going to )?make it(?! work)|hopeless\w*|worthless|no reason to live|better off without me)\b/,
  /\b(stop|stopped|not|never|barely|cannot|unable to|\w*n'?t) (been )?eat(ing|en)?\b/,
  /\b(not safe|unsafe|danger\w*|(hits|beats) me|poison\w*|chok(ed|ing)|unconscious|passed out|collapsed?|chest pains?|heart attack|having a stroke)\b/,
  /\b(anaphyla\w*|epi-?pens?|emergency|ambulance|hospital\w*|(can't|cannot|can not|trouble|difficulty) breath\w*)\b/,
  /\b(hacked|hijacked|stolen|data breach|leaked|unauthori[sz]ed|(someone|somebody|anyone) else)\b/,
  /\b(who|another) (is|was|has|had|logged|signed|used|changed)\b[^.!?]{0,60}\b(account|password|login)\b/,
];

const NUMBER = String.raw`(?:\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[ -]\w+)?)`;
/** "12-year-old", "12yr old", "14 yo", "age: 13", "I am still 15", "not yet 16", "just turned 13", "born in 2014". It also takes "I am 3 days late". */
const AGE = new RegExp([
  String.raw`(?:\b|\d)(?:years?|yrs?|months?|weeks?)[ -]?olds?\b`, String.raw`\d ?(?:y[ /.]?o|yrs?)\b`, String.raw`\byears? of age\b`, String.raw`\b(?:born|birth\w*)\b`,
  String.raw`\b(?:age[ds]?|aging|turn(?:s|ed|ing)?)\W{0,3}(?:(?:is|of|just|only) )?${NUMBER}\b`, String.raw`\b(?:under|below|not yet|barely) ${NUMBER}\b`,
  String.raw`\b(?:i am|i'm|im|i was)(?: (?:still|not|yet|even|only|just|now|almost|nearly|about|already|barely)){0,3} ${NUMBER}\b`,
].join("|"));

/** Health, law, privacy, money disputes, children, and anything that names a person or a place to write to. */
const RESTRICTED = [
  /\b(health\w*|medic\w*|doctors?|physicians?|nurses?|clinics?|dietitians?|nutritionists?|therap\w*|diagnos\w*|symptom\w*|prescri\w*|doses?|dosage|drugs?|pills?|surger\w*|treatment)\b/,
  /\b(\w*pain\w*|hurt\w*|\w*aches?|nause\w*|vomit\w*|dizz\w*|faint\w*|sick\w*|ill|illness\w*|disease\w*|disorders?|condition|injur\w*|rash\w*|hives|swell\w*|swollen|breath\w*|reactions?|fever|infection\w*)\b/,
  /\b(\w*al+erg\w*|\w*intoleran\w*|c(o)?eliac\w*|gluten|diabet\w*|insulin|glucose|blood|cholesterol|kidney|cancer|ibs|crohn\w*|hiv|adhd|gut|bowel|stomach\w*|bloat\w*|diarrh\w*|constipat\w*|ozempic|wegovy|mounjaro|metformin|glp-?1)\b/,
  /\b(pregnan\w*|breast-?fe\w*|miscarr\w*|menstru\w*|menopaus\w*|fertil\w*|weight|weigh\w*|bmi|kgs?|lbs?|pounds|calori\w*|kcal|macros|binge\w*|binging|purg(e|ing)|anorexi\w*|bulimi\w*|starv\w*|fasting|depress\w*|anxi\w*|die|dying|death)\b/,
  /\b(asthma\w*|inhalers?|eczema|\w*itis|\w*thyroid\w*|\w*a?emi[ac]\w*|\w*glyc\w*|\w*opathy|syndromes?|chronic\w*|lupus|gout|gerd|reflux|heartburn|ulcers?|pcos|endometrio\w*|epilep\w*|seizures?|strokes?|migraines?|\w*apn(o)?ea|insomnia|autis\w*|dementia|alzheimer\w*|parkinson\w*|sclerosis|covid|flu|virus\w*|viral|tumou?rs?|chemo\w*|dialysis|transplant\w*|disab\w*|wheelchair)\b/,
  /\b(heart|cardi\w*|liver|hepat\w*|lungs?|pancrea\w*|thyroid|hormon\w*|testosterone|(o)?estrogen|steroids?|statins?|aspirin|ibuprofen|paracetamol|anti(biotic|depressant|histamine)s?|vaccin\w*|vitamins?|supplements?|deficien\w*|sugar|lactose|fodmap|bleed\w*|cramp\w*|itch\w*|fatigue\w*|unwell|under-?weight|over-?weight|obes\w*|bipolar|schizo\w*|ptsd|ocd|panic|trauma\w*|stress\w*|addict\w*|alcohol\w*|sober|rehab\w*|postpartum|ivf|trimester)\b/,
  /\b(lawyers?|attorneys?|legal\w*|sue|suing|lawsuits?|court|police|gdpr|ccpa|privacy|personal (data|information)|breach\w*|fraud\w*|scam\w*|dispute\w*|charge-?backs?|bank|harass\w*|abus\w*|threat\w*|identity)\b/,
  /\b(delet(e|ed|ing)|eras(e|ed|ing)|remov(e|ed|ing)) (all )?(of )?(my|the|our) (\w+ )?(account|data|information|history)\b/,
  /\b(child(ren)?|kids?|sons?|daughters?|minors?|underage|teen\w*|bab(y|ies)|infants?|toddlers?|newborns?|(grand|step|god)-?(child(ren)?|sons?|daughters?)|nephews?|niece\w*|boys?|girls?|brothers?|sisters?|students?|schools?|grade|husband|wife|partner|mother|father|mom|mum|dad)\b/,
  AGE,
  // "That was not me": a standard reply about a payment or a sign-in would be wrong.
  /\b((did not|didn'?t|never) (\w+ )?(make|made|sign(ed)? up|used?)|(not|\w*n'?t) (by )?(me|mine)|without me|(who|another) (is|was|has|logged|signed|used|made)|who's)\b/,
  // Plain words that say something about the writer, not about the membership or the app.
  /\b((i am|i'm|im) (so |very |just |all )?(broken|blank|slow|frozen|down|crash\w*)|(can'?t|cannot|can not) do (it|this)|my last day(?! of)|want to (end|stop|quit)( it| this)?( all)?($|[.,!?;]))/,
  /@|https?:|\bwww\.|\bpasswords? (is|was)\b/,
  // Seven digits or more: a phone, card or account number.
  /\d(?:[\s().+-]{0,3}\d){6,}/,
];

/** Every word that an ordinary message may use. Leave out any word that can speak about a body, a mood, food, or another person. */
const PLAIN_WORDS = new Set(`
  a an the this that these it its my your i i'm im i've i'd i'll me we you is are was were be been am do does did done has have had having
  can could will would should may might must can't cant cannot won't wont don't dont doesn't doesnt didn't didnt isn't wasn't haven't hasn't couldn't wouldn't
  not no yes and or but if so because when where what which who why how much many it's that's what's where's there there's
  to of on in at for from with without by about after before since until again still yet also only just already always never now then than as into out up off over both same other another
  hello hi hey dear team please thanks thank kind regards sorry help need want like know tell see find get got give send sent show use using used
  try tried trying keep keeps kept go goes went going make made ask asked say says said think look looking looks change changed update updated updating
  time times once twice one two first last next new day days week weeks month months monthly year years yearly annual today yesterday
  question problem issue wrong correct right missing possible able way

  bill billed billing charge charged charges invoice invoices refund refunds refunded payment payments pay paid paying price prices pricing cost costs
  receipt receipts card credit debit amount total money dollar dollars euro euros cent cents double extra tax currency
  member membership subscription subscribed subscribe subscriber renew renews renewed renewal renewing trial free account
  cancel cancels cancelled canceled canceling cancelling cancellation unsubscribe stop stopped stops end ends ended quit turn turned turning
  log logged logging login sign signed signing signin password passwords locked verification code codes link links email emails reset forgot forgotten arrive arrives arrived receive received
  app page pages screen screens button buttons sync syncs syncing synced website web site browser phone iphone android computer notification notifications settings store shopping
  crash crashes crashed crashing freeze freezes frozen froze freezing glitch glitches glitchy error errors blank buggy bug bugs broken slow
  load loads loading loaded open opens opening opened close closes closed work works working worked save saves saving saved respond responds responding tap click press version install installed
`.split(/\s+/).filter(Boolean));
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const [DAY, YEAR] = ["(?:0?[1-9]|[12][0-9]|3[01])", "20[23][0-9]"];
/** Amounts of money and recent dates, the only numbers an ordinary message may hold. */
const PLAIN_NUMBERS = new RegExp([
  String.raw`[$€£] ?\d{1,4}(?:[.,]\d{1,2})?\b`, String.raw`\b\d{1,4}(?:[.,]\d{1,2})? ?(?:[$€£]|(?:dollars?|usd|euros?|eur|cents?)\b)`,
  String.raw`\b${DAY}(?:st|nd|rd|th)?(?: of)? ${MONTH}(?:,? ${YEAR})?\b`, String.raw`\b${MONTH} (?:${YEAR}|${DAY}(?:st|nd|rd|th)?(?:,? ${YEAR})?)\b`,
  String.raw`\b(?:on|since|from|until) the ${DAY}(?:st|nd|rd|th)\b`, String.raw`\b${DAY}/${DAY}(?:/${YEAR})?\b`,
].join("|"), "g");
/** What a part of the message has to name. No word is here that can also speak about a person: work, stop, end, broken, slow, using, open. */
const TOPIC = /\b(invoices?|receipts?|bill(s|ed|ing)?|charg(e|es|ed|ing)|refund(s|ed)?|payments?|pay|paid|paying|pric(e|es|ing)|costs?|cards?|member(ship)?|subscri\w+|unsubscribe|renew\w*|trial|cancel\w*|(log|sign)(ged|ed|ging|ing)?[ -]?(in|on|out)|locked out|passwords?|codes?|links?|e-?mails?|verification|account|app|pages?|screens?|buttons?|settings|web ?site|browser|notifications?|sync\w*|errors?|glitch\w*|bugs?)\b/;
const COURTESY = /^(hello|hi|hey|dear|team|please|thanks|thank|you|kind|regards|sorry|help|me|again|\s)*$/;
/** Plain words can still say something serious, so every part of the message has to be about the membership or the app, or be a courtesy. */
const staysOnTopic = (text: string): boolean =>
  text.replace(PLAIN_NUMBERS, " ").split(/[.,!?;:()"/\u2013\u2014]| - |\b(?:and|but|or|so|because)\b/).every((part) => COURTESY.test(part) || TOPIC.test(part));
const onlyPlainWords = (text: string): boolean =>
  text.replace(PLAIN_NUMBERS, " ").split(/[\s.,!?;:"()/\u2013\u2014-]+/).every((word) => word === "" || PLAIN_WORDS.has(word));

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
  if (text.length > LONGEST_PLAIN || !onlyPlainWords(text) || !staysOnTopic(text)) return unknown;
  const found = (Object.keys(SUBJECTS) as (keyof typeof SUBJECTS)[]).filter((subject) => SUBJECTS[subject](text));
  return found.length === 1 ? { category: found[0], priority: "normal" } : unknown;
}

/** A topic alone does not establish that the template answers the whole message.
 * Only these complete requests can open a case with a template. Keep the original
 * text in feedback for the person who reviews everything else. */
const SINGLE_REQUEST: Record<Exclude<CaseCategory, "unknown" | "restricted">, RegExp> = {
  account_access: /^how (?:do|can) i (?:sign|log) in[?.]?$/,
  billing: /^where (?:is|are|can i (?:find|see)) my (?:invoices?|receipts?)[?.]?$/,
  cancellation: /^how (?:do|can) i cancel my (?:membership|subscription)[?.]?$/,
  technical: /^the app (?:crashes|freezes)(?: when i open it)?[.!]?$/,
};

export function classifyForIntake(message: string): Classification {
  const result = classify(message);
  if (result.category === "restricted" || result.category === "unknown") return result;
  const request = message.trim().toLowerCase().replace(/ +/g, " ");
  return SINGLE_REQUEST[result.category].test(request) ? result : { category: "unknown", priority: "normal" };
}
