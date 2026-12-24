/** The word lists of `lib/coach/learn.ts`. They read text that `factWords` made plain: lower case, no apostrophes, no punctuation. */

/** Each match turns the sense once. "Any more" is no match of its own: "not … any more" is one "no". */
export const AGAINST = /\b(?:no(?! more than)|not|never|none|nothing|nobody|without|cannot|dont|doesnt|didnt|isnt|arent|wasnt|werent|cant|couldnt|wont|wouldnt|shouldnt|havent|hasnt|hadnt|aint|mustnt|nor|hat(?:e|es|ed)|dislik(?:e|es|ed)|avoid\w*|skip\w*|stop(?:s|ped)?|quit\w*|gave up|off|free|less|rarely|hardly|barely|seldom|disgust\w*|gross|yuck\w*|awful|horrible|terrible|sick of|tired of)\b/g;
export const TASTE = /\b(?:(?:dis)?lik(?:e|es|ed|ing)|lov(?:e|es|ed|ing)|enjoy\w*|prefer\w*|rather|favou?rites?|fave|fan|person|into|get enough|hat(?:e|es|ed)|stand|crav\w*|ador\w*|disgust\w*|gross|yuck\w*|awful|horrible|terrible|delicious|yummy|tasty|best|great|sick of|tired of)\b/;
export const FIRST_PERSON = /\b(?:i|im|ive|id|ill|my|me|mine|we|weve|our|us)\b/;
/** "Hate mushrooms", "no breakfast on Fridays", "works for me": the person, without the word I. */
export const STARTS_PLAIN = /^(?:please |also |and |but |ok |yes |no )?(?:hate|love|like|dont|do|never|no|not|always|usually|prefer|keep|call|use|train|run|work|cook|eat|drink|live|sleep|starting|from|remember|breakfast|lunch|dinner|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b/;
export const OTHERS = /\b(?:s?he|s?hes|they|theyre|theyve|his|h[ei]rs?|their|someone|somebody|everyone|people|you (?:think|thought|say|said|told|know))\b/;
export const PEOPLE = /\b(?:wife|husband|partner|spouse|girlfriend|boyfriend|fiance\w*|ex|mother|mom|mum|father|dad|parents?|sons?|daughters?|kids?|child|children|baby(?! (?:spinach|carrots?|corn|potato\w*|kale|leaf|leaves|food))|babies|toddler|twins?|brothers?|sisters?|siblings?|grand(?:ma|pa|mother|father|parents?|sons?|daughters?|kids?|child\w*)|gran|granny|nana?|aunt\w*|uncle|cousins?|nieces?|nephews?|friends?|mates?|roommates?|flatmates?|housemates?|colleagues?|coworkers?|trainer|boss|neighbou?rs?|family)\b/;
export const SENSITIVE = /\b(?:asthma|diabet\w*|pregnan\w*|breastfeed\w*|medic\w*|meds|pills?|tablets?|doctors?|nurse said|physio\w*|surger\w*|operation|injur\w*|condition|disease|disorders?|syndrome|blood|bp|cholesterol|cancer|chemo|depress\w*|antidepress\w*|anxi\w*|panic|bipolar|therap\w*|diagnos\w*|insulin|ozempic|wegovy|mounjaro|statins?|heart|kidneys?|liver|thyroid|arthritis|gout|crohns?|colitis|ibs|ulcers?|reflux|hernia|acl|sprain\w*|fractur\w*|torn|tore|broke|broken|bad (?:back|knees?|shoulders?|hips?|ankles?)|epilep\w*|seizures?|hiv|pcos|endometrio\w*|hypertens\w*|an(?:a)?emi[ac]|insomnia|migraines?|hearing|blind|deaf|anorexi\w*|bulimi\w*|bing\w*|adhd|autis\w*|menopaus\w*|periods?|ivf|conceive|fertil\w*|disab\w*|wheelchair|addict\w*|alcoholic|sober|recovering|smok\w*|vap(?:e|es|ing)|weed|drugs?|christian|catholic|muslim|jewish|hindu|sikh|buddhis\w*|church|mosque|pray\w*|ramadan|lent|fast(?:s|ing)|i fast|gay|lesbian|bisexual|queer|trans|transgender|politic\w*|visa|immigra\w*|salary|debts?|unemployed|laid off|divorc\w*|widow\w*)\b/;
/** "My stomach hates dairy" belongs in the food rules. */
export const MY_BODY = /\bmy (?:body|stomach|tummy|belly|gut|guts|skin|throat|face)\b/;

const DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
export const ONCE = new RegExp(`\\b(?:today|todays|tonight|tomorrow|tmrw|tmr|yesterday|this (?:morning|afternoon|evening|week|weekend|month|time|${DAY})|next (?:week|weekend|month|year|time|${DAY})|last (?:night|week|weekend|month|year|time|${DAY})|ago|right now|just now|later|for now|hungry|starving|(?:im|feel|feeling|am) (?:so |really |very |a bit |pretty |just )?(?:tired(?! of)|full(?! time)|busy(?! on| at| in| every)|bored|sore|sick(?! of)|back|here))\\b`);
export const SINCE = new RegExp(`\\b(?:from (?:now|today|tomorrow|this|next|${DAY})|starting|since|remember that)\\b`);
/** It was, it may be, or somebody says so: nothing that stays true. */
export const NOT_SURE = /\b(?:used to|wish|might|i may|we may|doubt|maybe|perhaps|possibly|probably|thinking (?:of|about)|think(?:s)? about|consider\w*|almost|nearly|if|unless|whether|suppose[ds]?|supposing|imagine|assuming|pretend|unsure|not sure|do you|you (?:think|thought|say|said|told|know)|not true|wrong|never said|didnt say|translate|visited|moving to|move to|tried|failed|someone who)\b/;
/** Said in a story, an example or a text to work on: nothing in the message is about them. */
export const STORY = /\b(?:lets say|let us say|say that|hypothetic\w*|for example|imagine|pretend|suppose|translate|rewrite|role ?play|quote)\b/;
export const OFTEN = /\b(?:often|always|usually|sometimes|generally|mostly)\b/;
export const HOW_OFTEN = /\b(?:often|always|usually|sometimes|generally|mostly|every|each|a lot|normally|tend to|most|\w+days)\b/;
export const WANT = /\b(?:wants?|wanna|needs?|hop(?:e|es|ing)|plan(?:s|ning)? to|aim(?:s|ing)?|try|tries|trying|would like|(?:id|i would) (?:really )?(?:like|love|want)|gonna|going to (?!the|my|a|work|bed|school|church)\w+|goal)\b/;
export const QUESTION = /^(?:and |but |so |ok |hey |then )?(?:should|shall|do (?!not)|does|did|can|could|would|will|is|are|am|was|were|has|what|whats|why|how|where|who|which|whose|tell me)\b/;
/** A question that offers something, or asks about one time. */
export const OFFERS = /\b(?:shall|should|want|would|could you|can i|may i|let me|ready|log|did|was|were|have you|had|today|tonight|tomorrow|now|yesterday|this (?:morning|afternoon|evening|week|weekend))\b/;
const AFTER_YES = "(?: (?:yes|i do|i am|i have|they are|it is|thats right|correct|usually|always|mostly|definitely|please|thanks|coach|really))*$";
export const YES = new RegExp(`^(?:yes|yeah|yep|yup|yea|ja|correct|right|exactly|true|i do|i am|sure|always|usually|mostly|definitely|of course|thats right)${AFTER_YES}`);
export const NO = /^(?:no|nope|nah|never|i dont|im not|i do not|not at all)(?: (?:no|never|i dont|im not|i do not|not at all|thanks|coach|really))*$/;

/** Asking to forget: not "don't forget to log lunch", not "remove the rice from my lunch". */
export const FORGETS = /^(?!.*\b(?:dont|do not|never|always|i|wont) forget\b)(?:.*\bforget\b|.*\b(?:delete|remove|erase)\b.*\b(?:that i|memory|fact|remember|know)\b)/;
export const OVER = /\b(?:any ?more|no longer|stopped|quit|used to|gave up|not true|isnt true|(?:thats|is) wrong|moved)\b/;

const REMEMBERS = /\b(?:I(?:['’]ll| will|['’]ve| have| can(?!['’]?t|not)|['’]m going to| am going to)|let me|your coach will)\b[^.!?\n]{0,30}?\b(?:remember(?:ed)?(?! to\b)|(?:keep|kept|bear|have) (?:that |this |it |your \w+ )?in mind|never forget|(?:to|in|updated) (?:my |your |the )?memory)\b|\bI (?:won['’]t|will not) forget\b|\b(?:is|['’]s)(?: now)? in my memory\b|(?:^|[.!?]\s+)\W*(?:saved to (?:my |your )?memory|remembered)\b/im;
const NOTES = /(?:^|[.!?]\s+)\W*(?:got it[,.!]? )?noted\s*(?:[.,!]|$)|\bI(?:['’]ll|['’]ve| will| have)(?: now| also)? (?:note[d]? (?:that|this|it)(?: down)?\s*(?:[.,!]|$)|ma[dk]e a note)/im;
/** "Removed.", "I've updated that.": of a fact, when the turn changed one. With a food in it, it is about a meal. */
export const CHANGED = /^\W*(?:I(?:['’]ve| have)? )?(?:removed|updated|changed|deleted|saved)(?: (?:that|this|it))?(?: for you)?\W*$/i;
/** A sentence that also says what became of a meal: "I've logged lunch and I'll remember that". */
export const CLAIMS_MORE = /\b(?:logged|moved|skipped)\b|^(?!.*\bmemory\b).*\b(?:added|saved|removed|deleted|updated|changed|set) (?!(?:that|this|it)\b)/i;
/** Does the reply say that it keeps something in memory? A turn that acted may note what it did. */
export const isPromise = (reply: string, acted: boolean): boolean => REMEMBERS.test(reply) || (!acted && NOTES.test(reply));

const CALENDAR = new Set("Monday Mondays Tuesday Tuesdays Wednesday Wednesdays Thursday Thursdays Friday Fridays Saturday Saturdays Sunday Sundays January February March April May June July August September October November December Christmas Easter".split(" "));
/** "Lives with Tom", "Anna cooks on Mondays". A place after "in" or "at" is no person. */
export const namesSomeone = (fact: string): boolean =>
  [...fact.matchAll(/\b(?:with|for|and|by) ([A-Z][a-z]+)/g)].some((m) => !CALENDAR.has(m[1]));
