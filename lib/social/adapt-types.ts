export type AdaptMacros = {
  kcal: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
};

export type AdaptReplacement = {
  foodRefId: string;
  /** The bundled food it is, if any: the phone's Avoid check matches on it. */
  foodDbId?: string | null;
  name: string;
  grams: number;
  nutrition: AdaptMacros;
};

export type AdaptIngredientStatus = "pass" | "blocked";

export type AdaptIngredientReasonCode =
  | "avoid"
  | "policy"
  | "ambiguous"
  | "missing_nutrition"
  | "missing_grams"
  | "unverified";

export type AdaptIngredientPreview = {
  seq: number;
  name: string;
  /** The foods it was matched to: the phone's Avoid check matches on them ("Salmon" holds "Canned salmon, pink"). */
  foodDbId?: string | null;
  foodRefId?: string | null;
  grams: number | null;
  status: AdaptIngredientStatus;
  reasonCode: AdaptIngredientReasonCode | null;
  reason: string | null;
  nutrition: AdaptMacros | null;
  replacements: AdaptReplacement[];
};

export type AdaptPreviewResponse = {
  postId: string;
  title: string;
  servings: number;
  creator: {
    handle: string;
    displayName: string;
  };
  steps: string[];
  rulesToken: {
    rulesVersion: number;
    evidenceVersion: number;
  };
  before: AdaptMacros;
  ingredients: AdaptIngredientPreview[];
  minIngredientsToOmit: 2;
};

export type AdaptChoiceInput =
  | { seq: number; action: "keep" }
  | { seq: number; action: "replace"; foodRefId: string }
  | { seq: number; action: "omit" };

export type AdaptSaveRequest = {
  requestId: string;
  rulesToken: {
    rulesVersion: number;
    evidenceVersion: number;
  };
  choices: AdaptChoiceInput[];
};

export type AdaptSaveResponse = {
  ok: true;
  idempotent: boolean;
  recipe: {
    recipeId: string;
    revisionId: string;
    name: string;
    ingredientCount: number;
    adapted: true;
    attribution: {
      postId: string;
      handle: string;
      displayName: string;
    };
    nutrition: AdaptMacros;
  };
};

const UNKNOWN_MACROS: AdaptMacros = {
  kcal: null,
  proteinG: null,
  carbsG: null,
  fatG: null,
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function sumMacros(items: readonly (AdaptMacros | null)[]): AdaptMacros {
  if (items.length === 0) return { ...UNKNOWN_MACROS };
  const keys = ["kcal", "proteinG", "carbsG", "fatG"] as const;
  const out: AdaptMacros = { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 };
  for (const key of keys) {
    let total = 0;
    let unknown = false;
    for (const item of items) {
      const value = item?.[key];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        unknown = true;
        break;
      }
      total += value;
    }
    out[key] = unknown ? null : round2(total);
  }
  return out;
}

export function computeBeforeMacros(ingredients: readonly AdaptIngredientPreview[]): AdaptMacros {
  return sumMacros(ingredients.map((ing) => ing.nutrition));
}

export function computeAfterMacros(
  ingredients: readonly AdaptIngredientPreview[],
  choices: ReadonlyMap<number, AdaptChoiceInput>,
): AdaptMacros {
  const active: (AdaptMacros | null)[] = [];
  for (const ing of ingredients) {
    const choice = choices.get(ing.seq);
    if (choice?.action === "omit") continue;
    if (choice?.action === "replace") {
      const rep = ing.replacements.find((r) => r.foodRefId === choice.foodRefId);
      active.push(rep ? rep.nutrition : null);
      continue;
    }
    active.push(ing.nutrition);
  }
  return sumMacros(active);
}

export function canOmitIngredient(
  ingredients: readonly AdaptIngredientPreview[],
  choices: ReadonlyMap<number, AdaptChoiceInput>,
  seq: number,
  minRemaining = 2,
): boolean {
  const current = choices.get(seq);
  if (current?.action === "omit") return true;
  let kept = 0;
  for (const ing of ingredients) {
    if (ing.seq === seq) continue;
    if (choices.get(ing.seq)?.action !== "omit") kept += 1;
  }
  return kept >= minRemaining;
}

export function isAdaptSaveReady(
  ingredients: readonly AdaptIngredientPreview[],
  choices: ReadonlyMap<number, AdaptChoiceInput>,
  minRemainingToOmit = 2,
): boolean {
  if (ingredients.length === 0) return false;
  let omitted = 0;
  let kept = 0;
  for (const ing of ingredients) {
    const choice = choices.get(ing.seq);
    if (choice?.action === "omit") {
      omitted += 1;
      continue;
    }
    kept += 1;
    if (choice?.action === "replace") {
      if (!ing.replacements.some((r) => r.foodRefId === choice.foodRefId)) return false;
      continue;
    }
    if (ing.status !== "pass") return false;
  }
  if (kept === 0) return false;
  if (omitted > 0 && kept < minRemainingToOmit) return false;
  return true;
}

export function formatAdaptedRecipeName(title: string, creatorHandle: string): string {
  const cleanTitle = title.trim() || "Adapted meal";
  const cleanHandle = creatorHandle.trim().replace(/^@+/, "");
  const suffix = cleanHandle ? ` (Adapted from @${cleanHandle})` : " (Adapted)";
  const maxTitleLen = Math.max(1, 120 - suffix.length);
  const clipped = cleanTitle.length > maxTitleLen
    ? `${cleanTitle.slice(0, Math.max(1, maxTitleLen - 1)).trimEnd()}…`
    : cleanTitle;
  return `${clipped}${suffix}`.slice(0, 120);
}
