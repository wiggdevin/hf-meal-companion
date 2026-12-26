/** Answers that are nothing but a yes or a time. */
const TIMES = "\\d[\\d:.]*(?:st|nd|rd|th|h|am|pm)?|[ap]\\.?m|o['’]clock|min(?:ute)?s?|hours?|\\w+day|tomorrow|tonight|morning|afternoon|evening|night|noon|midnight|weeks?|half|quarter|past|early|late|later|earlier|sharp|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|january|february|march|april|may|june|july|august|september|october|november|december";
export const IS_TIME = new RegExp(`^(?:${TIMES})$`, "i");
export const A_TIME = new RegExp(`(?<![\\w'’])(?:${TIMES})(?![\\w'’])`, "i");
const YES_WORDS = "yes|yep|yeah|yup|scheduled|booked|blocked|saved|sent|created|planned|sure(?: thing)?|ok(?:ay)?|of course|absolutely|certainly|correct|exactly|right|great|perfect|got it|will do|on it|no (?:problem|worries)|you bet|consider it done|all set|done|added|noted|sorted|alright|roger|gladly|sounds good|looks good|see you|it (?:is|has|did|was|does|should)|I did|I have|they are|in there|I(?:['’]ll| will) let you know(?: when)?|I will", BYE = "I went ahead|good luck|sleep well|have fun|enjoy(?: it)?|have a (?:good|great|nice) (?:one|run|day|night|evening|workout|time)";
export const YES = new RegExp(`\\b(?:${YES_WORDS})\\b`, "i");
const YES_ONLY = new RegExp(`(?<![\\w'’])(?:${YES_WORDS}|${BYE}|${TIMES}|(?:it|that|they|you)(?:['’](?:s|re|ll))?|is|are|will|should|be|been|has|have|there|here|and|then|so|now|just|already|also|too|at|on|for|from|to|till|until|by|in|the|this|next|every|I think|you|see|today)(?![\\w'’])`, "gi");
/** "Got it.", "Yes, it should be there.", "See you at seven." and "Tomorrow at 7.": nothing in it but a yes and a time. */
export const bare = (said: string) => !said.includes("?") && !/[\p{L}\d]/u.test(said.replace(YES_ONLY, ""));
export const agrees = (said: string) => bare(said) && YES.test(said);
