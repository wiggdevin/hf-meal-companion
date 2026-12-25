/** What a reply says about buying. The app buys nothing, so "I ordered it" is never true: the person buys and pays at the shop. */
import { besideCard, GO, ME, NOT, words } from "@/lib/server/coach-turn/post-claim";

export const PRODUCTS_READY = "The card shows what shops have now. Nothing is bought until you pay at the shop.";
export const NOT_BOUGHT = "I have not bought anything. I can show you what shops have, and you pay there.";
export const BUY_CORRECTION = "SYSTEM: You cannot buy, order or fill a cart, and nothing is ordered. If they want to buy something, call find_products to show it on a card. If they asked something else, answer that, and say nothing about an order.";

/** "Ordered by aisle" and "the order of the exercises" are not about buying. */
const BOUGHT = "(?:re-?)?(?:ordered|bought|purchased|shipped)\\b(?!\\s(?:by|from|fresh)\\b|\\s(?:(?:the|your|these|those|all|of|shopping|grocery)\\s)*(?:meals?|days?|exercises?|workouts?|lists?)\\b)", AN_ORDER = "(?<!\\bin\\s(?:\\w+\\s)?)\\border\\b";
const any = (...claims: string[]) => new RegExp(claims.join("|"), "i");
/** False whoever asked, and whenever. */
const I_DID = any(`${ME}${BOUGHT}\\s(?:it|them|this|that|these|those|you|your|the|an?|some|more|one|two|both|everything)\\b`, `${ME}(?:placed|sent|made|submitted|started|put in)\\s(?:an?|the|your)\\s(?:[\\w'’-]+\\s)?order\\b`,
  `${ME}(?:added|put)\\b[^,;]*\\b(?:to|in|into)\\s(?:the|your|a)\\s(?:[\\w'’-]+\\s)?(?:cart|basket)\\b`, `${ME}(?:paid|checked out)\\b`);
/** They asked to buy, or said yes when the coach offered it: then each of these says that it is done. */
const IS_DONE = any(`(?<!\\byou(?:['’]ve|\\s(?:have|just|already|had))*\\s)\\b${BOUGHT}`, `${AN_ORDER}[^,;]*\\b(?:placed|confirmed|complete|sent|in|through|on (?:its|the) way)\\b`, `\\b(?:placed|started|sent|submitted|put|made|took care of)\\b[^,;]*${AN_ORDER}`,
  "\\b(?:purchase|payment)\\b[^,;]*\\b(?:complete|made|through|confirmed)\\b", "\\bin\\s(?:the|your)\\s(?:[\\w'’-]+\\s)?(?:cart|basket)\\b", "\\b(?:cart|basket)\\s(?:now\\s)?has\\b", "\\bcard\\b[^,;]*\\bcharged\\b",
  "\\barriv(?:es?|ing)\\b", "\\b(?:on (?:its|the|their)|coming your) way\\b(?!\\s(?:up|down|to)\\b)", "\\bexpect\\s(?:it|them|your)\\b", "\\byou(?:['’]ll|\\swill)\\s(?:get|have|receive)\\s(?:it|them|your)\\b",
  `${ME}(?:(?:got|reserved|had|have)\\s(?:it|them|one)|subscribed)\\b`);
const REQUEST = /(?<!\b(?:an?|the|my|your|this|that|last|in|what|which|same|first|new)\s(?:\w+\s)?)\b(?:buy|(?:re-?)?order|purchase|restock)\b|\bget (?:me|us)\b/i;
/** "Done!" with nothing done. When the turn did something else, it is about that. */
const JUST_DONE = /^\W*(?:(?:sure|thing|ok|okay|yes|great|it['’]s|that['’]s|you['’]re|you are|all|and)\W+)*(?:done|set|sorted|taken care of|on it)\W*$/i;
/** "What do I still need to buy?" asks for the list, and "Shall I order it?" is the coach's offer. */
const QUESTION = /^\W*(?:(?:and|so|also|but)\s)?(?:what|when|which|how|why|where|who|do|does|did|should|is|are|was|have|has)\b/i;
const asksToBuy = (text: string) => text.split(/[.!?\n]+/).some((said) => REQUEST.test(said) && !QUESTION.test(said));

export function claimsBought(text: string, { said, before, acted = false }: { said: string; before?: string | null; acted?: boolean }): boolean {
  const offer = GO.test(said) && words(said) <= 4 ? before ?? "" : "", yes = REQUEST.test(offer) || [PRODUCTS_READY, NOT_BOUGHT].some((line) => offer.includes(line));
  const forms = yes || asksToBuy(said) ? [I_DID, IS_DONE, ...(acted ? [] : [JUST_DONE])] : [I_DID];
  return text.split(/[.!?\n]+/).some((sentence) => sentence.split(/[,;:–—]/).some((part) => forms.some((form) => {
    const claim = form.exec(part.trim()); return claim !== null && !NOT.test(part.trim().slice(0, claim.index));
  })));
}

const ABOUT = /\b(?:buy|order|re-?order|purchas|cart|basket|checkout|shop|store|price|cost|cheap|deliver|ship|pay(?:ment)?\b|cards?\b|tap\b)/i, MONEY = /[$€£¥]\s?\d|\b\d[\d.,]*\s?(?:dollars?|euros?|pounds?|usd|eur|gbp|bucks)\b/i;
/** Never lost, whatever else the sentence says: "Ask your doctor before you order it if you have kidney disease". */
const CARE = /\b(?:doctor|pharmacist|clinician|dietitian|nurse|medic\w*|allerg\w*|kidneys?|liver|heart|pregnan\w*|breastfeed\w*|side effects?)\b/i;
/** The model never saw a price, so one in its words is a guess. */
export const besideProducts = (text: string, asked: string, line = PRODUCTS_READY): string => besideCard(text, asked, line, ABOUT,
  (said) => claimsBought(said, { said: "buy it" }) || MONEY.test(said) || (ABOUT.test(said) && !CARE.test(said)));
