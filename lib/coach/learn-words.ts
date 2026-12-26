/** The word lists of `lib/coach/learn.ts`. They read text that `factWords` made plain: lower case, no apostrophes, no punctuation. */

/** Each match turns the sense once. "Any more" is no match of its own: "not … any more" is one "no". */
export const AGAINST = /\b(?:no(?! more than)|not|never|none|nothing|nobody|without|cannot|dont|doesnt|didnt|isnt|arent|wasnt|werent|cant|couldnt|wont|wouldnt|shouldnt|havent|hasnt|hadnt|aint|mustnt|nor|hat(?:e|es|ed)|dislik(?:e|es|ed)|avoid\w*|skip\w*|stop(?:s|ped)?|quit\w*|gave up|off|free|less|rarely|hardly|barely|seldom|disgust\w*|gross|yuck\w*|awful|horrible|terrible|sick of|tired of)\b/g;
export const TASTE = /\b(?:(?:dis)?lik(?:e|es|ed|ing)|lov(?:e|es|ed|ing)|enjoy\w*|prefer\w*|rather|favou?rites?|fave|fan|person|into|get enough|hat(?:e|es|ed)|stand|ador\w*|disgust\w*|gross|yuck\w*|awful|horrible|terrible|delicious|yummy|tasty|best|great|sick of|tired of)\b/;
export const FIRST_PERSON = /\b(?:i|im|ive|id|ill|my|me|mine|we|weve|our|us)\b/;
export const OTHERS = /\b(?:s?he|s?hes|they|theyre|theyve|his|h[ei]rs?|their|someone|somebody|everyone|people|you (?:think|thought|say|said|told|know))\b/;
export const PEOPLE = /\b(?:wife|husband|partner|spouse|girlfriend|boyfriend|fiance\w*|ex|mother|mom|mum|father|dad|parents?|sons?|daughters?|kids?|child|children|baby(?! (?:spinach|carrots?|corn|potato\w*|kale|leaf|leaves|food))|babies|toddler|twins?|brothers?|sisters?|siblings?|grand(?:dad|ma|pa|mother|father|parents?|sons?|daughters?|kids?|child\w*)|gran|granny|nana?|aunt\w*|uncle|cousins?|nieces?|nephews?|friends?|mates?|roommates?|flatmates?|housemates?|colleagues?|coworkers?|trainer|boss|manager|clients?|neighbou?rs?|family|married|bf|gf|hubby|other half|little ones?|lady)\b/;
export const SENSITIVE = /\b(?:laxatives?|methadone|antacids?|edibles|beers?|wines?|gin|rum|booze|alcohol|drinking|cocktails?|cocaine|cannabis|dialysis|asthma|diabet\w*|pregnan\w*|breastfeed\w*|medic\w*|meds|pills?|tablets?|doctors?|nurse said|physio\w*|surger\w*|operation|injur\w*|condition|disease|disorders?|syndrome|blood|bp|cholesterol|cancer|chemo|depress\w*|antidepress\w*|anxi\w*|panic|bipolar|therap\w*|diagnos\w*|insulin|ozempic|wegovy|mounjaro|statins?|heart|kidneys?|liver|thyroid|arthritis|gout|crohns?|colitis|ibs|ulcers?|reflux|hernia|acl|sprain\w*|fractur\w*|torn|tore|broke|broken|bad (?:back|knees?|shoulders?|hips?|ankles?)|epilep\w*|seizures?|hiv|pcos|endometrio\w*|hypertens\w*|an(?:a)?emi[ac]|insomnia|migraines?|hearing|blind|deaf|anorexi\w*|bulimi\w*|bing\w*|adhd|autis\w*|menopaus\w*|periods?|ivf|conceive|fertil\w*|disab\w*|wheelchair|addict\w*|alcoholic|sober|recovering|smok\w*|vap(?:e|es|ing)|weed|drugs?|christian|catholic|muslim|jewish|hindu|sikh|buddhis\w*|church|mosque|pray\w*|ramadan|lent|fast(?:s|ing)|i fast|gay|lesbian|bisexual|queer|trans|transgender|politic\w*|visa|immigra\w*|salary|debts?|unemployed|laid off|divorc\w*|widow\w*|lupus|psoriasis|stroke|apn(?:o)?ea|sciatica|slipped|disc|metformin|melatonin|testosterone|steroids?|hormones?|obese|starv\w*|purg\w*|shabbat|sabbath|temple|synagogue|pregnancy|ptsd|ocd|chronic|allergist|vodka|whisk\w*|drunk|hangover|\w{3,}(?:itis|osis|algia|pathy|emia|mycin|cillin|pril|olol|azole|oxetine))\b/;
/** What people take next to their food. It is never kept without a question, whatever topic the model gives it. */
export const SUPPLEMENT = /\b(?:supplements?|\w*vitamins?|creatine|whey|casein|collagen|protein (?:powder|shake|isolate)s?|magnesium|zinc|iron|calcium|potassium|selenium|iodine|biotin|fol(?:ate|ic)|omega|(?:fish|krill|liver) oil|melatonin|ashwagandha|electrolytes?|probiotics?|bcaas?|eaas?|glutamine|alanine|citrulline|carnitine|taurine|theanine|valerian|turmeric|curcumin|ginseng|psyllium|caffeine|pre ?workout|\d+ ?(?:mg|mcg|iu))\b/;
/** They say that they take it: "I take", "I'm on", not "the packet says" and not "order". */
export const TAKES = /\b(?:i|we) (?:\w+ ){0,3}?(?:take|use|drink|add|started)\b|\b(?:im|i am|ive been|i have been) (?:\w+ ){0,2}?(?:on|taking|using)\b/;
/** The coach names an amount to take. "Yes" does not make it theirs. */
/** The same without "I take": "my supplements: creatine 5 g", "remember: creatine 5 g every morning", "my daily creatine is 5 g", "taking 5 g creatine every day", "I have 5 g of creatine every morning". */
export const OWN_LIST = /\b(?:my|our) (?:\w+ ){0,2}?(?:supplements?|vitamins?|stack)\b|\bmy (?:daily|usual|morning|evening|nightly)\b|^(?:(?:ok|hey|please|can you|could you|also|and) )*(?:remember|note)\b|^(?:(?:also|and|yes|currently|just|still) )*taking\b|\b(?:i|we) (?:\w+ )?supplement\b|\b(?:i|we) (?:\w+ ){0,2}?(?:have|eat|do|get|mix)\b.*\b(?:every|each|daily|nightly|(?:a|per) day|(?:in the|at|before|after|with) (?:mornings?|evenings?|nights?|bed|breakfast|lunch|dinner|training|workouts?|the gym))\b/;
/** Words of the coach, a label or somebody who advises, and a wish to buy: no amount in them is the person's own. */
export const NOT_THEIRS = /\b(?:you (?:said|told|mentioned|recommend\w*|suggest\w*|showed)|your|labels?|pack(?:et|age)?s?|box|tub|bottle|says?|said|recommend\w*|suggest\w*|advi[sc]e\w*|(?:re)?order|buy|bought|need|want|should|could|would|might|if|then|left|at home|list|cheap|price)\b/;
/** An amount of a supplement. "My vitamin D is 20" is a test, not an amount. */
export const PORTIONED = /\d ?(?:g|gr|grams?|mg|mcg|iu|scoops?|pills?|capsules?|tablets?|drops?)\b/;
export const DOSE = /\btak(?:e|ing)\b.*\d|\d.*\b(?:tak(?:e|ing)|mg|mcg|iu)\b/;
/** "My stomach hates dairy" belongs in the food rules. */
export const MY_BODY = /\bmy (?:body|stomach|tummy|belly|gut|guts|skin|throat|face)\b/;

const DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
export const ONCE = new RegExp(`\\b(?:today|todays|tonight|soon|tomorrow|tmrw|tmr|yesterday|this (?:morning|afternoon|evening|week|weekend|month|time|${DAY})|next (?:week|weekend|month|year|time|${DAY})|last (?:night|week|weekend|month|year|time|${DAY})|ago|right now|just now|later today|for now|have (?:only )?\\d+ (?:min|mins|minutes|hours?)(?! (?:a|per|every|each))|in (?:an? |\\d+ )(?:half )?(?:hours?|minutes?|mins?|while|bit|moment)|hungry|starving|(?:im|feel|feeling|am) (?:so |really |very |a bit |pretty |just )?(?:tired(?! of)|full(?! time)|busy(?! on| at| in| every)|bored|thirsty|exhausted|stuffed|stuck|ready|confused|lost|home(?! by| at)|away|late for|sore|sick(?! of)|back|here))\\b|\\blater$`);
export const SINCE = new RegExp(`\\b(?:from (?:now|today|tomorrow|this|next|${DAY})|starting|since|remember that)\\b`);
/** It was, it may be, it should be, or somebody else is meant: nothing that stays true about them. */
export const NOT_SURE = /\b(?:used to|wish|would(?! (?:like|love|rather|prefer))|could|should|forgot|meaning to|except|apart from|excluding|anything but|everything but|rather have|act like|who|might|i may|we may|doubt|maybe|perhaps|possibly|probably|thinking (?:of|about)|think(?:s)? about|consider\w*|almost|nearly|if|unless|whether|suppose[ds]?|supposing|imagine|assuming|pretend|unsure|not sure|do you|you (?:think|thought|say|said|told|know)|not true|wrong|never said|didnt say|translate|visited|moving to|move to|tried|failed|someone who)\b/;
/** Said in a story, an example or a text to work on: nothing in the message is about them. */
export const STORY = /\b(?:a story|lets say|let us say|say that|hypothetic\w*|for example|imagine|pretend|suppose|translate|rewrite|role ?play|quote|act like)\b/;
export const OFTEN = /\b(?:every|often|always|usually|sometimes|generally|mostly)\b/;
export const HOW_OFTEN = /\b(?:often|always|usually|sometimes|generally|mostly|every|each|a lot|normally|tend to|most|\w+days)\b/;
export const WANT = /\b(?:wants?|wanna|needs?|hop(?:e|es|ing)|plan(?:s|ning)? to|aim(?:s|ing)?|try|tries|trying|would like|(?:id|i would) (?:really )?(?:like|love|want)|gonna|going to (?!the|my|a|work|bed|school|church)\w+|goal)\b/;
export const QUESTION = /^(?:and |but |so |ok |hey |then )?(?:should|shall|do (?!not)|does|did|can|could|would|will|is|are|am|was|were|has|what|whats|why|how|where|who|which|whose|tell me)\b/;
/** A question that offers something, or asks about now. */
export const OFFERS = /\b(?:shall|should|want|would|could you|can i|may i|let me|ready|log|did|was|were|have you|had|today|tonight|tomorrow|now|yesterday|(?:with|like|have) (?:the|this|that|it)|have time|(?:are|re) you (?:\w+ )?\w+ing|how (?:are|do) you (?:feel|today|doing|$)|how are you|can you (?:\w+ )?(?:take|have|use|add|drink|try|manage)|(?:ok|okay|fine|good|alright|happy|comfortable) (?:for|with|if)|works? for you|how long do you have|(?:are|is) you (?!an? )|mind|feel like|think|at home|this (?:morning|afternoon|evening|week|weekend))\b/;
const AFTER_YES = "(?: (?:yes|i do|i am|i have|they are|it is|thats right|correct|usually|always|mostly|definitely|please|thanks|coach|really))*$";
export const YES = new RegExp(`^(?:yes|yeah|yep|yup|yea|ja|correct|right|exactly|true|i do|i am|sure|always|usually|mostly|definitely|of course|thats right)${AFTER_YES}`);
export const NO = /^(?:no|nope|nah|never|not really|i dont|im not|i do not|not at all)(?: (?:no|never|i dont|im not|i do not|not at all|thanks|coach|really))*$/;

/** Asking to forget what it knows: not "forget the rice, give me pasta", not "did you forget that I train?". */
export const FORGETS = /^(?:(?:ok|okay|please|coach|can you|could you) )*(?:forget (?:(?:that|this)(?= (?:i|im|ive|my|we)\b| please$|$)|what|when|where|which|how)\b|(?:delete|remove|erase) (?:\w+ ){0,3}(?:memory|memories|fact)\b|(?:delete|remove|erase) (?:that|what) (?:i|my|you know|you remember)\b)/;
/** "I no longer train", "I stopped running": not "I stopped at the shop". */
export const OVER = /^(?:(?:and|also|ok|btw|by the way) )*i\b.*\b(?:any ?more|no longer|used to|(?:stopped|quit|gave up) \w+ing)\b/;
/** The new fact stands in for the older one, and does not come next to it. */
export const CHANGES = /\b(?:now|instead|from now on|any ?more|no longer|changed|switched|moved|starting|these days)\b(?!.*\b(?:also|too|as well|still)\b)/;
export const MEALS = /\b(?:breakfast|lunch|dinner|supper|snacks?)\b/g;

/** What may be missing in the fact when it is kept without a question. Any other word that the fact leaves out can change it. */
export const LIGHT = new Set(("a an the and of to in on at for with from as my me i im ive id am is are be do does have has got it its this that really just also usually normally please ok okay yes hi hey thanks thank you btw well so but coach by way fyi "
  + "remember note know like love enjoy hate prefer dislike dont doesnt not no never cant cannot isnt rather more than fan stand find get enough").split(" "));
export const LIGHT_FOR_STYLE = new Set("your answers answer replies reply keep be with when to using use stop write talk call want".split(" "));
const FILL = "(?:(?:ok|okay|yes|no|hi|hey|hello|thanks|thank you|great|cool|so|and|but|also|btw|by the way|well|fyi|just so you know|usually|normally|mostly|these days|please|coach|remember|that|note|starting|from|now|since|\\w+days) )*", MEAL = "(?:breakfast|lunch|dinner|supper)",
  AIM = "(?:lose|gain|build|improve|maintain|(?:eat|cook|sleep|train|move|walk|run) (?:more|less|better|healthier|earlier|later)|run an?|get (?:stronger|fitter|leaner|faster|healthier|in shape))";
/** The plain statements: a habit, a taste, a home, a job, a budget, a goal. This is a list of what is plain: what is not on it is asked about. */
export const PLAIN = new RegExp(`^${FILL}(?:i (?:(?:usually|normally|generally|mostly|always|often|never|rarely|only|also|just|really|still|dont|do not|(?:cant|cannot)(?= stand| get enough)) )*(?:${[
  "train|exercise|work out|lift|run|jog|swim|cycle|row|climb|hike|walk|stretch|do (?:yoga|pilates|crossfit|cardio|weights)", `eat|snack|cook|batch cook|meal prep|(?:have|skip) (?:my )?${MEAL}|have \\d+ meals|have no (?:oven|car|microwave|freezer|kitchen|time (?:for|to) (?:${MEAL}|cook|eat|train|shop) (?:in|on|before|during))`,
  "shop|spend|work|study|commute|live|wake up|get up|get home|go to (?:bed|work|the gym)|(?:start|finish) work", "like|love|enjoy|prefer|hate|dislike|stand|get enough of",
  `want to ${AIM}`].join("|")})`
  + "|(?:im|i am) (?:(?:not|really|also) )*(?:an? (?:night owl|morning person|early bird|(?:big )?fan|teacher|nurse|student|developer|engineer|designer|chef|driver|writer|vet|lawyer|accountant|freelancer)|training for|trying to " + AIM + ")"
  + "|my (?:(?:food|grocery|weekly|monthly|daily|main|big|fitness|training) )?(?:budget|goal) is|my favou?rite \\w+ (?:is|are))\\b");
/** In a plain statement, still a hint at this one thing, somebody else or something private. */
export const NOT_PLAIN = /\b(?:(?:more|less) than (?:\d+|once|twice)|in \d+$|times a night|work late$|(?:dont|do not) work$|(?:dont|do not|never|rarely) get up|on (?:one|1) leg|too (?:little|much)|very little|out of|fan$|nothing|everything|this|that|these|those|it|your|without|raw|only|secret|strip|sleep (?:alone|badly|poorly|with)|drink (?:too|alone|every|a lot|heavily|at|in|on|after|before|with)|run (?:late|a (?!half|marathon)|on (?!\w+days))|live on|train (?:my|dogs|horses|people|others)|eat my (?!breakfast|lunch|dinner|supper)|the (?!gym|office|pool|park|mornings?|evenings?|afternoons?|night|way|weekends\b|week\b)\w+|with (?!weights|dumbbells|kettlebells|bands|breakfast|lunch|dinner)\w+|(?:love|hate|like|enjoy|dislike|stand) my)\b/;
/** A day or a person: fine in a goal ("a marathon in May"), and else a hint at one time. */
export const DATED = /\b(?:until|on the \d\w*|(?:in|on) (?:\d+ )?(?:january|february|march|april|may|june|july|august|september|october|november|december)|for (?!breakfast|lunch|dinner|supper|work|an?|\d+|one|the)\w+)\b/;
/** What may follow in a plain statement, apart from a number, a day and a place with a capital: when, where, how often and which training. Any other word asks. */
export const USUAL = ("breakfast lunch dinner supper snack meal day daily week weekly weekday weekend month monthly morning evening afternoon night noon midday midnight late early later earlier before after between then time hour minute min am pm oclock half past quarter until till "
  + "home office gym pool park desk school work shift full part remote remotely flat house apartment dorm city town village campus bus bike foot alone out indoors people person per km k mile "
  + "train workout exercise lift run jog swim cycle row climb hike walk stretch yoga pilates crossfit cardio weight leg arm chest back strength cook batch prep shop study commute sleep").split(" ");
/** The same for a goal. */
export const GOALS = ("muscle fat strong fit lean fast healthy healthier shape marathon triathlon race protein vegetable veg fibre fiber water more less better kg kilo lb pound stone "
  + "january february march april may june july august september october november december").split(" ");
/** The same for how the coach talks. */
export const TALK = "answer reply short long brief blunt honest direct detail emoji joke number gram ounce unit metric imperial formal simple sentence word jargon explain exclamation mark plain".split(" ");
/** Where the food stands in a plain statement about food. It is the one place where any word fits. */
export const FOOD_SAID = /\b(?:(eat|snack on)|like|love|enjoy|prefer|hate|dislike|stand|get enough of|fan of|favou?rite \w+ (?:is|are)) (?!(?:to|with|when|while|through|for|because|before|after|at|in|on|by|from|as|if|until)\b)(.+?)(?= (?:when|while|through|because|before|after|at|in|on|by|from|as|for|until|every|each|most)\b|$)/;
/** No food, but a choice of what was offered, or everything at once. */
export const NO_FOOD = /\b(?:option|number|being|what|whatever|who|h[ei]r|his|their)\b|^(?:the )?(?:foods?|eating|both|all|none|neither|either|one|first|second|last|men|women|girls|boys|life|living)$/;
/** True whatever they ask about tonight: how often, a taste, a home, a job. */
export const STAYS = new RegExp(`${HOW_OFTEN.source}|\\b(?:like|love|enjoy|hate|dislike|live|(?:im|i am) an?)\\b`);
/** An aim, said as one. */
export const AIMS = /\b(?:want to|trying to|training for|goal is)\b/;
/** A budget is for a time. */
export const A_TIME = /\b(?:day|week|month|daily|weekly|monthly)\b/;
/** About how the coach should talk. */
export const STYLE = /\b(?:answers?|repl(?:y|ies)|talk|speak|tone|emojis?|call me|brief|short|long|blunt|honest|direct|details?|detailed|jargon|numbers|grams|ounces|units|explain\w*|formal|jokes?|simple|sentences?|words)\b/;
/** For every answer, and not for this one. */
export const ALWAYS = /\b(?:answers|replies|always|never|every|no more|from now on|stop)\b/;
/** Never kept and never asked about. */
export const NEVER = /\b(?:suicid\w*|hat(?:e|ing) (?:my )?(?:life|living|myself)|kill myself|harm(?:ing)? myself|hurt(?:ing)? myself|cut(?:ting)? myself|self harm\w*|end my life|want to die|passwords?|passcode|pin|cvv|card number|social security)\b/;
/** What they have, need or do at this moment: a question about it would be silly. */
export const MOMENT = new RegExp(`^${FILL}(?:(?:im|i am) (?:at|on|in) (?:the|my)|(?:im|i am) in a hurry|ill|i will|i ate|i was|i must|i have (?:to|a question|guests)|i had|ive got (?:to|a question|guests)|i need (?:an?|to|more|some|ideas)|i want (?!to\\b)(?!.*\\b(?:answers?|repl\\w+|recipes?|meals)\\b))\\b`);
/** "I have eggs" is the kitchen, not a taste. */
export const STOCK = new RegExp(`^${FILL}(?:i have|ive|i got|i need)\\b(?!.*\\b(?:breakfast|lunch|dinner|supper|every|always|usually|often|\\w+days)\\b)`);
export const NOW = /\b(?:im|i am|we are|were) (?:\w+ )?(?!evening|morning)\w+ing\b/;
export const REMINDS = /\b(?:remember|note|know|keep in mind) (?:that )?(?=i|im|my)|\bremember\b/;
/** The question that tells: "Can you remember that I'm allergic to kiwi?", not "Do you remember my allergies?". */
export const ASKS_TO_KEEP = /\b(?:remember|note|know|keep in mind) (?:that )?(?:i|im|ive|we)\b|\b(?:can|could|will|would) you (?:please )?(?:remember|note|keep in mind)\b/;
/** How somebody eats, by its name. */
export const DIET = "(?:vegan|vegetarian|pescatarian|kosher|halal|keto|paleo|plant based|(?:gluten|dairy|lactose|sugar|grain|nut) free|(?:low )?fodmap)";
export const SAYS = /\b(?:says?|said|wrote|writes?|tells?|told|asks?|asked|motto|goes|from my)\b/;
export const FILLER = new RegExp(`^${FILL}$`);
/** Of a food, these are for the food rules too: "I quit sugar", "I only eat fish". */
export const CUTS = /\b(?:(?:eats?|drinks?) (?:less|little|zero|minimal)|instead of|prefers? no)\b|\b(?:(?:not|dont|doesnt|never) (?:cooks?|do|takes?)|(?:im|i am) (?:off|done with)|low|without|watch(?:es)? my|small bits|only (?:eats?|drinks?|have)|skips?|quit|(?:gave|given|giving) up|limits?|cuts?|cutting)\b(?! (?:(?:an?|the|my) )?(?:microwave|oven|stove|hob|grill|toaster|air ?fryer|blender|kettle|freezer|kitchen)\b)(?!.*\b(?:breakfast|lunch|dinner|supper|snacks?|meals?|before|after|between|late|early|out|\w+days)\b)/;
/** "I never eat kiwi" is for the food rules, where every meal respects it. "I never eat breakfast" and "no rice after 8" are habits. */
export const LEAVES_OUT = /\b(?:(?:never|not|dont|doesnt|cant|cannot|no longer) (?:ever |really )?(?:eats?|have(?! an?\b)|drinks?|touch)|(?:eats?|drinks?) no|avoids?|avoiding|plants? only|(?:only|mostly) plants?|eats? raw|cutting(?: out)?|cut out)\b(?!.*\b(?:breakfast|lunch|dinner|supper|snacks?|meals?|before|after|until|between|late|early|out|alone|enough|much|home|work|\w+days?|morning|evening|night)\b)/;
export const ORDERS = /^(?:(?:please|can you|could you|and|so|then|ok|also) )*(?:say|explain|write|log|add|make|give|put|swap|change|remove|delete|move|plan|cook|find|show|suggest)\b/;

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
