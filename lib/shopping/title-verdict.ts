/** The food rules on a product of which a shop says only the name. The same answer as the product search gives (lib/server/product-search.ts). */
import { promisedBy, besides } from "@/lib/shopping/name-claims";
import { marksOf } from "@/lib/shopping/other-rules";
import { ofItsKind } from "@/lib/shopping/own-kind";
import { onPage } from "@/lib/shopping/page-label";
import { type AskedRules, verdictOn } from "@/lib/shopping/product-verdict";
import { openIn } from "@/lib/shopping/unsaid-contents";

/** "out": it usually holds what the rules leave out, like plain bread for a person who eats no gluten. "clear": its name says that it does not. "open": its name says neither. */
export function byItsName(name: string, rules: AskedRules): "out" | "clear" | "open" {
  // "Chili No Beans" has the word in it, and not the food.
  const title = name.replace(/\b(?:no|without)\sbeans?\b/gi, " "), promises = promisedBy(title, []), its = ofItsKind(title, promises);
  const verdict = verdictOn({ promises, marks: marksOf(title, []), said: [besides(title, promises)], kinds: [its.name], contents: [],
    ...openIn({ said: [title], query: title, about: [], promises, options: [title] }), page: () => onPage(title, [], []) }, rules);
  return verdict === null ? "out" : verdict.check === null ? "clear" : "open";
}
