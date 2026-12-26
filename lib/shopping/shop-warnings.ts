/** What a shop warns of. That stands above what the name promises: a trace is enough for somebody with an allergy.
 *  A sentence about shared places, contact, allergies or celiac disease hides a product, unless it is one of the few kinds below that clearly say that all is well. */
import { BAKED } from "@/lib/shopping/dishes";
import { LEFT_OPEN, type OpenFood } from "@/lib/shopping/known-words";
import { textOf } from "@/lib/shopping/product-words";

const ALL = LEFT_OPEN.map(({ food }) => food);
const any = (...parts: string[]) => new RegExp(parts.join("|"), "i");
/** "Does not contain wheat, so it is safe for celiacs" warns nobody. */
const NOBODY = /\b(?:do(?:es)?(?:\snot|n't)\s(?:contain|use|have(?!\s(?:an?\s)?(?:dedicated|separate|gluten|allergen)))|not\s(?:only|just)|never\s(?:frozen|dry|crumbly|boring|been\s\w+)|(?:could|did|does|do)(?:n't|\snot)\s(?:find|taste)|do\snot\s(?:refreeze|microwave|freeze)|(?:does|do)(?:n't|\snot)\s(?:have\sto\s)?(?:mean\s(?!\w*\s?aller)|want)|(?:never|no\slonger|not|n't)\s(?:\w+\s)?(?:have\sto\s\w+|need\sto\s\w+|thought)|who\s(?:can't|cannot|don't)\s(?:eat|have|tolerate)\s\w+|check\sout|but\snot\s(?:dry|crumbly|boring|bland)|no\sneed\sto\sbe|not\sdry|did\snot\sreact|ask\sany)\b/gi;
const NOT = /\b(?:not|never|cannot|avoid|unsuitable|unsafe|risk|caution|beware|warning|discretion|consult|ask|contact|speak|call|check|skip|react\w*|unless|until)\b|n't\b/i;
/** Said after a promise, it takes something back. */
const BUT = /\b(?:cannot|can't|unable|guarantee|although|though|however|but|possib\w*|may|might|try|trying|tries)\b/i;
/** The shop can not say for sure, or asks people to talk to it first. */
const UNSURE = /\b(?:cannot|can't|unable|guarantee|although|though|however|but|possib\w*|may|might|try|trying|tries|best|still|care|effort|precautions?|steps|strict\w*|minimi[sz]e\w*|reduce\w*|limit\w*|low|small|some)\b/i;
const TELL = /\b(?:inform|let\s(?:us|me)|messages?|e-?mail|drop\s(?:us|me)|reach\sout|tell|talk|before\s(?:you\s)?order\w*|contact|ask|call|speak|notify|mention|advise|see|own\srisk|in\sthe\s(?:notes?|comments?))\b/i;

/* Places and tools that are used for other food too. */
const ROOMS = "kitchens?|facilit(?:y|ies)|baker(?:y|ies)|factor(?:y|ies)|premises|plant(?!s?[\\s-]based)|sites?|workshops?|warehouses?|commissar(?:y|ies)|creamer(?:y|ies)|environment|(?:production|prep(?:aration)?|baking|work)\\s(?:areas?|spaces?|lines?|rooms?)";
const TOOLS = "equipment|machine(?:s|ry)?|lines?|fryers?|ovens?|pots?|oil|grills?|griddles?|(?:waffle\\s)?irons?|slicers?|cutters?|scoops?|toasters?|mixers?|utensils?|pans?|trays?|bowls?|m(?:ou)?lds?|tanks?|churns?|screens?|stones?|cookers?|water|flat\\s?tops?|belts?|counters?|production|rooms?|air|spaces?|areas?|tables?|surfaces?";
const USUAL = "regular|normal|standard|traditional|conventional|classic|ordinary|other|non(?![\\s-]?(?:gmo|toxic|stick))|wheat|different";
const FREE = "(?:vegan|gf|[a-z]+[\\s-]free)";
const CONTACT = any("\\bcross[\\s-]?(?:[–—]\\s?)?conta(?:m\\w*|cts?)\\b", "\\bcontaminat\\w*\\b", "\\btraces?\\b(?!\\s(?:of|minerals?|elements?)\\b)", "\\bcontact\\swith\\s(?!us\\b|me\\b|the\\s(?:skin|eyes)\\b)", "\\btraces?\\sof\\s(?:\\w+\\s)?(?:allergens|other|ingredients)\\b");
const NEAR = any(
  `\\b(?:multi|mixed)[\\s-]?(?:use|purpose|product|allergen)\\s(?:${ROOMS})\\b`, `\\b(?:${ROOMS}|${TOOLS})\\s(?:that\\s)?we\\sshare\\b|\\bareas?\\smay\\sbe\\sshared\\b`, `\\b(?:omnivore|conventional|normal|regular|ordinary|standard)\\s(?:${ROOMS})\\b`, `\\b(?:${ROOMS})\\s(?:full|loaded)\\s(?:of|with)\\b`, `\\bour\\s(?:kitchen|bakery|facility)\\sdoes\\b`,
  "\\beverything\\b[^.]*\\b(?:one|same)\\s(?:\\w+\\s)?(?:roof|kitchen|space|room|oven|fryer|oil)\\b|\\bfor\\severything\\b|\\b(?:with|next\\sto|alongside|as)\\s(?:everything\\selse|all\\sour)\\b", "\\b(?:clean\\w*|wash\\w*|rins\\w*|saniti[sz]\\w*)\\s(?:\\w+\\s){0,4}between\\b",
  `\\b(?:shared|same|shares?|common|communal|community|mixed)\\s(?:[\\w-]+\\s){0,3}(?:${ROOMS}|${TOOLS})\\b`, "(?<!\\bto\\s|\\bbe\\s)\\b(?:is|are)\\sshared\\b(?!\\swith\\s(?:friends|family|love))", "\\b(?:one|single)\\s(?:fryer|oven|kitchen)\\b", "\\bcommissary\\b|\\bin\\sthe\\sair\\b|\\bhandles?\\s(?:\\w+\\s){0,4}flours\\b|\\bfried\\s(?:together|alongside)\\b|\\bclose\\sproximity\\b|\\bopen\\sto\\sall\\b", "\\bcontains?\\s(?!(?:no|zero)\\b)(?:\\w+\\s)?animal\\b",
  `\\b(?:${ROOMS})\\s(?:is|are)(?:\\snot|n't)\\s(?!big|large|small|shared|fancy|just|only)|(?:\\bnot|n't)\\s(?:(?!your\\b|just\\b|only\\b)\\w+\\s){0,3}(?:all-)?${FREE}\\s(?:${ROOMS}|zone)\\b`,
  `\\b(?:alongside|next\\sto|also\\s(?:mak|bak|handl|process|produc|run|cook|us|pack)\\w*)\\s(?:[\\w-]+\\s){0,4}(?:${USUAL})\\b`, "\\b(?:made|baked|cooked|produced|prepared|packed|fried)\\s(?:[\\w-]+\\s){0,3}(?:alongside|next\\sto|beside)\\b",
  `\\b(?:our|the|between|and|than|as|after|before)\\s(?:\\w+\\s)?(?:${USUAL}|wheat)\\s(?:(?:and|or)\\s${FREE}\\s)?(?:\\w+\\s)?(?:bak(?:es|ing)|baked\\sgoods|batch(?:es)?|range|products|items|lines?|goods|loaves|orders)\\b`,
  "\\bnon[\\s-](?:vegan|gluten[\\s-]free|gf)\\b(?!\\s(?:friends?|famil(?:y|ies)|guests?|eaters?|people|kids|partners?|husbands?|wife|wives|crowds?|co-?workers|colleagues|dad|mom|mum|mother\\S*|father\\S*|folks))",
  "\\b(?:contains?|handles?|uses?|with|possible|potential)\\s(?:\\w+\\s)?allergens\\b(?!\\s(?:in\\sbold|listed))|\\ballergens?\\s(?:(?:is|are|may\\sbe|can\\sbe)\\s)?(?:present|handled|used|notice|warning)\\b|\\b(?:all|major|common|other|these|main|top\\s\\w+)\\s(?:\\w+\\s)?allergens\\b|\\ballergenic\\b");
/** These stand, whatever else the sentence says. */
const PLAINLY = /\b(?:lack|working\son|working\stowards?|hope\sto|plan\w*\sto)\b[^.]{0,30}\bdedicated\b|(?:\bno|\bnot|n't|\bcannot|\bnever)\s(?:\w+\s){0,3}guarantee\w*(?=\W*$|[^.]*\b(?:free|allerg\w*|traces?|gluten|nuts?|safe|present|contact)\b)|\bmay\s(?:also\s)?contain\s*(?:[:.]|$|see\b|other\b)|(?:\bnot|n't)\s(?:been\s)?(?:certified(?!\s(?:organic|kosher|halal))|tested(?!\son\sanimals)|guaranteed)\b|\bmade\sunder\sone\sroof\b|(?:\bnot|n't|\bnor)\s(?:\w+\s){0,4}(?:dedicated|separate|exclusively)\b|\bno\s(?:dedicated|separate|allergen\scontrol)|\b(?:dedicated|separate)\b[^.!]{0,40}[?:]\s*(?:no|not|sadly|unfortunately)\b|\bown\srisk\b|\b(?:kitchen|facility|factory|bakery)\W+(?:\w+\s){0,2}(?:cannot|can't)\sguarantee\b/i;
/** "A kitchen where", "a bakery with other", "on lines that also run". */
const WHERE = new RegExp(`\\b(?:${ROOMS}|${TOOLS})\\s(?:right\\s)?(?:where|as\\s(?:our|the|all|other)|also|used|handling|processing|(?:after|before)\\s(?:our|the|other)|(?:handles?|process(?:es)?|works?\\swith)|(?:uses?|contains?|has|makes?)\\s(?:all|many|lots|everything|other|conventional|regular|several|various|different)|that|which|with\\s(?:other|all\\s(?:our|the|kinds|sorts|types|of)|(?:our\\s)?(?:${USUAL}|full|entire|whole)|allergens))\\b`, "i");
const IN_ROOM = new RegExp(`\\b(?:${ROOMS}|equipment|machinery|lines)\\b`, "i");
/** "In the same family kitchen since 1985", "now everyone can eat at the same table", "better than any non-vegan brownie". */
const ELSEWHERE = /\bsame\s(?:[\w-]+\s){1,3}(?:used\sin\s(?!our|the|all|other|every)|we\suse\sat\shome|you\s(?:use|have)\b)|\bbring\s[^.]*\bto\sthe\ssame\stable\b|\bat\sthe\ssame\stable\b|\b(?:put|place|set|serve)\s(?:it|them|this|these)\s(?:next\sto|alongside|beside)\s(?:your\s|a\s|the\s)?(?:regular|normal)\b|\b(?:than|from|like|as)\s(?:any\s|the\s|an?\s|other\s|your\s|their\s)*non[\s-](?:vegan|gluten[\s-]free|gf)\b|\bsame\s(?:[\w-]+\s){0,3}(?:kitchen|bakery|factory|premises)\s(?:since|for\s(?:over|more|\d|three|four|five|generations))\b/gi;
/** The whole place is free of it: "a facility that's 100% gluten free", "everything we bake is gluten free", "dedicated nut free kitchen". */
const FREE_ROOM = new RegExp(`\\b(?:${ROOMS})\\b[^.]{0,40}?\\b(?:that|which|where|is|are|'s)\\b[^.]{0,30}?(?:\\b(?:100\\s?%|entirely|completely|fully|totally|exclusively|only|everything|always|is|been|certified|makes?|bakes?)|'s|100\\s?%)\\s(?:\\w+\\s){0,2}?${FREE}\\b|(?<!(?:\\bnot|n't|\\bno)\\s(?:\\w+\\s){0,3})\\b(?<!\\bnon[\\s-])(?:dedicated|${FREE}|certified|separate)\\s(?:[\\w-]+\\s){0,3}(?:${ROOMS}|environment|zone|line|equipment|fryer)\\b`, "i");
/** Nothing is shared, or there is none: "never made on shared equipment", "zero risk of cross contamination", "cross-contamination free". */
const NONE = /(?:\b(?:no|zero|never|without|free\s(?:of|from)|none\sof|eliminat\w*|nothing|excludes?|not)|n't)\s(?:[\w-]+\s){0,6}?(?:cross|contaminat\w*|traces?|shared|same|allergens?|animal)\b|\bcontaminat\w*[\s-]free\b|\ballergen[\s-]free\b|\bcontaminat\w*\s(?:is|are)\s(?:never|impossible|not)\b|\bforget\sabout\s(?:any\s)?cross/i;
/** "Makes gluten free and regular bread", "no way to prevent it": no free place, and no word that there is none. */
const BOTH = new RegExp(`\\b(?:${USUAL})\\s(?:\\w+\\s)?(?:and|or|&)\\s${FREE}\\b|\\b${FREE}(?:,\\s[\\w\\s-]+)?\\s(?:\\w+\\s)?(?:and|or|&)\\s(?:${USUAL}|non[\\s-]?(?:gluten|gf|vegan|wheat|plant|\\w+[\\s-]free))\\b`, "i"), NO_WAY = /(?:\bno|(?:\bnot|n't)\sa(?:ny?)?)\s(?:\w+\s){0,2}?way\b|\bnothing\s(?:\w+\s){1,4}can\b|(?:\bnot|n't)\s(?:able|have|take|do|control|in\s(?:any\s)?place|free)\b/i;
/** What a place also makes, when the shop names just that: "also processes tree nuts, milk and soy" says nothing of wheat. "Sesame seeds" are two words of the list, so that a long list is read in one way only. */
const ALLERGEN = "tree\\snuts?|nuts?|peanuts?|milk|dairy|eggs?|soya?(?:beans?)?|wheat|gluten|(?:crustacean\\s)?shellfish|crustaceans|fish|sesame(?:\\sseed\\b)?|mustard|celery|lupin|sulphites|sulfites|almonds?|cashews?|walnuts?|pecans?|hazelnuts?|pistachios?|coconut|seeds";
const ALSO_NAMED = new RegExp(`\\b(?:process|handl|us|contain|pack|produc|manufactur|mak|work|stor)\\w*\\s(?:with\\s|on\\s)?(?:products?\\s(?:with|containing|made\\s(?:with|from))\\s)?((?:${ALLERGEN})(?:(?:,\\s(?:and\\s|or\\s)?|\\s(?:and|or|&|and/or)\\s|/|\\s)(?:${ALLERGEN}))*)[,/]?\\s?(?:products?|ingredients)?(?:\\stoo|\\sas\\swell)?\\W*$`, "i");
const WITHOUT_IT = new RegExp(`(?:\\b(?:never|not|no|nothing)|n't)\\s(?:[\\w']+\\s){0,4}?(?:${ALLERGEN}|allergens|animals?|share)\\b(?![\\s-]free)|\\bbuilt\\b[^.]*\\bto\\sbe\\s${FREE}\\b|\\bfree\\s(?:of|from)\\s(?:${ALLERGEN})\\b`, "i");
const PLACES: readonly (readonly [RegExp, readonly OpenFood[]])[] = [[/\b(?:wheat|gluten)\b/i, ["wheat"]], [/\b(?:milk|dairy)\b/i, ["milk"]], [/\beggs?\b/i, ["egg"]], [/(?<!shell)fish\b/i, ["fish"]], [/shellfish|crustacean/i, ["shrimp"]], [/\bpeanut/i, ["peanut"]], [/(?<!tree\s)\bnuts?\b/i, ["almond", "peanut"]], [/\btree\snut|almond|cashew|walnut|pecan|hazelnut|pistachio/i, ["almond"]], [/\bsoy/i, ["soy"]], [/\bsesame|\bseeds\b/i, ["sesame"]]];

/* People. */
const COELIAC = /\bco?eliacs?\b/i, ALLERGIC = /\ballerg(?:y|ies|ics?|ens?)\b|\banaphyla\w*|\bepi-?pens?\b|\b(?:gluten|wheat|lactose|dairy|milk|eggs?|nuts?|peanuts?|soya?|sesame|food|severe|serious|mild|highly|very|extremely)[\s-](?:sensitiv|intoleran)\w+/i, DIETS = /\bdietary\s(?:restrictions?|requirements?|needs|requests)\b/i;
/** A sentence about these people warns them, unless it says that they can have it. */
const FOR_THEM = /\b(?:safe|suitable|great|perfect|good|ideal|certified|approved|accredited|friendly|tested|loved?|designed|(?:made|baked|crafted|developed|perfected|created|are|is|one'?s|just)\s(?:\w+\s)?for|free|without|yes|we'?ve\sgot\syou|finally|not\sonly|enjoy|meets|for\s(?:co?eliacs|those|people|anyone|everyone|kids|children)|rejoice|dream|in\smind|must-have|raves?|endorsed|trusted)\b/i;
/** "Our celiac founder bakes every batch", "made by celiacs for celiacs", "a treat that celiacs can enjoy". */
const THEIR_OWN = /\b(?:founders?|founded|owned|owners?|diagnos\w*|created|awareness|community|famil(?:y|ies)|(?:sons?|daughters?|husband|wife|mum|mom|mother|sister|brother)(?:\s(?:has|is|was|with)|\b)|by\s(?:an?\s)?co?eliacs?|co?eliacs?\scan\s(?:\w+\s)?(?:enjoy|eat|have)|(?:as|being|living\swith)\s(?:an?\s|someone\swith\s)?co?eliacs?(?:\sdisease)?|co?eliac\s(?:uk|society|foundation|association|disease\sfoundation|testers)|crossed\sgrain|life|coeliacs\snever|celiacs\snever)\b/i;
const LESS = /\b(?:less|rather\sthan|but|although|though|however|up\sto\syou|own\srisk|careful\w*|instead|should\s(?:order|buy|choose|check|not|stick|avoid)|most\s(?:of|people|co?eliacs?|customers|guests)|mild|ordered|(?:available|baked)\son|version|suggest|reach\sout|working\son|welcome\sto)\b/i, DOUBTS = /\b(?:if|care|symptoms?|some|sometimes|most|many|few|might|may|should|order)\b/i;
/** "Allergy friendly", "none of the top 9 allergens", "safe for kids with egg allergies", "for allergens, see ingredients in bold". */
const NO_ALLERGY = /(?<!(?:\bnot|n't|\bno)\s(?:\w+\s){0,3})\b(?:allergy|allergen)[\s-](?:friendly|free|safe|conscious|aware)\b|\b(?:no|none\sof|zero|free\s(?:of|from)|(?:does|do)(?:\snot|n't)\scontain|without|excludes?|never\s(?:use|contain|add)\w*|contains\s0|left\sout|goodbye\sto|skip|won't\sfind)\s(?:\w+\s){0,6}?allergens\b|\ballerg\w+\sor\snot\b|\bwith\sallergies\sin\smind\b|\bread\son\b|\bno\s(?:worries|problem|need\sto\sworry)\b|\b(?:take|taking)\s(?:food\s)?allergies\s(?:very\s)?seriously\b|\bbecause\sof\s\w+\s(?:\w+\s)?allerg|\b(?:donat\w+|test\w*)\b[^.]*\ballerg|\ballergy\sresearch\b|\bparents?\sof\b[^.]*\ballerg|\breduc\w+\sthe\srisk\sof\sallerg|\bdo\snot\suse\s(?:\w+\s){0,6}allergens\b|\bnever\s(?:have\sto\s)?worry\sabout\s(?:\w+\s)?allerg|\b(?:kids|children|people|those|anyone|everyone)\swith\s(?:\w+\s){0,2}allergies\scan\b/i;
const LISTS = new RegExp(`\\ballergens?(?:\\s(?:information|info|advice|statement))?\\s?:?\\s(?:contains?:?\\s)?(?:none|n/a|(?:${ALLERGEN})\\b)`, "i");
const IN_BOLD = /^\W*(?:for\s|food\s)?aller(?:gens?|gy)\b[^.]{0,30}\bsee\s(?:the\s)?ingredients?\b[^.]{0,30}\b(?:bold|capitals|caps)\b/i;
/** Only the allergy of somebody else: "not suitable for people with nut allergies". */
const OF_THESE = new RegExp(`\\b(${ALLERGEN})[\\s-](?:allerg(?:y|ies|ics?)|(?:sensitiv|intoleran)\\w+)\\b`, "gi");
/** "Is it safe for celiacs?" and then anything but a yes. */
const YES = "(?:yes|absolutely|definitely|certainly|totally|of\\scourse(?!\\snot)|(?:it\\s(?:sure\\s)?is|they\\s(?:sure\\s)?are)(?!\\s(?:too|off|not|best|better|un\\w+|only)\\b)|we'?ve\\sgot\\syou|sure|100|you\\scan|these\\sare\\sfor)\\b(?![^.!?]*\\b(?:if|but|although|unless|better|another|different|instead)\\b)", ASKED = new RegExp(`\\bco?eliac[^.!?•]{0,200}\\?(?!\\s*${YES})|\\bco?eliac[^.!?•]{0,30}[:–-]\\s*(?:(?:unfortunately|sadly|sorry|currently),?\\s)*(?:no|not)\\b`, "i");
/** "Have a nut allergy? These are made without nuts." Not "These are not for you", and not "We suggest another one". */
const YES_TO = new RegExp(`^\\W*(?:a:\\s)?(?:${YES}|(?:(?:enjoy|look\\sno\\sfurther|say\\shello|rejoice|dig\\sin|indulge)\\b|(?:try|these|this|it|it'?s|our|we|they|all|every|each|you(?:'ll|'re|\\scan|\\sare)|made|baked|finally|now|then|here|good|great|treat|free|so)\\b(?=[^.!?]*\\b(?:free|safe|without|(?:never|no\\slonger)\\s(?:uses?|used|contain\\w*|had|seen|touch\\w*|handled?|bake\\swith|add)|(?:no|zero)\\s(?:${ALLERGEN}|allergens|worries|problem)|enjoy|love|for\\syou|covered|can\\s(?:\\w+\\s)?(?:eat|have|enjoy)|fine|perfect|friendly|favou?rite)\\b))(?![^.!?]*(?:\\b(?:not|cannot|risk\\w*|a\\sno|safer|off|against|avoid\\w*|unsuitable|better|different|other|another|instead|suggest|recommend|every\\sday|but|share\\w*|same|grill|kitchen|call|ask|tell|contact|e-?mail|before|check|until|unless|may|might|sorry|elsewhere)\\b|n't)))`, "i"), NO_TO = new RegExp(`\\?\\s*(?:(?:unfortunately|sadly|sorry),?\\s)*(?:no|not)\\b(?!\\s(?:problem|worries|need|doubt|${ALLERGEN})\\b)`, "i"), THEIR_ALLERGY = /\ballerg(?:y|ies|ic)\b|\b(?:intoleran|sensitiv)\w+/i;
/** "Allergies? Talk to us." */
const TALK = /\ballerg(?:y|ies|ic|ens?)\?\s*(?:please\s)?(?:talk|e-?mail|contact|ask|call|let|message|read|see|check|reach|tell|speak|drop|inform|get\sin\stouch|pass|skip|avoid)\b/i;

/* Flour in the air, and other bread from the same hands. */
/** "Our kitchen works with flour", "flour in the air", "made with flour", but not "we use a rice flour blend". A flour itself also says "flour". */
const SAFE_FLOUR = /\b(?:rice|almond|oat|corn|coconut|potato|tapioca|chickpea|gram|besan|cassava|buckwheat|sorghum|quinoa|teff|millet|lentil|pea|bean|plantain|tiger\s?nut|nut|seed|banana|amaranth|arrowroot|chestnut|hazelnut|cashew|pecan|flax|hemp|lupin|(?:free|gf)(?:\s[\w-]+)?|no|without|never|instead\sof)\s(?:\w+\s)?flours?\b|\bflours?\sblend\s?(?=\(|:|of\s(?:rice|corn|tapioca|potato|almond|oat))/gi, FLOUR = /\bflour\b/i;
const FLOUR_AROUND = /\b(?:kitchens?|baker\w*|facilit\w*|air|dust\w*|work\w*|surfaces?|handle\w*|process\w*)\b/i, FLOUR_IN_IT = /^\W*flour\b|\b(?:use[sd]?|ingredients?|contains?|rolled|tossed|made|mixed|blend|thicken\w*|dredged|coated|dusted|breaded|near|proximity)\b/i;
const OTHERS = new RegExp(`\\bour\\s(?:bakers?|bakery|kitchens?|team|staff)\\s(?:\\w+\\s)?(?:makes?|bakes?|prepares?|handles?)\\s(?:[\\w-]+,?\\s){0,6}?(?:${BAKED}|pastr(?:y|ies)|dough)\\b`, "i"), BREAD = /\b(?:breads?|bagels?|buns?|rolls?|baguettes?|sourdough|past(?:a|ry|ries)|dough)\b/i;

/* "Can be made vegan", "gluten free option available", "the icing is not vegan": then this one is not. */
const LEFT_OFF = `${BAKED}|rolls?|wraps?|crust|croutons?|toppings?|cheese|cheddar|mozzarella|feta|parmesan|butter|cream|sour\\scream|sauce|dressing|mayo|gravy|eggs?|nuts|honey|icing|frosting`, FREE_WORD = "(vegans?|gfo?|df|eggless|[a-z]+[\\s-]free)";
const PLAIN_ONE = "(?:regular|normal|standard|traditional|classic|original|wheat|dairy)";
const ON_ASKING = new RegExp([
  `\\b(?:can|could)\\s(?:also\\s)?be\\s(?:(?:made|ordered|prepared|served|cooked|done)\\s)?(?:\\w+\\s)?${FREE_WORD}`, `\\b(?:(?<!\\b(?:we|i|they|always|and)\\s)(?:make\\s(?:it|this|them|yours?)|keep\\s(?:it|this|them|yours?)(?!\\s(?:\\w+\\s)?${FREE_WORD.replace("(", "(?:")}\\sand))|(?<!\\bjust\\s)(?:ask|swap)\\s(?!your\\s(?:\\w+\\s)?(?:regular|usual|normal|old))(?:\\w+\\s){1,5}?|sub(?:stitute)?\\s(?:an?\\s)?|upgrade\\s(?:\\w+\\s){0,3}?|(?<!\\bjust\\s)add\\s(?!our\\s[^.]*\\b(?:to\\s(?:your|an?|any)|for\\san?)\\b|water\\b|an?\\sscoop\\b|water\\b|an?\\s(?:vegan|\\w+[\\s-]free)|this|these|some)(?:\\S+\\s){1,3}?)\\s?${FREE_WORD}(?!\\s(?:kitchen|facility|bakery|environment|factory|diet|lifestyle))`,
  "\\b(gfo)\\b", `\\b${FREE_WORD}\\b[^.]{0,30}\\b(?:is|are)(?:\\snot|n't)\\W*$`, `\\bnot\\sfor\\s${FREE_WORD}`,
  `(?<!\\b(?:more|other|many|our|now)\\s)\\b${FREE_WORD}\\s(?:(?:[\\w-]+\\s){1,3}(?<!\\bnow\\s)(?:available(?!\\s(?:in|at|from|nationwide|now|online)\\b)|on\\srequest)|avail(?:able)?|(?:when|if)\\s(?:ordered|served|made|prepared|requested|cooked|without|the\\b|you\\s(?:ask|order|choose|skip|swap|leave|hold|remove|request|use|add|omit|want|need|tell))|(?:without|\\(?minus)\\s(?=(?:the\\s|its\\s|any\\s)?(?:${LEFT_OFF}))|(?<!\\b(?:made|we\\smake\\s(?:it|this|them)|is|are)\\s\\S+\\s\\S+\\s|\\b(?:made|we\\smake\\s(?:it|this|them)|is|are)\\svegan\\s)by\\s(?:adding|skipping|omitting|leaving|removing|holding|swapping|choosing|using|asking|replacing|switching)|with\\s(?:a\\s)?modifications?|(?:\\w+\\s)?(?:up)?on\\srequest|by\\srequest)\\b`,
  // Said with the promise in one sentence, these make a wish of it: "Skip the bun for gluten free", "GF option", "Vegan on Fridays only".
  `^\\W*(?:for\\san?\\s[^,]*,\\s|please\\s|or\\s|just\\s)*(?:skip|leave|hold|omit|remove|order|request|select|type|write|specify|mention|say|tick|enter|opt|state)\\b(?!(?:\\s(?:an?|your|the))?(?:\\s(?:types?|styles?|flavou?rs?|diet|dietary|options?|sizes?|kinds?|variety|version|base|crust|bun|cake|dough|preference|need)){0,2}:|\\s(?:our|this|these|your|now|today|online|from|some|an?\\s(?:vegan|\\w+[\\s-]free))\\b)[^.]*?\\b${FREE_WORD}`, `^\\W*for\\san?\\s${FREE_WORD}\\s\\w+,\\s(?:skip|leave|hold|omit|remove|order|request|ask|swap|choose)\\b`,
  `\\b(?:need|want|like|prefer|require)\\s(?:it|this|them|yours?)\\s${FREE_WORD}`, `\\b(?:if\\syou\\s(?:need|require|want)|that\\syou\\swant\\sit)\\s${FREE_WORD}`, `\\b(?:almost|nearly|mostly|virtually|practically|no\\slonger(?:\\san?)?|everything\\sbut\\s[^.]*|only\\sthe\\s[^.]*|available\\sas|adapted\\sto\\sbe|(?:modified|converted)\\sto|easily\\s(?:made)?)\\s?\\b${FREE_WORD}`,
  `(?<!\\b(?:more|other|our|best|great|tasty|delicious|healthy|favou?rite)\\s)\\b${FREE_WORD}\\s(?:options?|optional)\\b(?!\\sfor\\b)`, `\\b${FREE_WORD}\\s(?:by\\s(?:recipe|ingredients?|choice)|on\\s(?:weekends?|\\w+days?)|\\w+\\sonly\\b|or\\s${PLAIN_ONE})`, `\\b${FREE_WORD}(?:\\?\\s*(?:almost|nearly|mostly|only|if|sort|kind)\\b|:?\\s?(?:[$€£]|\\+\\s?\\d))`,
  `\\bin\\san?\\s${FREE_WORD}\\s(?:version|option|style|variety)`, `\\b${FREE_WORD}\\s(?:\\w+\\s){0,2}\\+\\s?[$€£]`, `\\b${PLAIN_ONE}(?:\\s\\w+)?\\s(?:or|and)\\s${FREE_WORD}`, `\\b(?:choose|select|pick|tick)\\s(?:the\\s|our\\s)?${FREE_WORD}(?=\\s*(?:$|[,(]|at\\b|as\\b|option|version|from\\b|if\\b|when\\b|in\\b|below|above|under\\b|before))`,
  `\\b(?:let\\s(?:us|me)\\sknow|tell\\sus)\\s(?:\\w+\\s){0,7}?${FREE_WORD}`, "\\b(vegani[sz]e)\\b(?!\\s(?:your|any|all)\\b)",
  `(?:\\b(?:is|are|it's|they're|was|were)\\snot|\\b(?:is|are|was|were)n't|^\\W*not|\\bnot\\ssuitable\\sfor)\\s(?:an?\\s|suitable\\sfor\\s|certified\\s|safe\\sfor\\s|(?:100\\s?%|fully|completely|entirely|strictly|necessarily|currently|yet)\\s)*${FREE_WORD}(?![\\s-](?:\\w+\\s)?(?:${ROOMS}))`, `\\b${FREE_WORD}\\s?[:=?]\\s?(?:no|not)\\b`,
].join("|"), "gi");
/** "Can be made without nuts." */
const CAN_LEAVE_OUT = /\b(?:can|could)\s(?:also\s)?be\s(?:\w+\s)?without\s(?:the\s|any\s)?(\w+)/gi;
/** "Gluten free" in one cell of a table, and "No" in another one. */
const CELL = /(?<=(?:^|[|•])\s*)(vegan|gf|[a-z]+[\s-]free)\s?\??(?=\s*[|•])(?!\s*\|\s*(?:yes|✓|✔))/gi, NO_CELL = /\|\s*(?:no|false|✗|✘|❌)\s*(?:[|•]|$)/i;
const plain = (word: string) => word.toLowerCase().replace(/[\s-]+/g, " ").replace(/^gfo?$/, "gluten free").replace(/^df$/, "dairy free").replace(/^eggless$/, "egg free").replace(/^vegan(?:s|i[sz]e)$/, "vegan");
/** Of a sentence about a place, the foods that it warns of. */
function ofPlace(said: string): readonly OpenFood[] {
  if (PLAINLY.test(said)) return ALL;
  if (NO_ALLERGY.test(said) && !BUT.test(said) && !CONTACT.test(said) && !/\b(?:shared|same|kitchen|facility)\b/i.test(said)) return [];
  const words = said.replace(ELSEWHERE, " "), helpless = /(?:\bno|(?:\bnot|n't)\sa(?:ny?)?)\s(?:\w+\s){0,2}?way\b|\b(?:not|n't|never)\sable\b/i.test(words), near = NEAR.test(words) || ((BOTH.test(words) || helpless) && IN_ROOM.test(words)), where = WHERE.test(words);
  if (CONTACT.test(words) && (UNSURE.test(words) || near || NO_WAY.test(words) || !(NONE.test(words) || (FREE_ROOM.test(words) && /\b(?:avoid|prevent|stop)/i.test(words))))) return ALL;
  if (!near && !where) return [];
  if (FREE_ROOM.test(words) && !BUT.test(words) && !NOT.test(words) && !BOTH.test(words) && !/\b(?:next\sto|alongside|beside)\b/i.test(words) && (!/\bshared\b/i.test(words) || NONE.test(words))) return [];
  const none = NO_WAY.test(words) ? undefined : words.match(NONE)?.[0];
  if (none && !UNSURE.test(words) && (/\b(?:shared|same)\b/i.test(none) || !/\b(?:shared|same)\b/i.test(words)) && !/\b(?:in|on|with|and|using)\s(?:an?\s|the\s|our\s)?(?:shared|same)\b(?<!\b(?:not|never|n't|nothing|none)\s(?:\w+\s){0,3}(?:in|on|with|and|using)\s(?:an?\s|the\s|our\s)?(?:shared|same))/i.test(words)) return [];
  if (WITHOUT_IT.test(words) && !helpless && !BUT.test(words) && !/\b(?:shared|same|also|other)\b/i.test(words)) return [];
  const named = IN_ROOM.test(words) ? words.match(ALSO_NAMED)?.[1] : undefined;
  return named ? PLACES.flatMap(([food, foods]) => food.test(named) ? foods : []) : ALL;
}
/** Of a sentence about an allergy. */
function ofAllergy(said: string, words: string, next: string): readonly OpenFood[] {
  if (DIETS.test(said) && TELL.test(words)) return ALL;
  if (!ALLERGIC.test(words) || IN_BOLD.test(said) || (NO_ALLERGY.test(said) && !UNSURE.test(words) && !TELL.test(words))) return [];
  const others = [...words.matchAll(OF_THESE)].map(([, food]) => food), left = words.replace(OF_THESE, " "), asks = said.endsWith("?"), no = NO_TO.test(said);
  if (!no && (asks ? !THEIR_ALLERGY.test(said) || YES_TO.test(next) : !NOT.test(words) && !TELL.test(words) && !LESS.test(words) && (FOR_THEM.test(said) || THEIR_OWN.test(said) || LISTS.test(words) || /\?\s*no\s/i.test(said)))) return [];
  return others.length && !ALLERGIC.test(left) && (asks || no || !TELL.test(words)) ? PLACES.flatMap(([food, foods]) => others.some((one) => food.test(one)) ? foods : []) : ALL;
}
/** The foods that the shop warns of, whatever the name says. */
export function warnedOf(about: readonly string[], title: string, promises: string): readonly OpenFood[] {
  const promised = promises.split(", ").map(plain), all = about.map(textOf).join(" • "), out = new Set<OpenFood>(ASKED.test(all) ? ["wheat"] : []);
  if (TALK.test(all)) return ALL;
  const asked = (word: string) => { for (const { food, says } of LEFT_OPEN) if (says.test(word) && (word !== "vegan" || promised.includes(word) || !promised.some((one) => says.test(one)))) out.add(food); };
  if (NO_CELL.test(all)) for (const [, word] of all.matchAll(CELL)) asked(plain(word));
  const sentences = all.split(/(?<=[.!;|•])\s+|(?<=\?)\s+(?!(?:no|not|yes|sadly|unfortunately|almost|nearly|mostly|only|if|sort|kind)\b)/i);
  for (const [at, said] of sentences.entries()) {
    const words = said.replace(NOBODY, " "), warns = NOT.test(words), noFlour = !FLOUR.test(words.replace(SAFE_FLOUR, " "));
    for (const food of [...ofPlace(said), ...ofAllergy(said, words, sentences[at + 1] ?? "")]) out.add(food);
    if ((COELIAC.test(words) && !said.endsWith("?") && (warns || LESS.test(words) || !(FOR_THEM.test(said) || (THEIR_OWN.test(said) && !DOUBTS.test(said))))) || (!noFlour && !FREE_ROOM.test(words) && (FLOUR_AROUND.test(words) || (!FLOUR.test(title) && FLOUR_IN_IT.test(words))))) out.add("wheat");
    if (OTHERS.test(words) && !/\b(?:free|gf)\b/i.test(words) && !BREAD.test(title)) out.add("wheat");
    // A "dairy free pancake mix" that "can be made vegan" is free of milk already.
    for (const [, ...found] of words.matchAll(ON_ASKING)) asked(plain(found.find(Boolean)!));
    for (const [, food] of words.matchAll(CAN_LEAVE_OUT)) asked(`${food.toLowerCase().replace(/s$/, "")} free`);
  }
  return [...out];
}
