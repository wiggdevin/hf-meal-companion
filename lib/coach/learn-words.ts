/** The word lists of `lib/coach/learn.ts`. They read text that `factWords` made plain: lower case, no apostrophes, no punctuation. */

/** Each match turns the sense once. "Any more" is no match of its own: "not … any more" is one "no". */
export const AGAINST = /\b(?:no(?! more than)|not|never|none|nothing|nobody|without|cannot|dont|doesnt|didnt|isnt|arent|wasnt|werent|cant|couldnt|wont|wouldnt|shouldnt|havent|hasnt|hadnt|aint|mustnt|nor|hat(?:e|es|ed)|dislik(?:e|es|ed)|avoid\w*|skip\w*|stop(?:s|ped)?|quit\w*|gave up|off|free|less|rarely|hardly|barely|seldom|disgust\w*|gross|yuck\w*|awful|horrible|terrible|sick of|tired of)\b/g;
export const TASTE = /\b(?:(?:dis)?lik(?:e|es|ed|ing)|lov(?:e|es|ed|ing)|enjoy\w*|prefer\w*|rather|favou?rites?|fave|fan|person|into|get enough|hat(?:e|es|ed)|stand|ador\w*|disgust\w*|gross|yuck\w*|awful|horrible|terrible|delicious|yummy|tasty|best|great|sick of|tired of)\b/;
export const FIRST_PERSON = /\b(?:i|im|ive|id|ill|my|me|mine|we|weve|our|us)\b/;
export const OTHERS = /\b(?:s?he|s?hes|they|theyre|theyve|his|h[ei]rs?|their|someone|somebody|everyone|people|you (?:think|thought|say|said|told|know))\b/;
export const PEOPLE = /\b(?:wife|husband|partner|spouse|girlfriend|boyfriend|fiance\w*|ex|mother|mom|mum|father|dad|parents?|sons?|daughters?|kids?|child|children|baby(?! (?:spinach|carrots?|corn|potato\w*|kale|leaf|leaves|food))|babies|toddler|twins?|brothers?|sisters?|siblings?|grand(?:dad|ma|pa|mother|father|parents?|sons?|daughters?|kids?|child\w*)|gran|granny|nana?|aunt\w*|uncle|cousins?|nieces?|nephews?|friends?|mates?|roommates?|flatmates?|housemates?|colleagues?|coworkers?|trainer|boss|manager|clients?|neighbou?rs?|family|married|bf|gf|hubby|other half|little ones?|lady)\b/;
export const SENSITIVE = /\b(?:asthma|diabet\w*|pregnan\w*|breastfeed\w*|medic\w*|meds|pills?|tablets?|doctors?|nurse said|physio\w*|surger\w*|operation|injur\w*|condition|disease|disorders?|syndrome|blood|bp|cholesterol|cancer|chemo|depress\w*|antidepress\w*|anxi\w*|panic|bipolar|therap\w*|diagnos\w*|insulin|ozempic|wegovy|mounjaro|statins?|heart|kidneys?|liver|thyroid|arthritis|gout|crohns?|colitis|ibs|ulcers?|reflux|hernia|acl|sprain\w*|fractur\w*|torn|tore|broke|broken|bad (?:back|knees?|shoulders?|hips?|ankles?)|epilep\w*|seizures?|hiv|pcos|endometrio\w*|hypertens\w*|an(?:a)?emi[ac]|insomnia|migraines?|hearing|blind|deaf|anorexi\w*|bulimi\w*|bing\w*|adhd|autis\w*|menopaus\w*|periods?|ivf|conceive|fertil\w*|disab\w*|wheelchair|addict\w*|alcoholic|sober|recovering|smok\w*|vap(?:e|es|ing)|weed|drugs?|christian|catholic|muslim|jewish|hindu|sikh|buddhis\w*|church|mosque|pray\w*|ramadan|lent|fast(?:s|ing)|i fast|gay|lesbian|bisexual|queer|trans|transgender|politic\w*|visa|immigra\w*|salary|debts?|unemployed|laid off|divorc\w*|widow\w*|lupus|psoriasis|stroke|apn(?:o)?ea|sciatica|slipped|disc|metformin|melatonin|testosterone|steroids?|hormones?|obese|starv\w*|purg\w*|shabbat|sabbath|temple|synagogue|pregnancy|ptsd|ocd|chronic|allergist|vodka|whisk\w*|drunk|hangover|\w{3,}(?:itis|osis|algia|pathy|emia|mycin|cillin|pril|olol|azole|oxetine))\b/;
/** "My stomach hates dairy" belongs in the food rules. */
export const MY_BODY = /\bmy (?:body|stomach|tummy|belly|gut|guts|skin|throat|face)\b/;

const DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
export const ONCE = new RegExp(`\\b(?:today|todays|tonight|tomorrow|tmrw|tmr|yesterday|this (?:morning|afternoon|evening|week|weekend|month|time|${DAY})|next (?:week|weekend|month|year|time|${DAY})|last (?:night|week|weekend|month|year|time|${DAY})|ago|right now|just now|later today|for now|have (?:only )?\\d+ (?:min|mins|minutes|hours?) to|hungry|starving|(?:im|feel|feeling|am) (?:so |really |very |a bit |pretty |just )?(?:tired(?! of)|full(?! time)|busy(?! on| at| in| every)|bored|sore|sick(?! of)|back|here))\\b|\\blater$`);
export const SINCE = new RegExp(`\\b(?:from (?:now|today|tomorrow|this|next|${DAY})|starting|since|remember that)\\b`);
/** It was, it may be, it should be, or somebody else is meant: nothing that stays true about them. */
export const NOT_SURE = /\b(?:used to|wish|would(?! (?:like|love|rather|prefer))|could|should|forgot|meaning to|except|apart from|excluding|anything but|everything but|rather have|act like|who|might|i may|we may|doubt|maybe|perhaps|possibly|probably|thinking (?:of|about)|think(?:s)? about|consider\w*|almost|nearly|if|unless|whether|suppose[ds]?|supposing|imagine|assuming|pretend|unsure|not sure|do you|you (?:think|thought|say|said|told|know)|not true|wrong|never said|didnt say|translate|visited|moving to|move to|tried|failed|someone who)\b/;
/** Said in a story, an example or a text to work on: nothing in the message is about them. */
export const STORY = /\b(?:lets say|let us say|say that|hypothetic\w*|for example|imagine|pretend|suppose|translate|rewrite|role ?play|quote|act like)\b/;
export const OFTEN = /\b(?:often|always|usually|sometimes|generally|mostly)\b/;
export const HOW_OFTEN = /\b(?:often|always|usually|sometimes|generally|mostly|every|each|a lot|normally|tend to|most|\w+days)\b/;
export const WANT = /\b(?:wants?|wanna|needs?|hop(?:e|es|ing)|plan(?:s|ning)? to|aim(?:s|ing)?|try|tries|trying|would like|(?:id|i would) (?:really )?(?:like|love|want)|gonna|going to (?!the|my|a|work|bed|school|church)\w+|goal)\b/;
export const QUESTION = /^(?:and |but |so |ok |hey |then )?(?:should|shall|do (?!not)|does|did|can|could|would|will|is|are|am|was|were|has|what|whats|why|how|where|who|which|whose|tell me)\b/;
/** A question that offers something, or asks about now. */
export const OFFERS = /\b(?:shall|should|want|would|could you|can i|may i|let me|ready|log|did|was|were|have you|had|today|tonight|tomorrow|now|yesterday|(?:with|like|have) (?:the|this|that|it)|have time|(?:are|re) you (?:\w+ )?\w+ing|(?:are|is) you (?!an? )|mind|feel like|think|at home|this (?:morning|afternoon|evening|week|weekend))\b/;
const AFTER_YES = "(?: (?:yes|i do|i am|i have|they are|it is|thats right|correct|usually|always|mostly|definitely|please|thanks|coach|really))*$";
export const YES = new RegExp(`^(?:yes|yeah|yep|yup|yea|ja|correct|right|exactly|true|i do|i am|sure|always|usually|mostly|definitely|of course|thats right)${AFTER_YES}`);
export const NO = /^(?:no|nope|nah|never|not really|i dont|im not|i do not|not at all)(?: (?:no|never|i dont|im not|i do not|not at all|thanks|coach|really))*$/;

/** Asking to forget what it knows: not "forget the rice, give me pasta", not "did you forget that I train?". */
export const FORGETS = /^(?:(?:ok|okay|please|coach|can you|could you) )*(?:forget (?:that|this|what|when|where|which|how|about my|my)\b|(?:delete|remove|erase) (?:\w+ ){0,3}(?:memory|memories|fact)\b|(?:delete|remove|erase) (?:that|what) (?:i|my|you know|you remember)\b)/;
/** "I no longer train", "I stopped running": not "I stopped at the shop". */
export const OVER = /^(?:(?:and|also|ok|btw|by the way) )*i\b.*\b(?:any ?more|no longer|used to|(?:stopped|quit|gave up) \w+ing)\b/;
/** The new fact stands in for the older one, and does not come next to it. */
export const CHANGES = /\b(?:now|instead|from now on|any ?more|no longer|changed|switched|moved|starting|these days)\b(?!.*\b(?:also|too|as well|still)\b)/;
export const MEALS = /\b(?:breakfast|lunch|dinner|supper|snacks?)\b/g;

/** What may be missing in the fact when it is kept without a question. Any other word that the fact leaves out can change it. */
export const LIGHT = new Set(("a an the and of to in on at for with from as my me i im ive id am is are be do does have has got it its this that really just also usually normally please ok okay yes hi hey thanks thank you btw well so but coach now by way "
  + "remember note know like love enjoy hate prefer dislike dont doesnt not no never cant cannot isnt rather more than fan stand find get enough").split(" "));
export const LIGHT_FOR_STYLE = new Set("your answers answer replies reply keep be with when to using use stop write talk call want".split(" "));
/** They say it themselves: "I train at noon", "my budget is 60 a week". */
export const THEY_SAY = /^(?:(?:ok|okay|yes|hi|hey|thanks|so|and|but|also|btw|well|please|coach|remember|that|note|by the way|can you|could you|starting|from|now|since|\w+days?|today|tomorrow|next week) )*(?:i|im|ive|my)\b/;
/** Plain words that can still mean now, once, or an illness: "I'm in Rome", "I have a meeting at noon", "I have lupus". */
export const NOT_PLAIN = /\b(?:(?:have|had|got) to|gotta|must|had|was|were|(?:im|i am) (?:at|in|on|out|off)|have an? \w+ (?:at|on)|(?:have|take) \w+$)\b/;
export const NOW = /\b(?:im|i am|we are|were) (?:\w+ )?(?!evening|morning)\w+ing\b/;
export const REMINDS = /\b(?:remember|note|know|keep in mind) (?:that )?(?=i|im|my)|\bremember\b/;
export const SAYS = /\b(?:says?|said|wrote|writes?|tells?|told|asks?|asked|motto|goes|from my)\b/;
/** Around the clause: a filler, another thing they say, or a question. "When I travel" and "except on Fridays" are none. */
export const BESIDE = /^(?:(?:ok|okay|yes|no|hi|hey|hello|thanks|thank you|btw|by the way|great|cool|well|so|and|but|also|please|coach|fyi) ?)*$|^(?:(?:and|but|so|also|because|ok) )*(?:i|im|ive|my|please|plan|give|make|show|log|add|suggest)\b/;
export const TAKES_BACK = /^(?:not|just kidding|jk|kidding|or|at least|only|except|but|sometimes|mostly|when|if|unless|until|well|actually)\b/;
/** "I never eat kiwi" is for the food rules, where every meal respects it. "I never eat breakfast" and "no rice after 8" are habits. */
export const LEAVES_OUT = /\b(?:(?:never|not|dont|doesnt|cant|cannot|no longer) (?:ever |really )?(?:eats?|have|drinks?|touch)|(?:eats?|drinks?) no|avoids?|avoiding|cutting(?: out)?|cut out)\b(?!.*\b(?:breakfast|lunch|dinner|supper|snacks?|meals?|before|after|until|between|late|early|out|alone|enough|much|home|work|\w+days?|morning|evening|night)\b)/;
export const ORDERS = /^(?:please |can you |could you )?(?:say|explain|write|log|add|make|give|put|swap|change|remove|delete|move|plan|cook|find|show|suggest)\b/;

const REMEMBERS = /\b(?:I(?:['’]ll| will|['’]ve| have|['’]m going to| am going to)|let me|your coach will)\b[^.!?\n]{0,30}?\b(?:remember(?:ed)?(?! to\b)|(?:keep|kept|bear|have) (?:that |this |it |your \w+ )?in mind|never forget|(?:to|in|updated) (?:my |your |the )?memory)\b|\bI (?:won['’]t|will not) forget\b|\bnow in my memory\b|(?:^|[.!?]\s+)\W*(?:saved to (?:my |your )?memory|remembered)\b/im;
const NOTES = /(?:^|[.!?]\s+)\W*(?:got it[,.!]? )?noted\s*(?:[.,!]|$)|\bI(?:['’]ll|['’]ve| will| have)(?: now| also)? (?:note[d]? (?:that|this|it)(?: down)?\s*(?:[.,!]|$)|ma[dk]e a note)/im;
/** "Removed.", "I've updated that.": of a fact, when the turn changed one. With a food in it, it is about a meal. */
export const CHANGED = /^\W*(?:I(?:['’]ve| have)? )?(?:removed|updated|changed|deleted|saved)(?: (?:that|this|it))?(?: for you)?\W*$/i;
/** "I've added that to my memory": the words about the memory alone. */
export const TO_MEMORY = /\b(?:I(?:['’]ve| have)? )?(?:(?:added|saved|stored|noted|kept|put) (?:(?:that|this|it) )?(?:to|in) (?:my |your |the )?memory|updated (?:my|your|the) memory)\b/gi;
/** Does the reply say that it keeps something in memory? A turn that acted may note what it did. */
export const isPromise = (reply: string, acted: boolean): boolean => REMEMBERS.test(reply) || (!acted && NOTES.test(reply));

const CALENDAR = new Set("Monday Mondays Tuesday Tuesdays Wednesday Wednesdays Thursday Thursdays Friday Fridays Saturday Saturdays Sunday Sundays January February March April May June July August September October November December Christmas Easter".split(" "));
/** "Lives with Tom", "picks up Leo": a word with a capital that is no day, no first word and no place ("in Leeds", "at Aldi"). */
export const namesIn = (text: string): string[] =>
  [...text.matchAll(/(?<=\w,? )(?<!\b(?:in|at|from|near|to|of|the|on|around|speaks?|watch(?:es)?) )(?!I\b)[A-Z][a-z]+\b/g)].map((m) => m[0]).filter((w) => !CALENDAR.has(w));
