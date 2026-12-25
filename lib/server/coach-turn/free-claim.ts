/** What a reply says about when they are busy or free. Only a look in their calendar that worked in this chat, or their own words, can tell that. */
import type { CalendarState } from "@/lib/coach/calendar";
import type { HistoryMessage } from "@/lib/coach/history";

export const LOOK_FIRST = "SYSTEM: You said when they are busy or free, or what their calendar shows, but in this chat no calendar was read and they did not tell you. Call get_busy_times if you have that tool and did not call it in this turn. If not, say that you cannot see their calendar, and give your advice without it.";
const NOT_SEEN: Record<CalendarState, string> = {
  off: "I cannot see your calendar", none: "I cannot see your calendar until you connect it in Settings", lost: "I cannot see your calendar until you connect it again in Settings",
  connected: "I could not see your calendar just now", unread: "I could not see your calendar just now",
};
const any = (...forms: string[]) => new RegExp(forms.join("|"), "i");
const YOURS = "your\\s(?:google\\s)?calendar", IF = "(?<!\\b(?:if|when|once|whether|until|unless|while|where|that|sure|because)\\s)";
const SHOWS = any(
  `${IF}\\b${YOURS}(?:\\sfor\\s[\\w\\s]{1,20}?)?\\s(?:is|looks?|shows?|has|says|seems|stays)\\b(?!\\s(?:not\\s|never\\s|been\\s|no longer\\s|still\\s|now\\s)*(?:connected|linked|reachable|available|yours|private|where|a\\s(?:good|great)))`,
  `(?<!\\b(?:put|add|added|see|write|change|if you have|when you have)\\s)\\b(?:nothing|something|no\\s(?:events?|meetings?|appointments?|plans?)|an?\\s(?:\\w+\\s){0,2}(?:event|meeting|appointment|gap))\\b[^.?!,;]*\\s(?:in|on)\\s${YOURS}(?!\\suntil\\b)`,
  `\\b(?:according to|based on|I(?:['’]ve|\\shave|\\sjust)*\\s(?:looked\\s(?:at|in|into|through)|checked|went\\sthrough|see\\s(?:in|on|from)))\\s${YOURS}`);
const FREE = any(`${IF}\\byou(?:['’]re|\\sare|['’]ll\\sbe)\\s(?:\\w+\\s){0,2}(?:free|busy|available|booked)\\b(?!\\s(?:to|of|from)\\b)`);
const ASKS = any("\\bcalendar\\b", "\\bam\\sI\\b[^.?!]*\\b(?:free|busy|available)\\b", "\\bdo\\sI\\shave\\s(?:\\w+\\s)?(?:time|room|anything|something|plans?)\\b", "\\bwhen\\s(?:am|can|could|do|should)\\sI\\b", "\\bfree\\s(?:time|hour|slot|evening|morning|afternoon|day)\\b");
/** "I'm free after 6", "my morning is packed", but not "is my calendar free?". */
const TELLS = any("(?<!\\b(?:if|when|do|does|is|are|whether)\\s)\\b(?:I['’]?m|I\\sam|I['’]ll\\sbe|I\\shave|I['’]ve\\sgot|I\\swork|my\\s(?:google\\s)?(?:calendar|schedule|day|morning|afternoon|evening|night|week|weekend|\\w+day)(?:\\s\\w+)?\\s(?:is|looks|has))\\b[^.?!]*\\b(?:free|busy|empty|clear|open|full|packed|booked|nothing|off|meetings?|work|available|appointments?|calls?|class|until|from)\\b");
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((said) => said.trim()).filter(Boolean);
const tells = (said: string) => said.split(/(?<=[.!?,;])\s+|\n+/).some((part) => !part.endsWith("?") && TELLS.test(part));
const claims = (text: string, asked: boolean) => sentences(text).filter((said) => !said.endsWith("?") && (SHOWS.test(said) || (asked && FREE.test(said))));

/** Did somebody say it before: they themselves, or a reply that passed this check? */
export const knownFree = (messages: readonly HistoryMessage[]) => messages.some((m) => m.role === "user" ? tells(m.content) : claims(m.content, true).length > 0);
/** No calendar was read in this chat. Does the reply say what is in it, or when they are free? */
export const claimsFree = (text: string, said: string) => !tells(said) && claims(text, ASKS.test(said)).length > 0;
/** The advice stays, and the first thing that nobody knows becomes what is true. */
export function withoutFree(text: string, said: string, state: CalendarState): string {
  const asked = ASKS.test(said), wrong = claims(text, asked); let told = false;
  return sentences(text).flatMap((part) => {
    if (!wrong.includes(part)) return [part];
    const rest = part.split(/(?<=[,;:–—])\s|\s(?=(?:and|but|so)\s)/).filter((bit) => !SHOWS.test(bit) && !(asked && FREE.test(bit))).join(" ").replace(/^(?:(?:and|but|so|then|which means|that means)\s)+/i, "");
    const left = rest !== part && /\w\s+\w/.test(rest) ? rest.replace(/[\s,;:–—]+$/, "") : "", first = !told; told = true;
    if (!first) return left ? [`${left.charAt(0).toUpperCase()}${left.slice(1)}`] : [];
    return [`${NOT_SEEN[state]}${left ? `, so check it first: ${left.charAt(0).toLowerCase()}${left.slice(1)}` : "."}`];
  }).join(" ");
}
