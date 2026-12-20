import type { EditedItem } from "@/lib/capture-client";
import { LABEL_FOOD_PLACEHOLDER_REF } from "@/lib/capture/label-food";
import type { CommitResult } from "@/lib/log-commit-client";
import type { RecipeInput } from "@/lib/recipes-client";

export function recipeName(title: string | undefined, kept: EditedItem[]): string {
  const own = title?.trim();
  if (own) return own.slice(0, 80);
  const labels = kept.map((item) => item.label.trim()).filter(Boolean);
  const joined = labels.length <= 1 ? (labels[0] ?? "Saved meal") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
  return joined.slice(0, 80);
}

/** Build a 1-serving recipe from allowed, unflagged commit items (omitting unminted label placeholders). */
export function captureRecipe(
  kept: EditedItem[], result: CommitResult, opts: { title?: string; labelSeq: number | null },
): { input: RecipeInput | null; left: string[] } {
  const stored = result.status === "ok" ? [...result.items].sort((a, b) => a.seq - b.seq) : null;
  const flagged = result.status === "ok" ? (result.flagged ?? []).map((f) => f.path) : [];
  const items: RecipeInput["items"] = [];
  const left: string[] = [];
  kept.forEach((item, i) => {
    const row = stored?.find((s) => s.seq === i + 1);
    const foodRefId = row?.food_ref_id ?? (item.seq === opts.labelSeq ? null : item.foodRefId);
    const grams = row?.grams ?? item.grams;
    const marked = flagged.some((p) => p === `items.${i}` || p.startsWith(`items.${i}.`));
    if (item.policy.verdict !== "allowed" || marked || foodRefId === null || foodRefId === LABEL_FOOD_PLACEHOLDER_REF || !(grams > 0)) {
      left.push(item.label);
      return;
    }
    items.push({ seq: items.length + 1, foodRefId, qty: grams, unit: "g", grams, state: "raw", foodRevisionId: row ? row.food_revision_id : item.catalogFoodRevisionId });
  });
  return items.length === 0 ? { input: null, left } : { input: { name: recipeName(opts.title, kept), servings: 1, items }, left };
}
