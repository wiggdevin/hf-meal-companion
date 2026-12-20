"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { alreadyDone, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoToken } from "@/lib/coach/apply-shared";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { onAvoid } from "@/lib/coach/plan-food-recheck";
import { replayId } from "@/lib/coach/replay";
import { accountHandle, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { saveRecipe } from "@/lib/recipes-client";
import { browserClient } from "@/lib/supabase/client";
import { getRow } from "@/lib/sync/idb";
import { enqueueWithRow } from "@/lib/sync/outbox";

const UNREAD = "Could not check if this recipe is saved already, so nothing was saved. Connect and try again.";
const REMOVED = "You removed this recipe after it was saved. Ask for it again to save it.";
type Stored = { rev: number; deleted_at?: string | null };
async function priorRecipe(h: AccountHandle, id: string): Promise<Stored | "removed" | "absent" | "unread"> {
  const named = (row: Stored) => (row.deleted_at ? "removed" : row);
  const local = await getRow(h, "recipes", id) as Stored | undefined;
  if (local) return named(local);
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "unread";
  type Answer = { data: Stored | null; error: unknown };
  try {
    const read = withAccount(h, () => browserClient().from("recipes").select("rev, deleted_at").eq("id", id).maybeSingle()) as Promise<Answer>;
    const { data, error } = await withinBudget<Answer>(read, "prefs", { data: null, error: "no answer" });
    return error ? "unread" : data ? named(data) : "absent";
  } catch (e) { rethrowAccountChanged(e); return "unread"; }
}
export async function applySaveRecipe(action: Extract<CoachAction, { kind: "save_recipe" }>, ctx: Partial<ApplyContext> = {}): Promise<ApplyResult | AlreadyDone> {
  const allowed = action.items.filter((item) => item.verdict === "allowed"), notices = action.refusals ?? [];
  if (allowed.length < action.items.length && action.refusals === undefined) return { status: "failed", reason: "Could not verify this recipe; try again." };
  if (allowed.length === 0) return { status: "failed", reason: notices.join(" ") || "No verified ingredients remain, so the recipe was not saved." };
  const h = ctx.account ?? accountHandle(), [id, opId] = [await replayId(h, action), await replayId(h, action, "op")];
  const prior = await priorRecipe(h, id);
  assertCurrent(h);
  if (prior === "unread" || prior === "removed") return { status: "failed", reason: prior === "unread" ? UNREAD : REMOVED };
  if (prior !== "absent") return prior.rev !== 1 ? alreadyDone(notices) : { status: "applied", token: { kind: "save_recipe", recipeId: id, rev: 1 }, ...(notices.length > 0 ? { notices } : {}) };
  await ctx.recheck?.();
  const { recipeId, rev } = await saveRecipe({
    id, opId, name: action.name, servings: 1,
    items: allowed.map((item, i) => ({
      seq: i + 1, foodRefId: item.foodRefId, qty: item.grams, unit: "g", grams: item.grams, state: "raw" as const, foodRevisionId: item.catalogFoodRevisionId ?? null,
      per100g: { energy_kcal: item.kcalPer100g, protein: item.proteinPer100g, carbohydrate: item.carbsPer100g, fat_total: item.fatPer100g } as never,
    })),
  }, { account: h, precondition: ({ current }) => {
    if (current) throw new Error(UNREAD);
    const held = allowed.find((item) => nameOnAvoid(h, item.name));
    if (held) throw new Error(onAvoid(held.name));
  } });
  return { status: "applied", token: { kind: "save_recipe", recipeId, rev }, ...(notices.length > 0 ? { notices } : {}) };
}
export async function undoSaveRecipe(token: Extract<UndoToken, { kind: "save_recipe" }>, h: AccountHandle = accountHandle()): Promise<void> {
  const existing = await getRow(h, "recipes", token.recipeId) as Stored | undefined;
  if (existing?.deleted_at) return;
  const at = new Date().toISOString();
  await enqueueWithRow(h, { ...existing, id: token.recipeId, deleted_at: at, rev: token.rev + 1 }, {
    op_id: crypto.randomUUID(), entity: "recipes", entity_id: token.recipeId, kind: "delete", base_rev: token.rev, payload: {}, client_ts: at,
  }, Date.now(), ({ current }) => {
    if (current && (current.deleted_at || current.rev !== token.rev)) throw new Error("This recipe changed since, so Undo left it alone.");
  });
}
