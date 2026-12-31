/** "Set today through Friday as rest days": an answer that says days were set needs the action beside it. Telling how to set one, or what would follow, does not. */
const COUNT = "(?:\\d+|two|three|four|five|six|seven|ten|few)", MONTH = "(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\\.?";
const NTH = "the \\d{1,2}(?:st|nd|rd|th)", WEEKDAY = "(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?";
const DAY = `(?:today|tomorrow|yesterday|both(?: days)?|(?:that|this|the) (?:day|date|week|weekend)|(?:all |the )?(?:(?:next|last|first) )?${COUNT} days|(?:the )?rest of (?:the|this) week|every day(?: (?:this|next) week)?|${NTH}|${MONTH} \\d{1,2}|(?:(?:this|next|last|your) )?${WEEKDAY}(?:,? (?:${MONTH} \\d{1,2}|${NTH}))?)(?: \\([^)]*\\))?`;
const LINK = "(?:, and |, | and (?:the )?| & | to | through | until | till |\\s?[\u2013-]\\s?)", DAYS = `${DAY}(?:${LINK}${DAY})*`;
/** "I made it a rest day dinner" is about a meal, and "earlier" about another answer. */
const OTHER = "(?!\\s+(?:meal|breakfast|lunch|dinner|snack|portion|number|shorter|there|earlier|in the example))";
const DID = "(?:set|made|marked|changed|turned|switched)", KIND = `(?:(?:(?:as|to|into) )?(?:an? |your )?(?:rest|training) days?\\b${OTHER}|to (?:rest|training)(?=[.!,]|$))`;
const I = "(?<!\\b(?:if|when|once|before|after|unless|until) )\\bI(?:['\u2019]ve| have)?\\s+", START = "(?:^|[.!?:,]\\s+)";
export const DAY_TYPE_CLAIM = new RegExp(
  `(?:(?:${START}|${I})(?:${DID} ${DAYS} ${KIND}|(?:put|set) ${DAYS} back (?:on|to) (?:your|the) (?:usual |weekly )?schedule\\b)|(?:^\\s*|${I})${DID} (?:it|them|that) ${KIND})(?![^.!?]*\\?)`, "i");
