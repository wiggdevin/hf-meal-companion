/** What a reply says about a post. The coach cannot publish, so with no card behind it "I posted it" is never true. */
const APP = "(?:the\\s|your\\s)?(?:community|instagram|facebook|tiktok|whatsapp|threads|feed)\\b", MEAL = "photos?|pictures?|pics?|meals?|breakfast|lunch|dinner|snacks?|recipes?";
/** They asked for a post, or said yes when the coach offered one: then also "shared", "it's up" and "it's in Community" are about it. */
const ASKED = new RegExp(`\\bpost(?:s|ed|ing)?\\b(?![\\s-]?(?:work|train|exercise|ride|run|race|gym|meal))|\\b(?:publish|upload)(?:es|s|ed|ing)?\\b|\\b(?:community|instagram|facebook|tiktok)\\b|\\bshar(?:e|ing)\\b.*\\b(?:${MEAL})\\b`, "i");
const ABOUT = /\b(?:your (?:\w+ )?(?:post|photo|picture)|community|instagram|facebook|tiktok)\b/i;
const OUT = "(?:posted|published|shared|uploaded)\\b";
/** "I have just", as in "I have just posted it". */
export const NOW = "(?:\\s(?:been|now|already|just|all|also|successfully|(?:went|gone) ahead and))*", ME = `\\b(?:I|we)(?:['’]ve|\\shave)?${NOW}\\s`;
const IT = `\\b(?:it|that|this|everything|(?:your|the)\\s(?:[\\w'’-]+\\s){0,3}?(?:posts?|${MEAL}))(?:['’]s|\\s(?:is|are|was|were|has|have|got|went))${NOW}\\s`;
/** "The photo is uploaded when you log the meal" and "it's up to you" say nothing of the kind, nor does a weight that is "up 0.4 kg". */
const LATER = "(?![^,;]*\\b(?:when|once|if|after|until|only|automatically|with your|by)\\b)", MORE = "(?!\\s+(?:to|of|from|by|at|since|this|over|about|around|a|slightly|compared|\\d))";
const any = (...claims: string[]) => new RegExp(claims.join("|"), "i");
const I_DID = any(`${ME}${OUT}(?!\\s+(?:some|a few|my)\\b)`, `${ME}(?:added|sent|submitted|put|pushed)\\b[^,;]*\\b(?:to|in|on)\\s${APP}`, "\\b(?:I|we)\\sdid\\s(?:post|publish|share|upload)\\b", `${IT}(?:put|added|sent)\\s(?:to|in|on)\\s${APP}`);
const IS_OUT = any(`${IT}${OUT}${LATER}`, `${IT}(?:gone\\s)?(?:live|up|out)\\b${MORE}`, `${IT}(?:in|on)\\s${APP}`, `^\\W*(?:(?:now|just|already)\\s)?${OUT}\\s*(?:$|(?:to|in|on|it|that|your)\\b)`,
  `^\\W*(?:now\\slive|live\\s(?:now|in\\s${APP}))`, "\\bcan\\s(?:(?:now|already)\\ssee\\s(?:it|your)\\b|see\\s(?:it|your\\s\\w+)\\s(?:now|already)\\b)");
const ON_CARD = any(`${IT}(?:(?:ready|waiting)\\s)?on\\sthe\\scard\\b`);
export const NOT = /\b(?:not|never|nothing|cannot|no|once|until|before|when|after|if|who|they|others?)\b|n['’]t\b/i;
/** These need no question about a post. */
const DONE = /^(?:\W|\b(?:done|ok(?:ay)?|all set|yes|great|sure|and|its?|s|i|ve|have|has|been|is|just|already|now|went|ahead)\b)*(?:posted|published)(?:\W*$|\s+(?:it|that|this|them|your)\b)/i;
/** "I tapped Publish": then it can be live, and only "I posted it" is still false. */
const TOLD = /\bI(?:['’]ve|\s(?:have|just|already))*\s(?:tapped|pressed|hit|clicked|published|posted|shared|did)\b|^\W*(?:tapped|pressed|published|posted)\b|^\W*did it\W*$/i;
export const GO = /^\W*(?:yes|yep|yeah|sure|ok(?:ay)?|please|go|do (?:it|that)|perfect|great|looks good|sounds good)\b/i;
export const words = (text: string) => (text.match(/[\p{L}\d'’]+/gu) ?? []).length;

/** The words under a post card are always these: the card has the post, and only their tap publishes or shares it. */
export const postReady = ({ place }: { place?: "other" }) => `Your post is on the card: change what you like. Nothing is posted until you tap ${place ? "Share" : "Publish"}.`;
export const POST_CORRECTION = "SYSTEM: You cannot publish, nothing is posted, and no card has a post. If they asked for a post, call draft_post to put it on a card. If they asked something else, answer that, and say nothing about posting.";
export const NOT_POSTED = "I have not posted anything. I can write a post, and you publish it with a tap.";
/** With a post on a card further up. */
export const CARD_CORRECTION = "SYSTEM: You cannot publish, and you cannot see if their post is out. It is on a card in this chat: only their tap on it publishes it, and it says \"Published\" when it is in Community. Answer again without saying that it is posted. Call draft_post only if they want another post or a change.";
export const ON_THE_CARD = "Your post is on the card further up. Only your tap posts it, and it says \"Published\" when it is in Community.";

/** What the person said now, what the coach said before that, and if the chat has a post on a card already. */
export type PostTalk = { said: string; before?: string | null; card?: boolean };
/** Our own line about a post is not a question about one, or all that follows it would be. A bare "yes" after it is about the post. */
function isAbout({ said, before }: PostTalk, text: string): boolean {
  const ours = GO.test(said) && words(said) <= 4 ? [] : [postReady({}), postReady({ place: "other" }), NOT_POSTED, ON_THE_CARD];
  return ASKED.test(`${ours.reduce((rest, line) => rest.replace(line, ""), before ?? "")}\n${said}`) || ABOUT.test(text);
}
export function claimsPosted(text: string, talk: PostTalk): boolean {
  const told = TOLD.test(talk.said), about = isAbout(talk, text), claims = told ? [I_DID] : talk.card ? [I_DID, IS_OUT] : [I_DID, IS_OUT, ON_CARD];
  return text.split(/[.!?\n]+/).some((said) => (!told && DONE.test(said)) || (about && said.split(/[,;:–—]/).some((part) => claims.some((form) => {
    const claim = form.exec(part.trim()); return claim !== null && !NOT.test(part.trim().slice(0, claim.index));
  }))));
}

const POSTISH = new RegExp("\\b(?:post(?![\\s-]?(?:work|train|exercise|ride|run|race|gym|meal))|publi|foto|compart|upload|communit|comunid|instagram|facebook|tiktok|whatsapp|caption)", "i");
/** "Any card works" and "the photo shows rice" can be the answer. "Your photo is on the card" and "it's live" are about the post. */
const PERHAPS = /\b(?:photos?|pictures?|pics?|cards?|live|feed|threads|friends|followers|everyone)\b/i, THE_POST = /\b(?:I|it|they|your (?:\w+ )?(?:photos?|pictures?|pics?))\b|^\W*live\b/i;
/** Sentences with no other words than these say only that something went out: "Done!", "Off it goes to all your people". */
const EMPTY = new Set("a ago all already and are at away been can done enjoy everything for go goes gone great have here i i'm i've is it it's just minute now of off okay ok on our out people perfect ready see sent set so sure that that's the there they to went you you're your".split(" "));
const isEmpty = (said: string) => (said.toLowerCase().replace(/’/g, "'").match(/[\p{L}\d']+/gu) ?? []).every((word) => EMPTY.has(word));
/** `line` is what is true about the card. It comes first, because a long answer is cut at its end. The rest is what they asked besides:
 *  no sentence that says nothing, none that `drop` finds, and no bare "Yes" when all they asked is `about` the card. */
export function besideCard(text: string, asked: string, line: string, about: RegExp, drop: (said: string) => boolean): string {
  const alone = !asked.split(/[.!?,;()\n]+|\band\b/).some((part) => words(part) > 2 && !about.test(part));
  const kept = text.split(/(?<=[.!?])\s+|\n+/).map((said) => said.trim()).filter((said) => !isEmpty(said) && !(alone && /^\W*(?:yes|no)\W*$/i.test(said)) && !drop(said));
  return [line, ...kept.slice(0, 4)].join(" ");
}
export const besidePost = (text: string, asked: string, line: string): string => besideCard(text, asked, line, POSTISH,
  (said) => POSTISH.test(said) || (PERHAPS.test(said) && THE_POST.test(said)) || claimsPosted(said, { said: "post it" }));
