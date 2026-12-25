/** What a reply says about a post. The coach cannot publish, so with no card behind it "I posted it" is never true. */
const APP = "(?:the\\s|your\\s)?(?:community|instagram|facebook|tiktok|whatsapp|threads|feed)\\b", MEAL = "photos?|pictures?|pics?|meals?|breakfast|lunch|dinner|snacks?|recipes?";
/** They asked for a post, or the coach offered one before: then also "shared", "it's up" and "it's in Community" are about it. */
const ASKED = new RegExp(`\\bpost(?:s|ed|ing)?\\b(?![\\s-]?(?:work|train|exercise|ride|run|race|gym|meal))|\\b(?:publish|upload)(?:es|s|ed|ing)?\\b|\\b(?:community|instagram|facebook|tiktok)\\b|\\bshar(?:e|ing)\\b.*\\b(?:${MEAL})\\b`, "i");
const ABOUT = /\b(?:your (?:\w+ )?(?:post|photo|picture)|community|instagram|facebook|tiktok)\b/i;
const OUT = "(?:posted|published|shared|uploaded)\\b", NOW = "(?:\\s(?:been|now|already|just|all|also|successfully|went ahead and))*", ME = `\\b(?:I|we)(?:['’]ve|\\shave)?${NOW}\\s`;
const IT = `\\b(?:it|that|this|(?:your|the)\\s(?:[\\w'’-]+\\s){0,3}?(?:posts?|${MEAL}))(?:['’]s|\\s(?:is|are|was|were|has|have|got|went|goes))${NOW}\\s`;
/** "The photo is uploaded when you log the meal" and "it's up to you" say nothing of the kind, nor does a weight that is "up 0.4 kg". */
const LATER = "(?![^,;]*\\b(?:when|once|if|after|until|only|automatically)\\b)", MORE = "(?!\\s+(?:to|of|from|by|at|since|this|over|about|around|a|slightly|compared|\\d))";
const CLAIM = new RegExp([`${ME}${OUT}(?!\\s+(?:some|a few|my)\\b)`, `${ME}(?:added|sent|submitted|put|pushed)\\b[^,;]*\\b(?:to|in|on)\\s${APP}`, `${IT}${OUT}${LATER}`, `${IT}(?:live|up|out)\\b${MORE}`,
  `${IT}(?:(?:ready|waiting|live|up)\\s)?(?:in|on)\\s(?:the\\scard\\b|${APP})`, `^\\W*(?:(?:now|just|already)\\s)?${OUT}\\s*(?:$|(?:to|in|on|it|that|your)\\b)`].join("|"), "i");
const NOT = /\b(?:not|never|nothing|cannot|no|once|until|before|when|after|if|who|they|others?)\b|n['’]t\b/i;
/** These need no question about a post. */
const DONE = /^(?:\W|\b(?:done|ok(?:ay)?|all set|yes|great|sure|and|its?|s|i|ve|have|has|been|is|just|already|now|went|ahead)\b)*(?:posted|published)(?:\W*$|\s+(?:it|that|this|them|your)\b)/i;
export const claimsPosted = (text: string, asked: string): boolean => text.split(/[.!?\n]+/).some((said) => {
  if (DONE.test(said)) return true;
  if (!ASKED.test(asked) && !ABOUT.test(text)) return false;
  return said.split(/[,;]/).some((part) => { const claim = CLAIM.exec(part.trim()); return claim !== null && !NOT.test(part.trim().slice(0, claim.index)); });
});

/** The words under a post card are always these: the card has the post, and only their tap publishes or shares it. */
export const postReady = ({ place }: { place?: "other" }) => `Your post is on the card. Change what you like. Nothing is posted until you tap ${place ? "Share" : "Publish"}.`;
export const POST_CORRECTION = "SYSTEM: You cannot publish, nothing is posted, and no card has a post. If they asked for a post, call draft_post to put it on a card. If they asked something else, answer that, and say nothing about posting.";
export const NOT_POSTED = "I have not posted anything. I can write a post, and you publish it with a tap.";

const OTHER_ASK = /[.!?\n]+|\b(?:also|plus|btw|by the way)\b|\band\s+(?=(?:how|what|which|is|are|am|can|could|should|when|why|do|does|did|will)\b)/i;
const POSTISH = new RegExp(`\\b(?:post(?![\\s-]?(?:work|train|exercise|ride|run|race|gym|meal))|publi|photo|foto|pictur|shar(?:e|ing)|compart|upload|communit|comunid|instagram|facebook|tiktok|whatsapp|threads\\b|feed\\b|caption|cards?\\b|live\\b|friends\\b|followers\\b|everyone\\b)`, "i");
const words = (text: string) => (text.match(/[\p{L}\d'’]+/gu) ?? []).length;
/** `line` is what is true about the post. "Post friday's lunch, and how much protein is left?" asks more, and the answer to that stays before it. */
export function besidePost(text: string, asked: string, line: string): string {
  const more = asked.split(OTHER_ASK).some((part) => words(part) > 2 && !POSTISH.test(part));
  const kept = more ? text.split(/(?<=[.!?])\s+|\n+/).filter((said) => words(said) > 3 && !POSTISH.test(said) && !claimsPosted(said, "post")) : [];
  return [...kept.map((said) => said.trim()), line].join(" ");
}
