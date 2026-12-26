/** The food rules on a product of which a shop says only the name. The same answer as the product search gives (lib/server/product-search.ts). */
import { promisedBy, besides } from "@/lib/shopping/name-claims";
import { marksOf } from "@/lib/shopping/other-rules";
import { ofItsKind } from "@/lib/shopping/own-kind";
import { onPage } from "@/lib/shopping/page-label";
import { type AskedRules, verdictOn } from "@/lib/shopping/product-verdict";
import { openIn } from "@/lib/shopping/unsaid-contents";

/** Whether its name leaves it out: plain bread for a person who eats no gluten, also when the label could not be read. */
export function leftOutByName(title: string, query: string, rules: AskedRules): boolean {
  const promises = promisedBy(title, []), its = ofItsKind(title, promises);
  return verdictOn({ promises, marks: marksOf(title, []), said: [besides(title, promises)], kinds: [its.name], contents: [],
    ...openIn({ said: [title], query, about: [], promises, options: [title] }), page: () => onPage(title, [], []) }, rules) === null;
}
