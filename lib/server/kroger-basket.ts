import "server-only";
/** The open lines of a list as products on one Kroger store's shelf, checked against the person's food rules. */
import { baseFoodName } from "@/lib/foods/base-name";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { HttpError } from "@/lib/server/auth";
import { appToken, KrogerUnavailable, searchProducts, storeAt, type KrogerConfig, type KrogerDeps } from "@/lib/server/kroger";
import type { Spot } from "@/lib/shopping/distance";
import { needOf, shopShare } from "@/lib/shopping/kroger/amounts";
import { mayAsk } from "@/lib/shopping/kroger/ask";
import { CART_MAX } from "@/lib/shopping/kroger/cart-result";
import type { BasketItem, KrogerBasket } from "@/lib/shopping/kroger/contract";
import { mayHold } from "@/lib/shopping/kroger/holds";
import { readLine } from "@/lib/shopping/kroger/line";
import { weightsOf, type Weights } from "@/lib/shopping/kroger/measures";
import { findProduct, packsFor, QUANTITY_MAX, type Found, type FoodVerdict, type Judge } from "@/lib/shopping/kroger/pick";
import { shopAisle } from "@/lib/shopping/kroger/typed";
import { avoidedOn, avoidWords, searchTerms, spelledOut } from "@/lib/shopping/kroger/words";
import { askedOf } from "@/lib/shopping/product-verdict";
import { hasActiveRules, isOfferedLine, shoppingRuleMark, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import { netGrams } from "@/lib/shopping/shared";
import { byItsName } from "@/lib/shopping/title-verdict";
import type { ShoppingLine } from "@/lib/shopping/types";

const AT_ONCE = 6;

/**
 * The verdict on one product for one food. Kroger sends no ingredients, so for a person with food rules a packaged food is
 * unverified. Only one plain fruit or vegetable from the produce shelf can be cleared, by the rule for plain foods. What a label names is blocked.
 * For a person who only avoids foods, a plain food is allowed, and one that can hold an avoided food without saying it is unverified.
 * Of the unverified ones, "doubtful" usually holds a food that the rules leave out, like spaghetti without gluten, and "likely" says that it does not.
 */
export function productJudge(context: ShoppingRuleContext): (food: string) => Judge {
  const { profile, avoid, evidence } = context;
  if (!profile || !avoid || evidence.status !== "ready") return () => () => "blocked";
  if (!hasActiveRules(profile, avoid, evidence.preferenceFlags)) return () => () => "allowed";
  // "Fish, cod" is one fish. Its short name is "fish", which is every fish.
  const said = avoid.said ?? [], short = new Set(said.map(baseFoodName)), names = spelledOut([...said, ...[...avoid.names].filter((name) => !short.has(name))]), avoided = avoidWords(names);
  const avoids = names.length + avoid.refIds.size + avoid.foodDbIds.size > 0;
  const verdict = (foodName: string, foodBrand: string | null, packaged: boolean, onAvoidList: boolean): FoodVerdict => evaluatePolicy(profile, {
    foodRefId: null, allergenTags: null, category: null, onEatsList: false, onAvoidList, rowRead: true, packaged,
    foodName, foodBrand, preferenceFlags: evidence.preferenceFlags, profileRules: profile.profileRules, facetAction: "exclude",
  }).verdict;
  // The names on the Avoid list are looked for with `avoidedOn`, which reads "almond milk" better.
  const rules = askedOf({ ...context, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() } }), seen = new Map<string, ReturnType<typeof byItsName>>();
  const byName = (title: string) => seen.get(title) ?? seen.set(title, byItsName(title, rules)).get(title)!;
  /** Where flour has gluten, "Caputo 00 Flour" has it too, unless its name says that it does not. */
  const usually = (title: string, food: string): FoodVerdict => {
    const own = byName(title), held = own === "open" && byName(food) === "out" ? byName(`${title}, ${food}`) : null;
    return own === "out" || held === "out" ? "doubtful" : own === "clear" || held !== null ? "likely" : "unverified";
  };
  return (food) => {
    const name = searchTerms(food).at(-1);
    return (product, loose) => {
      const hits = [product.name, product.brand ?? ""].map((said) => avoidedOn(said, avoided)), named = hits.includes("named") ? "named" : hits.includes("maybe") ? "maybe" : null;
      const rule = verdict(product.name, product.brand, true, named === "named"), plain = rule === "unverified" && named === null && loose && name ? verdict(name, null, false, false) : rule;
      if (plain === "allowed") return named === "maybe" || (avoids && mayHold(product, avoided, names)) ? "unverified" : plain;
      return plain === "unverified" ? usually(product.name, food) : plain;
    };
  };
}

type Row = { line: ShoppingLine; check: boolean; told: boolean; unread: boolean; hit: Found; w: Weights; share: number };
/** Two lines can end at one product ("Eggs" and "Eggs, brown"): it goes in the cart once, and there is enough of it for both. */
function together(rows: readonly Row[]): BasketItem {
  const [{ hit: { product }, w, share }] = rows, needs = rows.map((r) => r.hit.need), [first] = needs;
  const sum = first && needs.every((n) => n?.kind === first.kind && n.cooked === first.cooked) ? { ...first, n: needs.reduce((all, n) => all + (n?.n ?? 0), 0) } : null;
  const packs = sum ? packsFor(product.size, sum, w, share) : null, own = rows.length === 1 || !packs?.same;
  return { food: rows.map((r) => r.line.name).join(" + "), upc: product.upc, product: product.name, size: product.size, regular: product.regular, sale: product.sale,
    quantity: own ? Math.min(QUANTITY_MAX, rows.reduce((all, r) => all + r.hit.quantity, 0)) : packs.quantity,
    guess: (own ? rows.length > 1 : packs.guess) || rows.some((r) => r.unread || (rows.length === 1 && r.hit.guess) || (r.told && !r.hit.need)), check: rows.some((r) => r.check) };
}

export async function krogerBasket(config: KrogerConfig, spot: Spot, lines: readonly ShoppingLine[], context: ShoppingRuleContext,
  deps: KrogerDeps = {}): Promise<KrogerBasket> {
  // A food rule that could not be read is never treated as no rule.
  if (!context.profile || !context.avoid || context.evidence.status !== "ready")
    throw new HttpError(503, "rules_unavailable", "Your food rules could not be read. Try again.");
  const marked = lines.map((line) => ({ line, mark: shoppingRuleMark(line, context), read: mayAsk(line) ? readLine(line, isOfferedLine(line)) : null }));
  const wanted = marked.filter(({ mark }) => mark?.verdict !== "blocked"), leftOut = marked.filter((m) => !wanted.includes(m)).map(({ line }) => line.name);
  // "No match" is only said of a food that was asked for. The cart holds 50, and Kroger's search takes no word of two letters.
  const asked = wanted.flatMap((row) => { const terms = row.read ? searchTerms(row.read.name) : []; return row.read && terms.length ? [{ ...row, read: row.read, terms }] : []; }).slice(0, CART_MAX);
  const notAsked = wanted.filter((w) => !asked.some((a) => a.line === w.line)).map(({ line }) => line.name);
  if (!asked.length) return { items: [], missing: [], notAsked, leftOut };
  const bearer = await appToken(config, deps), location = await storeAt(spot, bearer, deps);
  if (!location) throw new HttpError(404, "kroger_no_store", "Kroger has no store at that place.");
  const judge = productJudge(context), found: (Row | "blocked" | "unlike" | null)[] = asked.map(() => null);
  // One lost answer among many must not lose the whole basket.
  const search = (term: string) => searchProducts(term, location, bearer, deps).catch((cause: unknown) => {
    if (cause instanceof KrogerUnavailable) return searchProducts(term, location, bearer, deps);
    throw cause;
  });
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let i = next++; i < asked.length; i = next++) {
      const { line, mark, terms, read: { name, amount, sure, unread, own } } = asked[i], aisle = shopAisle(name), grams = netGrams(line);
      const w = weightsOf(name, /\bcooked\b/i.test(line.note ?? "")), need = needOf(grams, line.note, aisle, { name, w }) ?? amount;
      for (const term of terms) {
        const shelf = await search(term), hit = findProduct(name, need, aisle, shelf, judge(name), w);
        if (!hit || hit === "blocked") { found[i] = hit ?? found[i] ?? (own && shelf.length ? "unlike" : null); continue; }
        found[i] = { line, hit, w, unread, share: shopShare(name, aisle) ?? 1, check: mark !== null || !sure || hit.verdict === "unverified", told: (grams ?? 0) > 0 || /^about /i.test(line.note ?? "") };
        break;
      }
    }
  }));
  const byProduct = new Map<string, Row[]>();
  for (const row of found) if (row && typeof row !== "string") byProduct.set(row.hit.product.upc, [...(byProduct.get(row.hit.product.upc) ?? []), row]);
  const names = (what: "blocked" | "unlike" | null) => asked.filter((_, i) => found[i] === what).map(({ line }) => line.name);
  // "Oreos": the shop showed something, and the app cannot tell if it is that. Then the person looks for it.
  return { items: [...byProduct.values()].map(together), missing: names(null), notAsked: [...notAsked, ...names("unlike")], leftOut: [...leftOut, ...names("blocked")] };
}
