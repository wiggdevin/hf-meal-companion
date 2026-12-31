// The phone's half of role advice (role-advice.ts): it saves a role that the person agreed to. It takes only types from
// there, so the questions for the model stay off the phone (tests/coach/recipes/client-import-graph.test.ts).
import type { MealComponentRoleAdvice, StoredMealRole } from "@/lib/coach/role-advice";
import { accountHandle } from "@/lib/device/account";

export type RoleConfirmationResult = { status: "awaiting_confirmation" | "not_storable" } | { status: "unchanged" | "persisted"; role: StoredMealRole };
export type RoleConfirmationOptions = {
  confirmed: boolean;
  currentRole?: (foodRefId: string) => Promise<StoredMealRole | null>;
  persistRole?: (foodRefId: string, role: StoredMealRole) => Promise<void>;
};

export const storedRoleForAdvice = (role: MealComponentRoleAdvice["suggestedRole"]): StoredMealRole | null =>
  role === "protein_anchor" ? "protein" : role === "carb_source" ? "carb" : role === "fat_source" ? "fat" : null;
const isStoredRole = (v: unknown): v is StoredMealRole => v === "protein" || v === "carb" || v === "fat";

export async function confirmMealComponentRole(
  advice: Pick<MealComponentRoleAdvice, "foodRefId" | "suggestedRole" | "requiresConfirmation">,
  options: RoleConfirmationOptions,
): Promise<RoleConfirmationResult> {
  if (!options.confirmed || advice.requiresConfirmation) return { status: "awaiting_confirmation" };
  const role = storedRoleForAdvice(advice.suggestedRole);
  if (role === null) return { status: "not_storable" };
  const current = await (options.currentRole ?? readStoredRole)(advice.foodRefId);
  if (current !== null) return { status: "unchanged", role: current };
  await (options.persistRole ?? persistStoredRole)(advice.foodRefId, role);
  return { status: "persisted", role };
}

async function readStoredRole(foodRefId: string): Promise<StoredMealRole | null> {
  const { getRow } = await import("@/lib/sync/idb");
  const row = await getRow(accountHandle(), "user_food_prefs", foodRefId) as { role?: unknown } | undefined;
  return isStoredRole(row?.role) ? row.role : null;
}

async function persistStoredRole(foodRefId: string, role: StoredMealRole): Promise<void> {
  const h = accountHandle();
  const [{ getRow }, { enqueueWithRow }] = await Promise.all([import("@/lib/sync/idb"), import("@/lib/sync/outbox")]);
  const row = await getRow(h, "user_food_prefs", foodRefId) as Record<string, unknown> | undefined;
  if (!row || row.deleted_at || (row.status !== "eats" && row.status !== "avoid")) {
    throw new Error("Confirm the food's Favorites or Avoid membership before saving its role.");
  }
  if (isStoredRole(row.role)) return;
  const rev = typeof row.rev === "number" && Number.isSafeInteger(row.rev) ? row.rev : 0;
  // Role-only delta avoids overwriting a newer status written on another device.
  await enqueueWithRow(h, { ...row, role, rev: rev + 1 }, {
    op_id: crypto.randomUUID(), entity: "user_food_prefs", entity_id: foodRefId,
    kind: "update", base_rev: rev, payload: { role }, client_ts: new Date().toISOString(),
  });
}
