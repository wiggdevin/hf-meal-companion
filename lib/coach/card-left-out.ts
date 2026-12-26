const WHY = {
  unchecked: "because I could not check every food on it against your food rules",
  untrue: "because it said that I did something I have not done",
  action: "because I do not show one beside a change",
};
const CARD = "(?:boxes|buttons|card|checklist|choices|ideas|options|picks|questions)";
const SOME = "(?:a few|four|several|some|three|two)";
/** The reply sends the person to the card: "Tap the ones you like", "Here are three breakfasts.", "Your options are ready." */
const POINTS_AT_IT = new RegExp([
  `\\b(?:tap|tick|click|swipe|select|pick|choose|check off) (?!(?:it|that|them|these|those) (?:off|up)\\b)(?:from |on |the )*(?:all|an? (?:card|choice|option)|any|as many|each|every|everything|it|list below|ones?|that|them|these|those|which|whichever|what (?:fits|looks|sounds|you)|${SOME}|your (?:\\w+ )?(?:answers?|breakfast|choices?|days?|dinner|favou?rites?|lunch|meals?|options?|snacks?))\\b`,
  `\\bwhich (?:one )?of (?:them|these|those)\\b`, `\\b(?:that|the|this) (?:card|checklist)\\b(?! at\\b)`,
  `\\b(?:the|these|this|those|your) (?:\\w+ )?${CARD} (?:is |are )?(?:above|below|here|ready|shown)\\b`,
  `\\b(?:from|in|on|see|use|using|with) (?:the|these|this|those) (?:\\w+ )?${CARD}\\b`, `\\banswer (?:both|the|these|those) (?:\\w+ )?questions?\\b`,
  `\\b(?:built|drew|found|have|made|picked out|put together) (?:you )?(?:an? (?:card|checklist)|${SOME} (?:\\w+ )?${CARD})\\b`,
  `(?<=^|[.!?:,\\n*] *|\\b(?:and|so) )here(?:'s| is| are| you go| it is| they are)\\b(?! (?:how|to|what|why)\\b)[^:\\n]*(?:[.!\\u2026]|:?\\s*$|:\\s*\\n|[^\\p{L}\\p{N}\\p{P}\\s])`,
  `\\b(?:from|listed|look|ones?|see|shown|them|these|those) (?:above|below)\\b`, `\\bis below(?=[.!:?]|\\s*$)`, `[\\u{1F447}\\u2B07]`,
].join("|"), "iu");

/**
 * The reply of a turn whose generated card is not shown. A reply that points at the card is not true without it, so a note takes its place; it ends
 * in a question, which makes the next message an answer. Any other reply stays whole, after the note, so that a question at its end is still the
 * last thing that was asked. `notices` are the app's own sentences at the end of the reply, which always stay; null when every word is the app's own.
 */
export function withoutLeftOutCard(text: string, notices: string | null, why: keyof typeof WHY): string {
  const note = `I left out the card that I made for this, ${WHY[why]}.`, points = notices !== null && POINTS_AT_IT.test(text.replace(/\u2019/g, "'"));
  if (why === "action") return points ? `${note}\n\n${text}` : text;
  return points || !text.trim() ? [note, notices, "Can you tell me in your own words what you need?"].filter(Boolean).join(" ") : `${note}\n\n${text}`;
}
