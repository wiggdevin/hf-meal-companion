/** Names a plate the way a person would say it: "Turkey and rice bowl with broccoli", "Eggs on toast with avocado". Pure. */
import { displayName, mealFamily, type Part } from "@/lib/meals/parts";
import type { TemplateKey } from "@/lib/meals/templates";

type Row = { food: { name: string }; part: Part };
const COOKING_FAT = /\b(?:oil|butter|ghee|lard)\b/i, NUT_BUTTER = /\b(?:almond|peanut|cashew|nut|seed) butter\b/i;
const LEAD_WITH_FRUIT = new Set(["greek yogurt", "cottage cheese", "protein shake"]);
const GRAIN = /\b(?:rice|quinoa|couscous|farro|bulgur|barley|millet)\b(?! (?:cakes?|noodles?|paper))/i, BREAD = /\b(?:bread|toast)\b/i;
const PORRIDGE = /^(?!.*\b(?:rice|bread|muffins?|bars?|flour|oat (?:milk|bran|protein))\b).*\b(?:oats?|oatmeal|porridge)\b/i, TACO_SIDE = /\b(?:avocado|pepper|tomato|cabbage|lettuce|onion|salsa|slaw|cheese)\b/i;
/** These are made from the starch and are eaten beside a meal: tortilla chips make no tacos, an oatmeal cookie no porridge. */
const BESIDE = /\b(?:chips?|cookies?|crackers?|cereal|krispies|crumbs?|cakes?|pudding|french toast)\b/i;
/** A card title that stays on two lines; a longer one drops its last side. */
const LONG = 54;
const PROPER = /^(?:Greek|Swiss|Chinese|English|Brussels?|Brazil|Asian|Napa|Italian|French|Mexican|Japanese|Korean|Indian|Thai|Spanish|Irish|Canadian|Persian)\b/;
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) && !PROPER.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** The food as a word on a menu: "Egg, whole, large" is "Eggs", "Whey protein powder" is "Protein". */
function menuWord(name: string): string {
  const said = displayName(name).replace(/\s*\d+\/\d+$/, "").replace(/ with(?:out)? skin$/i, "");
  if (/\begg(?: white)?$|\btortilla$/i.test(said)) return `${said}s`;
  if (/^white rice$/i.test(said)) return "Rice";
  return mealFamily(name)?.key === "protein shake" ? "Protein" : said;
}
/** What one of two foods with the same menu word says that the other does not: "with skin", "90/10", "Pea". */
export function tellApart(name: string, other: string): string {
  const words = (s: string) => s.match(/[\p{L}\p{N}/%'.-]+/gu) ?? [], had = new Set(words(other.toLowerCase()));
  return words(name).filter((w, i, all) => !had.has(w.toLowerCase()) || (/^with(?:out)?$/i.test(all[i - 1] ?? "") && !had.has(all[i - 1].toLowerCase()))).slice(0, 3).join(" ");
}
const familyOf = (r: Row | undefined) => (r ? mealFamily(r.food.name)?.key ?? "" : "");

/** The dish that a main food and its starch make together, or null when they are just served side by side. A breast is the meat itself;
 * thighs and mince stay in the name, because a person picks between them. */
function dishOf(lead: string, family: string, starch: string, template: TemplateKey, others: readonly Row[]): string | null {
  if (BESIDE.test(starch)) return null;
  const main = template === "main" && family !== "protein shake", short = lead.replace(/^(chicken|turkey) breasts?$/i, "$1").replace(/(egg|white|lentil|bean|pea|scallop|prawn|meatball)s$/i, "$1");
  if (PORRIDGE.test(starch) && family === "protein shake") return "Protein oatmeal";
  if (PORRIDGE.test(starch) && family === "greek yogurt") return "Yogurt oatmeal bowl";
  if (BREAD.test(starch) && family === "eggs") return `${lead} on toast`;
  if (BREAD.test(starch) && main) return `${short} sandwich`;
  if (GRAIN.test(starch) && main) return `${short} and ${lowerFirst(menuWord(starch))} bowl`;
  return /\btortillas?\b/i.test(starch) && others.some((r) => TACO_SIDE.test(r.food.name)) ? `${short} tacos` : null;
}

export function plateName(rows: readonly Row[], template: TemplateKey): string {
  const anchor = rows.find((r) => r.part === "anchor"), second = rows.find((r) => r.part === "protein"), family = familyOf(anchor);
  const order: Part[] = template !== "main" && LEAD_WITH_FRUIT.has(family) ? ["fruit", "starch", "veg"] : ["starch", "fruit", "veg"];
  const sides = [...rows.filter((r) => order.includes(r.part)).sort((a, b) => order.indexOf(a.part) - order.indexOf(b.part)),
    ...rows.filter((r) => r.part === "fat" && (NUT_BUTTER.test(r.food.name) || !COOKING_FAT.test(r.food.name)))];
  const lead = anchor ?? sides.shift();
  if (!lead) return "Meal";
  // Whole eggs with egg whites are eggs to the person who eats them.
  const eggs = family === "eggs" && familyOf(second) === "eggs", partner = eggs ? undefined : second;
  const name = eggs ? "Eggs" : menuWord(lead.food.name), starch = sides.find((r) => r.part === "starch");
  const others = [...(partner ? [partner] : []), ...sides.filter((r) => r !== starch)];
  const dish = anchor && starch ? dishOf(name, family, starch.food.name, template, others) : null;
  const plain = family === "protein shake" ? "Protein shake" : name;
  const head = dish ?? (partner ? `${plain} and ${lowerFirst(menuWord(partner.food.name))}` : plain);
  const extras = (dish ? others : sides).slice(0, partner && !dish ? 1 : 2).map((r) => lowerFirst(menuWord(r.food.name)));
  const said = (n: number) => (n ? `${head} with ${extras.slice(0, n).join(" and ")}` : head);
  return [2, 1].map((n) => said(Math.min(n, extras.length))).find((title) => title.length <= LONG) ?? head;
}
