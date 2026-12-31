/** "Took the rice out of your lunch": an answer that says a food left a meal needs the action beside it. A recipe or an idea without the food does not. */
const NOT_LOGGED = "(?!\\s+(?:plans?|ideas?|prep|options?|recipes?|suggestions?|targets?|budget|goals?|window|range)\\b)";
const MEAL = `(?:breakfast|lunch|dinner|snack|meal|entry|log)\\b${NOT_LOGGED}`, WORDS = "(?:[\\w:]+\\s+){0,2}?";
const AT = `(?:(?:your(?!\\s+planned\\b)|\\w+day['\u2019]s)\\s+${WORDS}${MEAL}|(?:the|that)\\s+(?:${WORDS}(?:entry|log)\\b|logged\\s+${MEAL})|meal\\s+\\d\\b${NOT_LOGGED}|(?:breakfast|lunch|dinner)\\b${NOT_LOGGED})`;
const FROM = `(?:out\\s+of|off)\\s+${AT}(?![^.!?]*\\b(?:earlier|last time|before(?=\\s*[.!?,]|$))\\b)`, START = "(?:^|[.!:,]\\s+)";
const I = "(?<!\\b(?:if|when|once|before|after|unless|until|suppose|say) )\\bI(?:['\u2019]ve| have)?\\s+(?:(?:now|just|also)\\s+)*";
export const TAKE_OUT_CLAIM = new RegExp(`(?:(?:${START}|${I})(?:took|taken)\\s+[^.!?;:]{1,80}?\\s${FROM}|(?:^|[.!]\\s+)(?:the|your)\\s+[^.!?,;:]{1,60}?\\s(?:(?:is|are)\\s+(?:now\\s+)?(?:out\\s+of|off)|(?:has|have|was|were)\\s+(?:now\\s+)?(?:been\\s+)?(?:taken|removed)\\s+(?:out\\s+of|off|from))\\s+${AT})`, "i");
