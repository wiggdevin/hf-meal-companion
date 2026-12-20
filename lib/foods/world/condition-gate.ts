/** Pure condition-pack confirmation gate (held behind `CONDITION_PACKS_ENABLED`). */
import { conditionPacksEnabled, type ConditionPacksEnv } from "@/lib/policy/profiles/condition-packs";

export type ConditionChoice = "pack" | "no_limit";
export type ConditionConfirmation = { condition: string; choice: ConditionChoice };
export type AllergenPack = { id: string; label: string; allergens: readonly string[] };
export type ConfirmationPlan =
  | { ok: true; confirmations: { key: string; choice: ConditionChoice }[]; allergens: string[] }
  | { ok: false; reason: "packs_disabled" | "unknown_condition" | "no_pack"; conditions: string[] };

const ALLERGEN_PACKS: readonly (AllergenPack & { keys: readonly string[] })[] = [
  { id: "celiac", label: "Celiac disease", allergens: ["gluten"], keys: ["celiac", "celiac disease", "coeliac", "coeliac disease"] },
];

export const conditionKey = (condition: string): string =>
  condition.replace(/[ \t\n\r\f\v]+/g, " ").trim().toLowerCase();

export function unconfirmedConditions(conditions: readonly string[], confirmedKeys: ReadonlySet<string>): string[] {
  const seen = new Set<string>();
  return conditions.filter((condition) => {
    const key = conditionKey(condition);
    if (!key || confirmedKeys.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function allergenPackFor(condition: string): AllergenPack | null {
  const key = conditionKey(condition);
  const pack = ALLERGEN_PACKS.find((entry) => entry.keys.includes(key));
  return pack ? { id: pack.id, label: pack.label, allergens: pack.allergens } : null;
}

export function planConfirmations(
  stated: readonly string[], confirmations: readonly ConditionConfirmation[], env?: ConditionPacksEnv,
): ConfirmationPlan {
  if (confirmations.length === 0) return { ok: true, confirmations: [], allergens: [] };
  const names = confirmations.map((entry) => entry.condition);
  if (!conditionPacksEnabled(env)) return { ok: false, reason: "packs_disabled", conditions: names };
  const statedKeys = new Set(stated.map(conditionKey));
  const unknown = names.filter((name) => !statedKeys.has(conditionKey(name)));
  if (unknown.length) return { ok: false, reason: "unknown_condition", conditions: unknown };
  const noPack = confirmations.filter((entry) => entry.choice === "pack" && !allergenPackFor(entry.condition)).map((e) => e.condition);
  if (noPack.length) return { ok: false, reason: "no_pack", conditions: noPack };
  return {
    ok: true,
    confirmations: confirmations.map((entry) => ({ key: conditionKey(entry.condition), choice: entry.choice })),
    allergens: [...new Set(confirmations.filter((e) => e.choice === "pack").flatMap((e) => allergenPackFor(e.condition)?.allergens ?? []))],
  };
}
