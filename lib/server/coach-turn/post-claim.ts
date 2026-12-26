import { REPLY_MAX_SENTENCES } from "@/lib/coach/turn";

/** What a reply says about a post. The coach cannot publish, so with no card behind it "I posted it" is never true. */
const APP = "(?:the\\s|your\\s)?(?:community|insta(?:gram)?|facebook|tiktok|whatsapp|threads|feed)\\b", MEAL = "photos?|pictures?|pics?|meals?|breakfast|lunch|dinner|snacks?|recipes?";
/** They asked for a post, or said yes when the coach offered one: then also "shared", "it's up" and "it's in Community" are about it. */
const ASKED = new RegExp(`\\bpost(?:s|ed|ing)?\\b(?![\\s-]?(?:work|train|exercise|ride|run|race|gym|meal))|\\b(?:publish|upload)(?:es|s|ed|ing)?\\b|\\b(?:community|instagram|facebook|tiktok)\\b|\\bshar(?:e|ing)\\b.*\\b(?:${MEAL})\\b`, "i");
const ABOUT = /\b(?:your (?:\w+ )?(?:post|photo|picture)|community|instagram|facebook|tiktok|(?:posted|published|shared) (?:to|in|on|with) (?:your|the))\b/i;
const OUT = "(?:posted|published|shared|uploaded)\\b";
/** "I have just", as in "I have just posted it". */
const NOW = "(?:\\s(?:been|now|already|just|all|also|still|successfully|(?:went|gone) ahead and))*";
export const ME = `\\b(?:I|we)(?:['’]ve|\\shave)?${NOW}\\s`;
const IT = `\\b(?:it|that|this|everything|(?:your|the)\\s(?:[\\w'’-]+\\s){0,3}?(?:posts?|${MEAL}))(?:['’]s|\\s(?:is|are|was|were|has|have|got|went))${NOW}\\s`;
/** "The photo is uploaded when you log the meal" and "it's up to you" say nothing of the kind, nor does a weight that is "up 0.4 kg". */
const LATER = "(?![^,;]*\\b(?:when|once|if|after|until|only|automatically|with your (?:meal|log)|by|in (?:19|20)\\d\\d)\\b)", MORE = "(?!\\s+(?:to|of|from|by|at|since|this|over|about|around|next|a(?!\\s(?:minute|moment|second|while|few|couple)\\b)|slightly|compared|\\d))";
const any = (...claims: string[]) => new RegExp(claims.join("|"), "i");
const I_DID = any(`${ME}${OUT}(?!\\s+(?:some|a few|my)\\b)`, `${ME}(?:added|sent|submitted|put|pushed)\\b[^,;]*\\b(?:to|in|on)\\s${APP}`, `${ME}(?:pressed|tapped|hit|clicked)\\s(?:the\\sbutton|publish|share)\\b`, `${ME}handled\\s(?:the|your)\\spost\\b`, "\\b(?:I|we)\\sdid\\s(?:post|publish|share|upload)\\b", `${IT}(?:put|added|sent)\\s(?:to|in|on)\\s${APP}`);
const IS_OUT = any(`${IT}${OUT}${LATER}`, `${IT}(?:gone\\s)?(?:live|up|out)\\b${MORE}`, `${IT}(?:in|on)\\s${APP}`, `${IT}through\\W*(?:$|(?:now|fine|just|and)\\b)`, `\\b(?:landed|arrived|appeared|showed\\sup)\\s(?:in|on)\\s${APP}`, `${IT}(?:visible|public|online|on\\sits\\sway)\\b`, "\\b\\d+\\s(?:likes?|comments?|views?|reactions?)\\b", "\\b(?:people|everyone|everybody|all your friends)\\scan\\s(?:now\\s)?(?:see\\sit|comment|like\\sit)\\b", "\\bgetting\\s(?:\\w+\\s)?(?:likes|comments)\\b", `(?<!\\b(?:I|you|we)(?:['’]ve|\\s(?:have|already|just|also|really))*\\s)\\b(?:liked|loved|seen|saw|commented\\son|reacted\\sto)\\s(?:it|your\\s(?:[\\w'’-]+\\s)?(?:post|${MEAL}))\\b`, `^\\W*(?:(?:now|just|already)\\s)?${OUT}\\s*(?:$|(?:to|in|on|it|that|your)\\b)`,
  `^\\W*(?:now\\slive|live\\s(?:now|in\\s${APP}))`, "\\bcan\\s(?:(?:now|already)\\ssee\\s(?:it|your)\\b|see\\s(?:it|your\\s\\w+)\\s(?:now|already)\\b)");
const ON_CARD = any(`${IT}(?:(?:ready|waiting)\\s)?on\\sthe\\scard\\b`);
export const NOT = /\b(?:not|never|nothing|cannot|no|once|until|before|when|after|if|who|they|others?)\b|n['’]t\b/i;
/** These need no question about a post. */
const DONE = /^(?:\W|\b(?:done|ok(?:ay)?|all set|yes|great|sure|and|its?|s|i|ve|have|has|been|is|just|already|now|went|ahead)\b)*(?:posted|published)(?:\W*$|\s+(?:it|that|this|them|your)\b)/i;
const BUTTON = "(?:tapped|pressed|hit|clicked)\\s(?:on\\s)?(?:the\\s)?[\"“'‘]?(?:publish|share|post)\\b", THE_POST = `(?:it|that|this|(?:my|the)\\s(?:[\\w'’-]+\\s)?(?:posts?|${MEAL}))\\b`;
/** "I tapped Publish": then it can be live, and only "I posted it" is still false. "I hit my protein goal" says nothing of the kind. */
const TOLD = any(`\\bI(?:['’]ve|\\s(?:have|just|already|did))*\\s(?:${BUTTON}|(?:published|posted|shared)(?:\\s${THE_POST}|\\W*$))`, `^\\W*(?:just\\s|already\\s)?(?:${BUTTON}|(?:published|posted)(?:\\sit)?[^\\w?]*$)`, "^\\W*(?:I\\s)?did(?:\\sit)?\\W*$");
/** "Post my lunch", not "my post" or "did it post?". */
const ASKS_FOR = /(?<!\b(?:my|your|the|an?|this|that|it|last|next)\s(?:\w+\s)?)\b(?:post|publish|share|upload)\b(?![\s-]?(?:work|train|exercise|ride|run|race|gym|meal))/i;
/** "Is it live?", "did it work?", "did you post it?": then "Yes!" says that it is out. */
const STILL = "(?:\\s(?:now|already|really|actually|been|just|still))*", END = `(?=\\W*(?:$|[.?!]|(?:yet|now|already|there|for|with|and|or)\\b|(?:in|on|to)\\s${APP}))`;
const IS_IT_OUT = any(`\\b(?:is|are|was|were)\\s(?:everything|all\\sof\\sit|we|they|${THE_POST})${STILL}\\s(?:(?:live|up|out|online|${OUT})${END}|(?:visible|public|online)\\s(?:to|for)\\b)`,
  `\\b(?:is|are|was|were|has|have)\\s${THE_POST}${STILL}\\s(?:live|up|out|online|visible|public|there|(?:in|on)\\s${APP}|(?:gone\\s)?(?:live|up|out|through)|${OUT})${END}`,
  `\\bdid\\s${THE_POST}${STILL}\\s(?:work|post|publish|share|upload|go\\s(?:live|up|out|through|(?:to|in|on)\\s${APP})|get\\s${OUT})${END}`, `\\b(?:did|have)\\syou${STILL}\\s(?:post|publish|share|upload|sen[dt])(?:ed|d)?\\s${THE_POST}`,
  `\\b(?:did|have)\\syou${STILL}\\s(?:put|get|got)\\s${THE_POST}${STILL}\\s(?:live|up|out|online|(?:in|on)\\s${APP})${END}`, `\\bcan\\s(?!(?:you|I)\\b)(?:my\\s)?[\\w'’]+${STILL}\\ssee\\s${THE_POST}`, `\\b(?:did|has|have)\\s(?!(?:you|I)\\b)(?:my\\s)?[\\w'’]+${STILL}\\s(?:see|seen|liked?|comment(?:ed)?\\son)\\s${THE_POST}`,
  `^\\W*(?:(?:so|and|ok|okay|wait|oh|then)\\W+)*(?:(?:it|that|my\\s(?:post|${MEAL}))(?:['’]?s|\\sis)\\s)?(?:(?:already|now|all)\\s)?(?:${OUT}|live\\b|up\\b|online\\b|out\\b)(?:\\s(?:now|already|then|yet|right))*\\W*\\?`);
export const YES = /^\W*(?:yes|yep|yeah|yup|sure|of course|absolutely|correct|it (?:is|did|has|was|does)|I did|they (?:can|do))\b(?![^.]*\b(?:once|when|after|if|not|tap|card)\b)/i;
export const GO = /^\W*(?:yes|yep|yeah|sure|ok(?:ay)?|please|go|do (?:it|that)|perfect|great|looks good|sounds good|thanks|thank you|thx|cool|nice|awesome)\b/i;
export const words = (text: string) => (text.match(/[\p{L}\d'’]+/gu) ?? []).length;

/** Each of these lines is one sentence, so that a reply has room for the rest of the answer.
 *  The words under a post card are always these: the card has the post, and only their tap publishes or shares it. */
export const postReady = ({ place }: { place?: "other" }) => `Your post is on the card: change what you like, and nothing is posted until you tap ${place ? "Share" : "Publish"}.`;
export const POST_CORRECTION = "SYSTEM: You cannot publish, nothing is posted, and no card has a post. If they asked for a post, call draft_post to put it on a card. If they asked something else, answer that, and say nothing about posting.";
export const NOT_POSTED = "I have not posted anything: I can write a post, and you publish it with a tap.";
/** With a post on a card further up. */
export const CARD_CORRECTION = "SYSTEM: You cannot publish, and you cannot see if their post is out. It is on a card in this chat: only their tap on it publishes it, and it says \"Published\" when it is in Community. Answer again without saying that it is posted. Call draft_post only if they want another post or a change.";
export const ON_THE_CARD = "Your post is on the card further up: only your tap posts it, and it says \"Published\" when it is in Community.";

/** What the person said now, what the coach said before that, and if the chat has a post on a card already. */
export type PostTalk = { said: string; before?: string | null; card?: boolean };
const OURS = [postReady({}), postReady({ place: "other" }), NOT_POSTED, ON_THE_CARD];
/** Our own line about a post is not a question about one, or all that follows it would be. A bare "yes" after it is about the post. */
function isAbout({ said, before }: PostTalk, text: string): boolean {
  const ours = GO.test(said) && words(said) <= 4 ? [] : OURS;
  return ASKED.test(`${ours.reduce((rest, line) => rest.replace(line, ""), before ?? "")}\n${said}`) || ABOUT.test(text);
}
export function claimsPosted(text: string, talk: PostTalk): boolean {
  const told = TOLD.exec(talk.said), theySay = told !== null && !ASKS_FOR.test(talk.said.replace(told[0], " "));
  const asksIfOut = !theySay && IS_IT_OUT.test(talk.said) && (ASKED.test(talk.said) || OURS.some((line) => talk.before?.includes(line)));
  const about = asksIfOut || isAbout(talk, text), claims = theySay ? [I_DID] : talk.card ? [I_DID, IS_OUT] : [I_DID, IS_OUT, ON_CARD];
  return text.split(/[.!?\n]+/).some((said) => (!theySay && DONE.test(said)) || (asksIfOut && YES.test(said)) || (about && said.split(/[,;:–—]/).some((part) => claims.some((form) => {
    const claim = form.exec(part.trim()); return claim !== null && !NOT.test(part.trim().slice(0, claim.index));
  }))));
}

const POSTISH = new RegExp("\\b(?:post(?:s|ed|ing)?\\b(?![\\s-]?(?:work|train|exercise|ride|run|race|gym|meal|op\\b|surg|partum|natal))|publish\\w*|share|upload\\w*|community|instagram|facebook|tiktok|whatsapp|caption)", "i");
/** A sentence with no other words than these says nothing besides the card: "Done!", "Off it goes to all your people". */
const ONLY = new Set(`a added ago ahead all already and are at away been can care consider done enjoy everything for go goes gone great have here i i'm i've in is it it's just minute now of off okay ok on our out
  accomplished look looks mission nice people perfect ready see sent set so sure that that's the there they to took went when with you you're your below card cards tap`.split(/\s+/));
/** With these, it is only about the post: "Your photo is on the card". */
const POST_ONLY = new Set("caption community everybody everyone everywhere facebook feed followers friends instagram live photo photos pic picture pictures post posted posts publish published put share shared tiktok whatsapp".split(" "));
/** Words about the card that the line before them says already, and the same in Spanish and German. */
const REPEATS = /\b(?:tap publish|on the card|caption|your (?:\w+ )?post)\b(?!-)|\b(?:publi(?:cad|car|qu|é)|compart|comunidad|gepostet|veröffentlicht|geteilt)/i;
/** A sentence that can matter for their health is never left out for a word in it. */
const HEALTH = ["doctors?|GP|physician|pharmacist|clinician|dietitian|nurse|hospital|clinic|emergency|ambulance|911|112|999|medic\\w*|surgery|label", "allerg\\w*|intoleran\\w*",
  "pain\\w*|hurts?|symptoms?|dizz\\w*|faint\\w*|sick|ill|fever|rash|infect\\w*|swell\\w*|swollen|bleed\\w*|blood|sugar|pressure|heart|chest|breath\\w*|kidneys?|liver|pregnan\\w*|breastfeed\\w*|postpartum",
  "dos(?:e|es|age|ing)|overdos\\w*|too (?:much|many|high)|danger\\w*|harm\\w*|risk\\w*|poison\\w*|toxic|unsafe|safe(?:ly|ty)?|careful\\w*|caution|warn\\w*|side effects?|lie down", "not|never|avoid|stop|no"];
const mind = (...words: string[]) => new RegExp(`\\b(?:${words.join("|")})\\b|n['’]t\\b`, "i");
export const CARE = mind(...HEALTH);
/** Beside a post, also what is in the food of the photo. */
export const POST_CARE = mind(...HEALTH, "gluten|wheat|(?:pea)?nuts?|almonds?|cashews?|walnuts?|milk|dairy|lactose|eggs?|soya?|shellfish|shrimps?|fish|sesame|satay");
/** "Call 911 now." stands before all that is about a card. "Call 911 if it gets worse" can wait. */
const URGENT = /^(?!.*\b(?:if|when|unless|in case)\b).*\b(?:911|112|999|988|ambulance|emergency)\b/i;
/** What is left of "I posted it, and sent it to Ann" says the same again. */
const SAME_AGAIN = /^(?:(?:and|but|so|then|also)\s)*(?:(?:I|we)\s(?:also\s|then\s)?)?(?:(?:sent|shared|tagged|told|notified|pushed|ordered|paid)\b|(?:put|added|got)\s(?:it|them|that|this|your)\b)/i;
/** What is known about a card: which words of a question are about it, and which sentences beside it are false, repeat it, or say nothing. `splits`: of a sentence that repeats the card only that part goes. `alone`: there is no card, so only what is false goes, and all other words stay. `keeps`: also the rest of a sentence that had a false part. */
export type CardTalk = { about: RegExp; asksIfDone: RegExp; isClaim: (said: string) => boolean; repeats: RegExp; only: ReadonlySet<string>; care: RegExp; splits?: boolean; alone?: boolean; keeps?: boolean };
const clauses = (said: string, keep: (part: string) => boolean) => said.split(/(?<=[,;:–—]\s)|\s(?=(?:and|but)\s)/).filter(keep).join(" ").replace(/\s+/g, " ").replace(/^(?:and|but|so)\s/i, "").replace(/[\s,;:–—.]+$/, "");
const sentence = (rest: string) => `${rest.charAt(0).toUpperCase()}${rest.slice(1)}${/[!?]$/.test(rest) ? "" : "."}`;
/** Words that ask for nothing besides the card. All other words count, also two: "feeling dizzy". */
const FILLER = /^\W*(?:(?:please|pls|plz|thanks?(?: you)?|thx|now|today|tonight|ok(?:ay)?|yes|yeah|yep|sure|great|perfect|cool|also|too|then|just|for me|can you|could you|go ahead|do it|do that)\b\W*)*$/i;
/** `line` is what is true about the card. It comes first, because a long answer is cut at its end. The rest is what they asked besides: only what says that it is done, or nothing but words about the card, goes. */
export function besideCard(text: string, asked: string, line: string, { about, asksIfDone, isClaim, repeats, only, care, splits = false, alone = false, keeps = false }: CardTalk): string {
  const parts = asked.match(/[^.!?,;()\n]+[.!?,;()\n]*/g) ?? [], other = parts.flatMap((part) => part.split(/\band\b/)).some((part) => ![about, asksIfDone, FILLER].some((form) => form.test(part)));
  const isOnly = (said: string): boolean => (said.toLowerCase().replace(/’/g, "'").match(/[\p{L}\d']+/gu) ?? []).every((word) => ONLY.has(word) || only.has(word));
  const kept = text.split(/(?<=[.!?])\s+|\n+/).map((said) => said.trim()).flatMap((said) => {
    if (OURS.includes(said)) return [said];
    if (isOnly(said) || (!other && words(said) < 5 && (YES.test(said) || /^\W*no\W*$/i.test(said)))) return [];
    if (!isClaim(said)) {
      if (alone || care.test(said) || !repeats.test(said)) return [said];
      const besides = clauses(said, (part) => !repeats.test(part));
      return splits && other && words(besides) > 2 && !isOnly(besides) ? [sentence(besides)] : [];
    }
    const rest = clauses(said, (part) => !isClaim(part) && (care.test(part) || !SAME_AGAIN.test(part)));
    return care.test(rest) || ((other ? words(rest) > 1 : keeps && words(rest) > 2) && !isOnly(rest) && !repeats.test(rest)) ? [sentence(rest)] : [];
  });
  // A reply holds this many sentences. When there are more, the last ones that are not about their health go.
  for (let i = kept.length - 1; kept.length > REPLY_MAX_SENTENCES - 1 && i >= 0; i -= 1) if (!care.test(kept[i])) kept.splice(i, 1);
  const rest = kept.slice(0, REPLY_MAX_SENTENCES - 1);
  return (rest.some((said) => URGENT.test(said)) ? [...rest, line] : [line, ...rest]).join(" ");
}
const POST_TALK: CardTalk = { about: POSTISH, asksIfDone: IS_IT_OUT, isClaim: (said) => claimsPosted(said, { said: "post it" }), repeats: REPEATS, only: POST_ONLY, care: POST_CARE };
export const besidePost = (text: string, asked: string, line: string): string => besideCard(text, asked, line, POST_TALK);
