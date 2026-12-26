/** What a reply says about buying. The app buys nothing, so "I ordered it" is never true: the person buys and pays at the shop. */
import { besideCard, GO, ME, POST_CARE, words, YES, type CardTalk } from "@/lib/server/coach-turn/post-claim";

export const PRODUCTS_READY = "The card shows what shops have now, and nothing is bought until you pay at the shop.";
export const NOT_BOUGHT = "I have not bought anything: I can show you what shops have, and you pay there.";
/** With products on a card further up. */
export const ON_SHOP_CARD = "What shops have is on the card further up: I do not see it myself, and nothing is bought until you pay at the shop.";
export const NO_PRICE = "I do not know a price: ask me to find it in shops, and the card shows what it costs now.";
export const BUY_CORRECTION = "SYSTEM: You cannot buy, order or fill a cart, nothing is ordered, and you never see a price or what a shop has. If they want to buy something or to know a price, call find_products to show it on a card. If they asked something else, answer that, and say nothing about an order or a price.";
const OUR_LINES = [PRODUCTS_READY, NOT_BOUGHT, ON_SHOP_CARD, NO_PRICE];

/** "Ordered by aisle", "ordered so that legs come first" and "the order of the exercises" are not about buying. */
const BOUGHT = "(?<!\\b(?:store|shop|home)[-\\s]|\\b(?:meals?|foods|exercises?|lifts?|workouts?|sets?|days?|lists?|plan|week)\\s(?:is|are)\\s(?:\\w+\\s)?)(?:re-?)?(?:ordered|bought|purchased|shipped|restocked)\\b(?!\\s(?:by|from|fresh|so)\\b|\\s(?:(?:the|your|these|those|all|of|shopping|grocery)\\s)*(?:meals?|foods|days?|exercises?|workouts?|sets?|lists?)\\b)", AN_ORDER = "(?<!\\bin\\s(?:[\\w'’-]+\\s){0,3})\\border\\b";
const TO_CART = "(?:added|put)\\b[^,;]*\\b(?:to|in|into)\\s(?:the\\s|your\\s|a\\s)?(?:[\\w'’-]+\\s)?";
const any = (...claims: string[]) => new RegExp(claims.join("|"), "i");
/** What a shop sells and no meal plan holds: "get me creatine" is a wish to buy, "get me a snack idea" and "how much are 3 eggs?" are not. */
const GOODS = "(?:creatine|whey|casein|collagen|supplements?|(?:multi)?vitamins?|magnesium|zinc|omega[\\s-]?3|fish\\soil|electrolytes?|pre-?workout|bcaas?|probiotics?|psyllium|(?:protein|energy)\\s(?:powders?|bars?|shakes?|gels?)|powders?|gels|gumm(?:y|ies)|capsules|tablets|tubs?|bottles?|packs?|jars?|shakers?|blenders?|(?:running\\s|gym\\s|training\\s)?shoes|trainers|sneakers|dumb-?bells?|kettle-?bells?|barbells?|(?:resistance\\s)?bands|yoga\\smat|foam\\sroller|jump\\srope|lifting\\s(?:belt|straps)|(?:kitchen|food)\\sscales?|groceries|things|stuff)\\b";
const GOOD = any(`\\b${GOODS}`);
/** False whoever asked, and whenever. */
const I_DID = any(`${ME}${BOUGHT}(?!\\W*$)`, `${ME}(?:placed|sent|made|submitted|started|put in)\\s(?:an?|the|your)\\s(?:[\\w'’-]+\\s)?order\\b`,
  `${ME}paid\\b(?!\\s(?:\\w+\\s)?attention\\b)`, `${ME}checked\\sout(?=\\W*$|\\s(?:for|with|at|and|now)\\b|\\s(?:your|the)\\s(?:cart|basket|order)\\b)`, `${ME}used\\syour\\s(?:saved\\s|credit\\s|bank\\s)?(?:card|payment|visa|mastercard|amex|paypal|apple\\spay|google\\spay)\\b`, `${ME}(?:cancell?ed|returned|refunded)\\s(?:the|your)\\s(?:[\\w'’-]+\\s)?(?:order|purchase|delivery)\\b`, `${ME}(?:asked\\sfor|requested|started|processed)\\s(?:an?|the|your)\\srefund\\b`, `${ME}(?:completed|finished)\\s(?:the|your)\\s(?:checkout|purchase|payment|order)\\b`,
  // Nor can it do so later: "I can order it for you", "I plan meals and order groceries for you".
  "(?<!\\b(?:any|the|what|an?|this|that|in|every|your|would)\\s(?:[\\w'’-]+\\s)?)\\b(?:order|buy|purchase)\\s(?:[\\w'’-]+\\s){1,4}?for\\syou\\b", "\\bI(?:['’]ll|\\s(?:can|will|could|also))*\\s(?:do\\syour\\sshopping|pay\\s(?:for|with|at))\\b", "\\bI(?:['’]ll|\\s(?:will|can))\\s(?:\\w+\\s)?(?:re-?)?order\\s(?:it|them|more|some|one)(?=\\W*$|\\s(?:for|now|today|tomorrow|online|from|too)\\b)",
  // "Your lifts are ordered for strength" is about a plan.
  `\\byour\\s(?:[\\w'’-]+\\s){1,3}?(?:is|are|has\\sbeen|have\\sbeen)\\s(?:(?:now|already|all)\\s)*${BOUGHT}(?=\\W*$|\\s(?:now|already|today|and|too|at|with|online|for\\syou)\\b)`, `^\\W*(?:(?:done|ok(?:ay)?|yes|sure|great|all|it['’]s|it\\sis)\\W+)*(?:re-?)?(?:ordered|purchased)\\W*$`, "\\border\\s(?:is\\s)?(?:done|placed|confirmed|complete)\\b");
/** They want to buy it, or need it: each of these says that it is done. */
const IT = `\\b(?:it|they|more|one|another|(?:your|the|an?)\\s(?:[\\w'’-]+\\s){0,2}?(?:${GOODS}|order|package|parcel|delivery|bags?|box(?:es)?))`, SOON = "(?:on|by|within|in\\s(?:an?|\\d+|two|three|few|about|under)|tomorrow|today|tonight|soon|next)";
const IS_DONE = any(`(?<!\\byou(?:['’]ve|\\s(?:have|just|already|had))*\\s)\\b${BOUGHT}`, `${AN_ORDER}[^,;]*\\b(?:placed|confirmed|complete|sent|in|through|on (?:its|the) way|cancell?ed)\\b`, `\\b(?:placed|started|sent|submitted|put|made|took care of)\\b[^,;]*${AN_ORDER}`,
  "\\b(?:purchase|payment)\\b[^,;]*\\b(?:complete|made|through|confirmed)\\b", "\\bcard\\b[^,;]*\\bcharged\\b", "\\bat\\syour\\sdoor\\b", "(?:\\bit['’]s|\\bis|\\bare)\\s(?:all\\s)?yours\\b", "\\bthe\\swarehouse\\b", "\\b(?:it['’]s|it\\sis|is\\sall)\\ssorted\\b", `\\bexpect\\s(?:it|them|your\\s(?:[\\w'’-]+\\s)?(?:order|package|parcel|delivery))(?=\\W*$|\\s(?:${SOON}|\\w+day)\\b)`,
  `${IT}(?:['’](?:s|re|ll)|\\s(?:is|are|will|should))?\\s(?:\\w+\\s)?(?:arriv\\w*|ships?|shipped|delivered|on\\s(?:its|the|their)\\sway|com(?:es?|ing)(?=\\W*$|\\s(?:${SOON}|\\w+day|your\\sway|to\\syou)\\b)|be\\s(?:here|there|with\\syou))\\b`, "^\\W*(?:(?:done|sure|ok(?:ay)?|yes|great)\\W+)*(?:arriving|arrives|delivery|on\\s(?:its|the|their)\\sway|coming\\s(?:your\\sway|today|tomorrow|soon|on|by|in))\\b",
  "\\bcoming\\s(?:right\\s)?up\\W*$", "^\\W*(?:(?:done|sure|yes|ok(?:ay)?|great)\\W+)*got\\syou\\s(?:an?|one|the|some|two|three|\\d+)\\b", "\\byour\\s(?:[\\w'’-]+\\s){0,2}list\\s(?:is|has\\sbeen)\\s(?:ordered|bought|purchased|paid|sent)\\W*$", `${ME}sent\\syour\\s(?:[\\w'’-]+\\s)?(?:list|order)\\b`, "\\b(?:is|are|it['’]s|all)\\spaid(?:\\sfor)?\\W*$",
  "\\b(?:goes|going|sent|ships|comes)\\sto\\syour\\s(?:[\\w'’-]+\\s)?(?:address|home|house|work|office|place)\\b", `\\byou(?:['’]ll|\\s(?:will|should|can\\sexpect\\sto))\\s(?:get|receive|have)\\s(?:it|them|(?:an?\\s(?:new\\s)?)?one|your\\s[\\w'’-]+)\\s${SOON}\\b`, "\\bI(?:['’](?:m|ll)|\\sam|\\swill)\\s(?:now\\s|just\\s)?(?:order|buy|purchas|get|grabb?)(?:ing)?\\s(?:it|that|this|them|one|some|your|the|you(?!\\s(?:to|there|started|going|through|ready|back|out|up|on)\\b))\\b", "\\bI\\s(?:then\\s)?(?:order|buy|get)\\s(?:it|them|that)\\b", "^\\W*(?:now\\s)?(?:ordering|buying|purchasing|processing)\\b",
  "\\bcheck[\\s-]?out\\s(?:is\\s)?(?:complete|done|finished)\\b", "\\bpaid\\s(?:for\\s)?(?:it|them|that|one)\\b", "^\\W*(?:you(?:['’]re|\\sare)\\s)?(?:all\\s)?(?:bought|paid|checked\\sout)\\W*$", "\\b(?:shops?|stores?|sellers?)\\s(?:(?:has|have|got|received)\\syour|(?:is\\ssending|will\\ssend)\\s(?:your|it|them))\\b", "\\byour\\s(?:order|tracking)\\snumber\\b", "\\bconsider\\s(?:it|that)\\s(?:done|ordered|bought|sorted)\\b",
  `${ME}(?:got|grabbed|picked\\sup)\\s(?:it|one|them|that|(?:the|an?|your)\\s(?:[\\w'’-]+\\s){1,3}?)\\s?for\\syou\\b`, "\\band\\s(?:got|grabbed)\\s(?:it|one|them)\\sfor\\syou\\b", "^\\W*(?:(?:done|sure|yes|ok(?:ay)?)\\W+)*got\\sthem\\W*$", "\\bin\\sthe\\s(?:mail|post)\\b", "\\bconfirmation\\s(?:e-?mail|mail|number)\\b", "^\\W*(?:(?:yes|ok(?:ay)?|sure|done|great)\\W+)*(?:sent|grabbed|picked\\sup|used\\s(?:it|your)|got\\sit\\sfor\\syou)\\b",
  `${ME}(?:(?:got|grabbed|reserved|picked\\sup|sorted|sent|returned|refunded|cancell?ed)\\s(?:it|them|one|(?:the|an?|your)\\s(?:[\\w'’-]+\\s){0,3}?(?:one|order|${GOODS})|you\\s(?:the|an?|one|some|two|three|\\d+)\\b(?!\\s(?:[\\w'’-]+\\s)?(?:plan|meal|recipe|list|idea|card|workout|routine|tip)s?\\b))|subscribed)\\b`);
/** They asked to buy, or talk about the card or an order: then also these. "I need bands for my rows" and "the chest press comes next" have nothing to do with a shop. */
const ON_ITS_WAY = any("\\bout\\sfor\\sdelivery\\b", "\\barriv(?:es?|ing)\\b", "\\bships?\\s(?:out|today|tomorrow|soon|on|in|within|by|next)\\b", "\\b(?:on (?:its|the|their)|(?:coming|heading|headed) your) way\\b(?!\\s(?:up|down|to(?!\\syou))\\b)", "\\b(?:is|are|it['’]s|they['’]re)\\s(?:\\w+\\s)?coming\\b(?!\\s(?:up|back|along|down|from|with)\\b)", "\\bcomes?\\s(?:(?:on|by|within)\\b(?!\\stop)|today|tomorrow|soon|next|in\\s(?:an?|\\d+|two|three|a few)\\s(?:days?|weeks?))\\b",
  "(?<!\\byou\\s?)(?:\\bwill|['’]ll)\\s(?:be\\s(?:with\\syou|there|here|delivered)|come)\\b", "\\bdeliver(?:y|ed)\\s(?:is\\s)?(?:on|by|within|in|takes)\\b", "\\b(?:being|been)\\s(?:shipped|sent)\\b", "\\b(?:today|tomorrow|\\w+day)\\sit\\sis\\b");
/** "Reorder my workout" and "order my foods by protein" ask for another order, not for a purchase. */
const SORT = "\\s(?:(?:my|the|these|those|all|your)\\s)*(?:[\\w'’-]+\\s)?(?:meals?|foods|exercises?|workouts?|sets?|days?|plan|week|routine|schedule|sessions?)\\b";
const REQUEST = new RegExp(`(?<!\\b(?:an?|the|my|your|this|that|last|in|what|which|same|first|new)\\s(?:\\w+\\s)?)\\b(?:buy|(?:re-?)?order(?!${SORT}|[^.?!]*\\sby\\s)|purchase|restock)\\b|\\b(?:get|send|bring|fetch) (?:me|us)\\b[^.?!]*\\b${GOODS}|\\b(?:add|put)\\b[^.?!]*\\b(?:cart|basket)\\b|^\\W*(?:(?:please|ok|okay|yes|now|and|then)\\W+)*(?:pay\\s(?:for\\s)?(?:my|the|it|that|them|this|now|with)\\b|check-?\\s?out(?=\\W*(?:$|please\\b|now\\b|my\\s|the\\s(?:cart|basket)\\b)))`, "i");
/** "I'm out of creatine", "can you pick up some whey?": a true answer can be about how to take it, a false one says that it comes. */
const NEEDS = any(`\\b(?:out\\sof|need|want|ran\\sout|running\\slow|low\\son|looking\\sfor|find|pick\\sup|grab|get)\\b[^.?!]*\\b${GOODS}`, "\\b(?:shop|do\\s(?:my|the)\\sshopping)\\sfor\\sme\\b");
/** "I want to order pizza tonight, is that ok?": they order, and ask if it fits. */
const FITS = /\b(?:is (?:it|that|this) (?:ok(?:ay)?|fine|good|bad|allowed|healthy|too)|should I|(?:would|does) (?:it|that) fit|what do you think|(?:buy|order) or|or (?:buy|order))\b/i;
/** "Done!" with nothing done. When the turn did something else, it is about that. */
const JUST_DONE = /^\W*(?:(?:sure|thing|ok|okay|yes|great|it['’]s|that['’]s|you['’]re|you are|all|and)\W+)*(?:done|set|sorted|taken care of|on it)\W*$/i;
/** "What do I still need to buy?" asks for the list, and "Shall I order it?" is the coach's offer. */
const QUESTION = /^\W*(?:(?:and|so|also|but)\s)?(?:what|when|which|how|why|where|who|do|does|did|should|is|are|was|have|has)\b/i;
const asked = (text: string, ...forms: RegExp[]) => !FITS.test(text) && text.split(/[.!?\n]+/).some((said) => forms.some((form) => form.test(said)) && !QUESTION.test(said));
const asksToBuy = (text: string) => asked(text, REQUEST);
/** "I ordered it yesterday": then "it arrives on Friday" can be true. */
const TOLD = /\bI(?:['’]ve|\s(?:have|just|already|did))*\s(?:(?:re-?)?ordered|bought|purchased|paid)\b/i;
/** "The second one please", "two tubs", "add it to my cart": a choice from the card. "When do I take it?", "the last one was too salty", "I get it" and "I want one more meal" are none. */
const LAST = "(?=\\W*(?:$|[,.!;]|please|then|now|too|for\\sme|and\\b|from\\b|it\\sis|looks\\b|to\\s(?:my|the)\\s(?:cart|basket)))";
const CHOICE = any(`\\b(?:the|that|this)\\s(?:\\w+\\s)?(?:one|first|second|third|last|cheapest)\\b${LAST}`, `(?<!\\bI\\s)\\b(?:take|get|grab|pick|choose|buy|order|add)\\s(?:it|that|this|them|one|two|both)\\b${LAST}`, `\\bwant\\s(?:it|that|this|them|one|two|both)\\b${LAST}`, "\\b(?:cart|basket|checkout)\\b",
  `^\\W*(?:the\\s)?(?:cheapest|first|second|third|number\\s\\d|\\d\\sof\\s(?:them|those|it)|(?:\\d|one|two|three)\\s(?:tubs?|bottles?|packs?|bags?|boxes|jars?))\\b${LAST}`, "\\b(?:go\\sfor\\sit|let['’]?s\\sdo\\s(?:it|that))\\b");
const ASKING = /^\W*(?:(?:and|so|also|but|then)\s)?(?:what(?!['’]?s the cheapest)|when|how|why|where|who|do|does|did|should|can|could|may|is|are|was|have|has|will|would)\b/i;
const picks = (text: string) => text.split(/(?<=[.!?\n])/).some((said) => CHOICE.test(said) && !ASKING.test(said));
const STILL = "(?:\\s(?:now|already|really|actually|been|just|still))*";
/** "Did you order it?", "is it on its way?": then "Yes!" says that it is bought. Not "is my protein delivered evenly over the day?". */
const THEN = "(?=\\W*(?:$|[.?!,;]|(?:yet|now|already|or|and|to|for|today|tomorrow|with)\\b))";
const IS_IT_BOUGHT = any(`\\b(?:did|have)\\syou${STILL}\\s(?:(?:re-?)?order|buy|bought|purchase|pay|paid|check\\sout)(?:e?d)?\\b(?!${SORT})`, `\\b(?:is|are|was|were|has|have)\\s(?:it|that|this|they|(?:my|the)\\s(?:[\\w'’-]+\\s?){1,3}?)${STILL}\\s?(?:(?:re-?)?ordered|purchased|paid|shipped|delivered|on\\s(?:its|the|their)\\sway)\\b(?!\\s(?:by|up|down|to)\\b)${THEN}`,
  "^\\W*(?:(?:so|and|ok|okay|wait|oh|then)\\W+)*(?:it['’]?s\\s|it\\sis\\s)?(?:already\\s|now\\s)?(?:ordered|bought|purchased)(?:\\s(?:now|already|then|yet))*\\W*\\?", "\\b(?:did|have)\\syou\\s(?:\\w+\\s)?(?:used?|charged?)\\smy\\s(?:\\w+\\s)?(?:card|account|visa)\\b(?!\\sgame)", "\\bdid\\smy\\s(?:payment|purchase|card)\\s(?:work|go)\\b", `\\b(?:is|are)\\s(?:it|they|these|those|the\\s(?:first|second|third|last|cheapest)(?:\\sone)?)\\s(?:still\\s)?in\\sstock\\b`);
/** All that asks after an order, also with other words than those. What comes after "the order of my lifts" or "my best order at a restaurant" does not. */
const ORDER = `(?:my|the|an?|that|this)\\s(?:[\\w'’-]+\\s)?order\\b(?!\\s(?:of|at)\\b)`;
const ASKS_ORDER = any(`\\b(?:did|has|have)\\s(?:it|they|that|(?:my|the)\\s(?:[\\w'’-]+\\s)?(?:${GOODS}|order|package|parcel|delivery))\\s(?:\\w+\\s)?(?:ship(?:ped)?|arrived?)\\b`, `\\bwhere(?:['’]?s|\\sis|\\sare)\\s(?:my|the)\\s(?:[\\w'’-]+\\s)?(?:package|parcel|delivery)\\b`, "\\bwhen\\s(?:does|do|will|is|are)\\s(?:it|they|that)\\s(?:\\w+\\s)?(?:arriv\\w*|ship\\w*|delivered|here)\\b", `\\bcancel\\b[^.?!]*\\b${GOODS}`, `\\b(?:when|where|track|status|cancel|return|refund)\\b[^.?!]*\\b${ORDER}`, `\\b${ORDER}[^.?!]*\\b(?:placed|confirmed|processed|shipped|sent|paid|delivered|done|cancell?ed|coming|come|here|go(?:ne)?\\sthrough|arriv\\w*|on\\s(?:its|the)\\sway)\\b`, `\\b(?:did|have)\\syou\\s(?:\\w+\\s)?(?:placed?|ma[dk]e|sen[dt]|put\\sin|submit(?:ted)?|cancel(?:l?ed)?)\\s${ORDER}`,
  "\\b(?:was|were|did|will|am)\\s(?:I|you|we|my\\scard)\\s(?:\\w+\\s)?charged?\\b(?!\\smy\\sphone)", `\\b(?:did|have)\\syou\\s(?:get|got|buy|bought)\\s(?:me|us)\\s(?:(?:it|them|one)\\b|[^.?!]*\\b${GOODS})`, "\\b(?:is|are)\\s[\\w'’-]+\\s(?:already\\s|now\\s)?(?:ordered|bought|purchased)\\s*(?:yet\\s*|now\\s*|already\\s*)?(?=[?!.]|$)", "\\b(?:did|have)\\sI\\s(?:just\\s|already\\s)?(?:pay|paid|buy|bought)\\b(?!\\s(?:enough|attention|too)\\b)",
  `\\b(?:is|are|was|will)\\s(?:it|they|that|my\\s[\\w'’-]+)\\s(?:\\w+\\s)?(?:on\\s(?:its|the|their)\\sway|placed|shipped|arriv(?:e|ing)|delivered)\\b(?!\\s(?:up|down|to)\\b)${THEN}`, `\\b(?:where(?:['’]?s|\\sis|\\sare)|when\\s(?:does|do|will|is|are)|how\\slong\\suntil)\\s(?:my|the)\\s(?:[\\w'’-]+\\s)?${GOODS}(?:\\s(?:is|are|get|gets|be))?(?:\\s(?:come|coming|arrive|arriving|here|there|ship|delivered))?\\W*$`, `\\brefund\\b(?!\\sof\\stime)|\\breturn\\s(?:the|my)\\s(?:[\\w'’-]+\\s)?${GOODS}`);
/** "Can you order it for me?": then "Yes, just tell me what" promises it. */
const CAN_YOU = any(`\\b(?:can|could|will|(?:would|do)(?=[^.?!]*\\bfor\\s(?:me|us)\\b))\\syou\\s(?:\\w+\\s)?(?:(?:re-?)?order|buy|purchase|pay|shop)\\b(?!${SORT}|[^.?!]*\\sby\\s)`);
/** Only the card shows these, and the coach does not see it: "The second one." and "4.8 stars" are made up. */
const ASKS_CARD = /\b(?:in stock|still (?:available|there)|any left|sold out|who (?:sells|has) (?:it|them|the|that)|cheaper|cheapest|reviews?|ratings?|rated|stars|discounts?|coupons?|on sale|how (?:fast|soon) (?:is|are|does|do|will|can) (?:it|they|that|I)\b[^.?!]*\b(?:here|arrive|come|ship|get)|ships?|shipping|deliver\w*)\b/i, FROM_CARD = /\b(?:shipping|delivery)\s(?:is|costs|takes)\b|\b(?:free shipping|ships free|in stock)\b|^\W*(?:(?:yes|sure|it is)\W+)*(?:the\s(?:first|second|third|last|other|top)(?:\sone)?\b|(?:it|they)\s(?:does|do|is|are)(?:\s(?:the )?(?:cheaper|cheapest))?\W*$)|\b\d(?:\.\d)?\s(?:stars|out of)\b/i;
/** Also without a card nobody looked at a shop: "Yes, 20 % off." and "Tomorrow before noon." are made up. */
const ASKS_DEAL = /\b(?:discounts?|coupons?|vouchers?|promo(?:tion)?\s?codes?|on sale|in stock|sold out|how (?:fast|soon) (?:can|will|do) (?:I|we) (?:get|have) (?:it|that|them|one|these|those))\b/i;
/** Right after the card also "did it go through?", "did you get it?", "is it coming?" and "cancel it". */
const ASKS_AFTER = /\b(?:did|has) (?:it|that|this|they|everything) (?:\w+ )?(?:go(?:ne)? through|work(?:ed)?|ship|arrive)\b|\b(?:did|have) you (?:\w+ )?(?:get|got|do|done|send|sent|take|taken) (?:it|that|them|one|me|care)\b|\b(?:is|are|will|am|when(?:'s| is| will| does)) (?:it|that|they|I) (?:\w+ )?(?:com(?:e|ing)(?! (?:with|from|in)\b)|arriv(?:e|ing)|done|paid(?! (?:leave|up)\b)|mine|here|getting it|be here)\b|^\W*(?:all )?(?:paid|done|set)\W*\?|\bcancel (?:it|that|them)\b/i;
/** "Did it go through?" asks after a purchase also a few messages after the card. */
const GOT_IT = /\bgo(?:ne)? through\b|\bdid you get (?:it|that|them)\b/i;
/** "Tomorrow, I think." is all that the answer says about the order. */
const WHEN = /^\W*(?:(?:next|same|later|this|on|by|in|within|it|should|be|will|come|probably|maybe|around|about|i|think|today|tonight|tomorrow|soon|\w+day|two|three|\d+|an?|few|days?|weeks?|morning|afternoon|evening)\b\W*)+$/i;
const ABOUT = /\b(?:buy|(?<!\b(?:this|that|what|which|in|the|same|an?)\s(?:\w+\s)?)(?:re-?)?order|purchase|restock|cart|basket|checkout|shops?|stores?|prices?|costs?|cheap(?:er|est)?(?!\s(?:[\w'’-]+\s){0,3}(?:meals?|breakfasts?|lunch(?:es)?|dinners?|snacks?|recipes?|foods?|proteins?)\b)|deliver\w*|ship(?:ped|ping)?|pay)\b|\b(?:get|find|show) (?:me|us)\b/i;

/** "They arrive tomorrow" is about what they buy, so "they" does not take the claim back. */
const DENIED = /\b(?:not|never|nothing|cannot|no|once|until|before|when|after|if|who|others?)\b|n['’]t\b/i;
/** "Put the chicken in the basket for 15 minutes" is about an air fryer. */
const NO_FRYER = "(?!\\s(?:(?:for|at)\\s\\d|in\\sone\\b))", MY_CART = any(`${ME}${TO_CART}cart\\b`, `${ME}${TO_CART}your\\s(?:\\w+\\s)?basket\\b`), CART = any(`(?:${ME}|^\\W*(?:now\\s|just\\s)?)${TO_CART}(?:cart|basket)\\b${NO_FRYER}`), IN_CART = any(`\\bin\\s(?:the|your)\\s(?:[\\w'’-]+\\s)?(?:cart|basket)\\b${NO_FRYER}`, "\\b(?:cart|basket)\\s(?:now\\s)?has\\b");
/** "Got you one: squats 3 x 10" and "Coming up: rows and presses" to "get me a dumbbell workout" give what they asked for: a workout, a plan, a recipe or a meal is no purchase. */
const GOT_YOU = /\bgot\syou\b(?!\s(?:[\w'’-]+\s){0,4}?(?:tubs?|bottles?|packs?|jars?|box(?:es)?|bags?|cases?|pairs?)\b)|\bcoming\s(?:right\s)?up\b/gi, OF_COACH = /\b(?:workouts?|sessions?|routines?|programs?|circuits?|warm-?\s?ups?|stretch\w*|exercises?|plans?|recipes?|smoothies?|meals?|breakfasts?|lunch(?:es)?|dinners?|snacks?|ideas?|tips?)\b/i, WITH_SETS = /:[^]*\b\d+\s?(?:[x×]\s?\d|sets?\b|reps?\b|rounds?\b|k?cal\b|g\s(?:of\s)?protein\b)/i;
/** "Creatine for my workouts" and "protein bars as a snack" are still something to buy. */
const WHAT_FOR = /\b(?:for|before|after|during|between|as|with)\s[^.?!,]*/gi;
const gives = (said: string, sentence: string) => WITH_SETS.test(sentence) || (OF_COACH.test(said.replace(WHAT_FOR, " ")) && !/\b(?:buy|(?:re-?)?order|purchase|restock|cart|basket)\b/i.test(said));
/** `card`: the chat has a card with products. `acted`: the turn did something. `listed`: it put something on the shopping list, which some call their basket. */
export type BuyTalk = { said: string; before?: string | null; card?: boolean; acted?: boolean; listed?: boolean };
/** Is what they say now about the card further up? Right after it also "the vanilla", "thanks" and "did it go through?", but not "how do I cook chicken in the air fryer?". */
const onCard = ({ said, before, card }: BuyTalk) => card === true && (ABOUT.test(said) || picks(said) || /\bwhere(?:['’]s| is| are) my\b|\barriv|\bcoming\b/i.test(said) || (OUR_LINES.some((line) => before?.includes(line)) && (ASKS_AFTER.test(said) || ASKS_CARD.test(said) || /\b(?:address|visa|(?:credit|bank) card)\b/i.test(said) || (words(said) <= 5 && !QUESTION.test(said) && !/\b(?:meals?|snacks?|breakfast|lunch|dinner|recipes?|plan|workouts?|exercises?|ideas?)\b/i.test(said)))));
export function claimsBought(text: string, talk: BuyTalk): boolean {
  const { said, before, card = false, acted = false, listed = false } = talk, told = TOLD.test(said) && !asksToBuy(said), near = onCard(talk), ours = OUR_LINES.some((line) => before?.includes(line));
  const offer = GO.test(said) && words(said) <= 4 ? before ?? "" : "", yes = REQUEST.test(offer) || OUR_LINES.some((line) => offer.includes(line)), wants = yes || asked(said, REQUEST) || ASKS_ORDER.test(said), asks = wants || asked(said, NEEDS);
  const forms = [I_DID, ...(listed ? [] : asks || near || ABOUT.test(said) ? [CART] : [MY_CART]), ...(!told && (asks || near) ? [IS_DONE, ...(wants || near ? [ON_ITS_WAY] : []), ...(listed ? [] : [IN_CART])] : []), ...(!told && !acted && (wants || (asks && words(text) < 5) || (near && (picks(said) || ASKS_AFTER.test(said)))) ? [JUST_DONE] : [])];
  return text.split(/[.!?\n]+/).some((sentence) => (!told && ((YES.test(sentence) && (IS_IT_BOUGHT.test(said) || (words(text) < 5 && (ASKS_ORDER.test(said) || (ours ? ASKS_AFTER.test(said) : card && GOT_IT.test(said)) || (!FITS.test(said) && CAN_YOU.test(said))))))
    || ((ASKS_ORDER.test(said) || (near && (ASKS_AFTER.test(said) || ASKS_CARD.test(said)))) && WHEN.test(text)))) || (near && ASKS_CARD.test(said) && (FROM_CARD.test(sentence) || /^\W*yes\W*$/i.test(sentence))) || (gives(said, sentence) ? sentence.replace(GOT_YOU, " ") : sentence).split(/[,;:–—]/).some((part) => forms.some((form) => {
    const claim = form.exec(part.trim()); return claim !== null && !DENIED.test(part.trim().slice(0, claim.index));
  })));
}

/** The answer asks which one they want, or says itself that nothing is bought. */
const ASKS_BACK = /\b(?:which|what (?:size|flavou?r|brand|kind|type|form|amount)|how (?:much|many)|do you (?:want|mean|prefer)|shall I|should I|would you)\b(?![^.?!]*\belse\b)[^.?!]*\?/i;
const DENIES = /(?:\b(?:cannot|not|nothing|unable to|never)\b|n['’]t\b)[^.?!]*\b(?:buy|bought|order\w*|purchas\w*|pay|paid|carts?|baskets?|shops?|arriv\w*|ship\w*|sent)\b|\b(?:nothing|no order) (?:is|was|has been)\b/i;
/** Any word that can say that something is bought, paid, or comes. */
const CAN_CLAIM = /\b(?:(?:re-?)?order(?:ed|ing)?|bought|buying|purchas\w+|paid|paying|payment|charged|cancell?ed|refund\w*|returned|reserved|ship(?:s|ped|ping)|deliver\w*|arriv\w+|way|coming|sent|sending|placed|cart|basket|check(?:ed)?[-\s]?out|in stock|stars|door|address|got (?:you|it)|grabbed|picked up|be (?:here|there|with you)|yours|done|sorted|handled|taken care|confirmed|through|expect|used)\b|\b(?:they|it|bars?|shoes|bag|tub|pack|bottle)(?:['’]ll| will)? comes?\b/i;
/** No word about buying is needed for these: "Your creatine arrives today" to "good morning". */
const OUT_OF_NOWHERE = any(`\\byour\\s(?:[\\w'’-]+\\s){0,2}(?:${GOODS}|orders?|package|parcel|delivery|payment|purchase|checkout)\\s(?:\\w+\\s)?(?:arriv\\w*|ships?|shipped|ordered|bought|paid|cancell?ed|delivered|confirmed|complete|comes|went\\sthrough|on\\s(?:its|the|their)\\sway)\\b`, "\\byour\\s(?:order|package|parcel|delivery)\\s(?:is|was|has|will|should)\\b");
/** They talk about buying now, or the chat has products on a card, or our line stood just before. */
const inTheTalk = ({ said, before, card }: BuyTalk) => card === true || GOOD.test(said) || ABOUT.test(said) || asked(said, REQUEST, NEEDS) || ASKS_ORDER.test(said) || IS_IT_BOUGHT.test(said) || CAN_YOU.test(said) || OUR_LINES.some((line) => before?.includes(line)) || (GO.test(said) && words(said) <= 4 && REQUEST.test(before ?? ""));
/** This turn shows no products, and they want to buy, chose from the card or ask after an order, or the answer can say that something is bought: worth one more try of the model. Its next answer stays, unless it says plainly that something is bought. */
export function doubtsBuy(text: string, talk: BuyTalk): boolean {
  const { said, before, acted = false } = talk;
  if (claimsBought(text, talk)) return true;
  if (acted || (TOLD.test(said) && !asksToBuy(said)) || ASKS_BACK.test(text) || DENIES.test(text)) return false;
  return asked(said, REQUEST) || (GO.test(said) && words(said) <= 4 && REQUEST.test(before ?? "")) || IS_IT_BOUGHT.test(said) || ASKS_ORDER.test(said) || (onCard(talk) && (picks(said) || ASKS_AFTER.test(said) || WHEN.test(text))) || ((asked(said, NEEDS) || onCard(talk)) && VAGUE.test(text)) || ((talk.card === true && ASKS_CARD.test(said)) || ASKS_DEAL.test(said)) || (inTheTalk(talk) && CAN_CLAIM.test(text)) || OUT_OF_NOWHERE.test(text);
}
/** "No problem, Friday it is", "Okay, used it". */
const VAGUE = /\b(?:done|sent|sorted|used it|got (?:it|you)|goes there|on it|no problem|handled|(?:it|that)(?:['’]s| is) in|cancell?ed|today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|in (?:an?|two|three|\d+) (?:days?|weeks?))\b|^\W*yes\W*$/i;

const COINS = "dollars?|cents?|yen|yuan|pesos?|rupees?|reais|z[lł]|zlot\\w+|lei|francs?|kron\\w+|euros?|usd|eur|gbp|cad|aud|chf|sek|nok|dkk|inr|bucks|quid|kr|pounds?\\s(?:a|per|each|for)\\s(?!week|day|month|\\d)\\w+";
const COUNT = "(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|eighteen)";
/** The model never saw a price, so one in its words is a guess. "Two pounds per week" is a weight. */
const MONEY = any("[$€£¥₹]\\s?\\d", "\\d\\s?[$€£¥₹]", "\\b(?:chf|usd|eur|gbp|cad|aud|rs|kr)\\.?\\s?\\d", `\\b\\d[\\d.,]*\\s?(?:${COINS})(?![\\wł])`, `\\b(?:an?|${COUNT}|hundred|few|couple(?:\\sof)?)\\s(?:dollars?|euros?|bucks?|quid|cents?)\\b`, "\\b\\d[\\d.,]*\\s(?:a|per)\\s(?:tub|bag|bottle|box|pack|jar)\\b");
/** "How much is my target?", "how much are 3 eggs?" and "how much is 80 kg in pounds?" ask for no price. */
const ASKS_PRICE = any("\\b(?:prices?|costs?(?![^.?!]*\\b(?:calories|kcal|energy|time|minutes|sleep|muscle)\\b)|cheap(?:er|est)?|expensive|pric(?:e)?y)\\b", "\\bhow\\smuch\\smoney\\b|\\bin\\s(?:dollars|euros)\\b", `\\bhow\\smuch\\s(?:is|are|for|would)\\b[^.?!]*\\b${GOODS}(?!\\sin\\s(?:calories|kcal|protein|carbs|fat|sugar|fibre|fiber|sodium|grams?|g|kg|kilos?|ounces|cups|scoops|spoons|ml)\\b)`);
/** "How much are eggs?": only an amount of money in the answer is a price. "How much is 80 kg in pounds?" has none. */
const HOW_MUCH = /\bhow much (?:is|are|for|do|does)\b/i;
/** With a card in the chat: "how much is it?". */
const ITS_PRICE = /\bhow much (?:is|are|for|does|do) (?:it|that|this|they|those|these|one|(?:the|a) (?:\w+ )?(?:first|second|third|last|cheapest|one))\b(?!.*\bin\b)/i;
/** After a question for a price: "15 pounds", "Expect 25." and "Around 20 to 30 a tub." */
const PRICE_ALONE = any(`(?:\\d|\\b${COUNT})\\s?pounds?\\b(?!\\s(?:(?:a|per|each|every)\\s(?:week|month|day)|of|heavier|lighter|up|down|more|less)\\b)`,
  "^\\W*(?:(?:it|that|they|a tub)(?:['’]s|\\sis|\\sare|\\scosts?)\\s)?(?:(?:about|around|roughly|expect|usually|maybe|probably|under|over|from|between|up\\sto)\\s)+\\d[\\d.,]*(?:\\s?(?:to|and|or|-|–)\\s?\\d[\\d.,]*)?(?:\\s(?:a|per|for)\\s[^.?!]*)?\\W*$");
/** "A tub is 20.", "Twenty.", "20-30 for a tub": a number without what it counts. "5 g a day" and "3 times" have that. */
const BARE = any(`(?<![\\d:.,/]|\\bof\\s)\\d+(?:[.,]\\d+)?(?=\\s*(?:$|[.;!?)](?!\\d)|[-–]\\s?\\d+(?=\\s*(?:$|[.;!?]|(?:for|a|per)\\b))|(?:for|per|each|or\\sso|at\\s(?:most|the))\\b(?!\\s(?:day|week|serving\\sof))))`, `^\\W*(?:(?:about|around|roughly|maybe|under|over)\\s)*${COUNT}\\W*$`);
/** "I found one for $30" offers a product at their own price. "I can look for one under $30" does not. */
const OFFERS = /^\W*(?:yes|yep|sure)\b|\b(?:found|sells?|costs?|there(?:['’]s| is| are)|it(?:['’]s| is)|(?:has|have) (?:it|one|them)|you(?:['’]ll| will| can)? get)\b/i;
/** "Show me a cheap dinner": what it costs to cook is a guess that helps, and no shop's price. */
const TO_COOK = /^(?![^]*\b(?:how much|prices?|costs?)\b)[^]*\b(?:meals?|breakfasts?|lunch(?:es)?|dinners?|snacks?|recipes?|dish(?:es)?|cook|eat)\b/i;
/** A price in the answer to somebody who wants to buy, or to know what it costs. A number that they named themselves is theirs. */
export function namesPrice(text: string, talk: BuyTalk): boolean {
  const near = onCard(talk) || (talk.card === true && ITS_PRICE.test(talk.said)), goods = GOOD.test(talk.said), asksPrice = ASKS_PRICE.test(talk.said) || MONEY.test(talk.said) || (near && ITS_PRICE.test(talk.said)); if ((TO_COOK.test(talk.said) && !goods && !asksToBuy(talk.said)) || (!asksToBuy(talk.said) && !goods && !asksPrice && !near && !HOW_MUCH.test(talk.said))) return false;
  const theirs = new Set(talk.said.match(/\d+(?:[.,]\d+)?/g) ?? []);
  // "25 pounds" is a weight when they ask about dumbbells.
  const answer = /bells?\b/i.test(talk.said) ? text.replace(/\b\d+\s?pounds?\b(?!\s(?:a|per|each)\b)/gi, " ") : text;
  return answer.split(/(?<=[.!?])\s+|\n+/).some((said) => (MONEY.test(said) || (asksPrice && (PRICE_ALONE.test(said) || ((goods || near || /\b(?:money|dollars|euros)\b/i.test(talk.said)) && BARE.test(said))))) && (OFFERS.test(said) || (said.match(/\d+(?:[.,]\d+)?/g) ?? ["a word"]).some((n) => !theirs.has(n))));
}
/** How to take it, and with what not. */
const ABOUT_TAKING = /\b(?:clash\w*|interact\w*|pills?|tablets?|\d+\s?(?:mg|mcg|iu)|mg|at most|midwife|stomach|gut|nause\w*|vomit\w*|cramps?|headaches?|daily|take\s(?:\w+\s){0,2}\d)\b/i;
const SHOP_TALK: CardTalk = {
  about: any(ABOUT.source, CHOICE.source, ITS_PRICE.source), asksIfDone: any(IS_IT_BOUGHT.source, ASKS_ORDER.source, ASKS_AFTER.source), isClaim: (said) => MONEY.test(said) || PRICE_ALONE.test(said) || claimsBought(said, { said: "buy it" }), care: any(POST_CARE.source, ABOUT_TAKING.source),
  repeats: /\b(?:on|in|see|check) the card\b|\bthe card (?:shows|has|lists)\b|\btap (?:one|it|any|on|the|a)\b|\b(?:the|a|any|which|each|every|these|those|some|online|\d+|two|three|four|five|several|many|most|few|other|cheapest) (?:\w+ )?(?:shops?|stores?|sellers?)\b|\b(?:cart|basket|checkout|purchase|prices?|deliver(?:y|s|ed)?|shipping|in stock)\b|\b(?:buy|order|pay for) (?:it|one|them|this|these|here|there|now)\b|\b(?:sells?|stocks|carries)\b|\b(?:amazon|iherb|walmart|costco|ebay)\b/i,
  only: new Set("best few find found look looking one ones option options product products several shop shops show shows some store stores them these those".split(" ")),
};
/** Beside a card: also what is false only as an answer to what they asked. */
export const besideProducts = (text: string, asked: string): string => besideCard(text, asked, PRODUCTS_READY, { ...SHOP_TALK, splits: true, isClaim: (said) => SHOP_TALK.isClaim(said) || claimsBought(said, { said: asked }) || namesPrice(said, { said: asked }) });
/** Without one: only what says that it is bought, or names a price, goes. "Chili with beans, 2 dollars a portion" keeps the chili. */
export const withoutBuying = (text: string, talk: BuyTalk, line: string): string => besideCard(text, talk.said, line, { ...SHOP_TALK, alone: true, keeps: !claimsBought(text, talk), isClaim: (said) => claimsBought(said, talk) || namesPrice(said, talk) });
