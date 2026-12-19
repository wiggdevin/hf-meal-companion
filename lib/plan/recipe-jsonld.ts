/** Extracts schema.org Recipe title and plain ingredient names from untrusted HTML. Pure. */
import { cleanIngredients, dishTitle, type InspireResult } from "@/lib/plan/inspire-types";

// Bounded quantifiers prevent backtracking on untrusted pages up to 1.5 MB.
const LD_OPEN = /<script[^>]{0,300}type=["']application\/ld\+json["'][^>]{0,300}>/gi;
const OG_TITLE = /<meta[^>]{0,300}property=["']og:title["'][^>]{0,300}content=["']([^"'<>]{1,300})["']/i;
const TITLE = /<title[^>]{0,100}>([^<]{1,300})<\/title>/i;
const QUANTITY = /^[\d\s/.,½¼¾⅓⅔⅛-]+/;
const UNITS = /\b(cups?|tbsps?|tablespoons?|tsps?|teaspoons?|g|grams?|kg|ml|l|oz|ounces?|lbs?|pounds?|pinch|dash|cloves?|cans?|slices?|pieces?|large|medium|small|whole|handful)\b\.?/gi;
const PREP = /\b(chopped|diced|minced|sliced|fresh|freshly|ground|packed|divided|optional|to taste|finely|roughly|peeled|cooked|softened|melted)\b/gi;

const decode = (text: string) =>
  text.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, "");

export const ingredientName = (line: string) =>
  decode(line.slice(0, 200)).split(/[,(]/)[0]
    .replace(QUANTITY, "").replace(UNITS, "").replace(PREP, "")
    .replace(/\bof\b/gi, "").replace(/\s+/g, " ").trim();

function ldBlocks(html: string): string[] {
  const blocks: string[] = [];
  for (const open of html.matchAll(LD_OPEN)) {
    const start = (open.index ?? 0) + open[0].length;
    const end = html.indexOf("</script>", start);
    if (end === -1) break;
    if (end - start <= 300_000) blocks.push(html.slice(start, end));
    if (blocks.length === 10) break;
  }
  return blocks;
}

function findRecipe(node: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 5 || !node || typeof node !== "object") return null;
  const rec = node as Record<string, unknown>;
  if (rec["@type"] === "Recipe" || (Array.isArray(rec["@type"]) && rec["@type"].includes("Recipe"))) return rec;
  const children = Array.isArray(node) ? node : [rec["@graph"], rec.mainEntity];
  for (const child of children) {
    const found = findRecipe(child, depth + 1);
    if (found) return found;
  }
  return null;
}

export function parseRecipePage(html: string): InspireResult {
  for (const block of ldBlocks(html)) {
    let data: unknown;
    try { data = JSON.parse(block.trim()); } catch { continue; }
    const recipe = findRecipe(data);
    if (!recipe) continue;
    const title = typeof recipe.name === "string" ? dishTitle(decode(recipe.name.slice(0, 300))) : null;
    const lines = Array.isArray(recipe.recipeIngredient) ? recipe.recipeIngredient : Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
    return {
      kind: "recipe", title,
      ingredients: cleanIngredients(lines.slice(0, 60).filter((l): l is string => typeof l === "string").map(ingredientName)),
    };
  }
  const fallback = html.match(OG_TITLE)?.[1] ?? html.match(TITLE)?.[1] ?? null;
  const title = fallback ? dishTitle(decode(fallback).split(/\s[|–-]\s/)[0]) : null;
  return { kind: title ? "dish" : "unknown", title, ingredients: [] };
}
