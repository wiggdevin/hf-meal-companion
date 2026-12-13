"use client";

/**
 * The recipe half of a coach action: `saveRecipe`, the Foods tab's own create, and its Undo. Saving
 * needs the network for the rules read, so lib/coach/actions/apply.ts loads this module at the tap.
 *
 * One card is one recipe (JG-004, lib/coach/replay.ts): a replay writes nothing over, and gives no
 * Undo for, what the person did with it since. It is only saved when this phone and the server both
 * answered that they do not have it; no answer is not "not there".
 */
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

/** What is stored under this card's recipe id: this phone's row, else the server's. */
async function priorRecipe(h: AccountHandle, id: string): Promise<Stored | "removed" | "absent" | "unread"> {
  const named = (row: Stored) => row.deleted_at ? "removed" : row;
  const local = await getRow(h, "recipes", id) as Stored | undefined;
  if (local) return named(local);
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "unread";
  type Answer = { data: Stored | null; error: unknown };
  try {
    const read = withAccount(h, () => browserClient().from("recipes")
      .select("rev, deleted_at").eq("id", id).maybeSingle()) as Promise<Answer>;
    const { data, error } = await withinBudget<Answer>(read, "prefs", { data: null, error: "no answer" });
    if (error) return "unread";
    return data ? named(data) : "absent";
  } catch (e) {
    rethrowAccountChanged(e);
    return "unread";
  }
}

export async function applySaveRecipe(
  action: Extract<CoachAction, { kind: "save_recipe" }>, ctx: Partial<ApplyContext> = {},
): Promise<ApplyResult | AlreadyDone> {
  const allowed = action.items.filter((item) => item.verdict === "allowed");
  if (allowed.length < action.items.length && action.refusals === undefined) {
    return { status: "failed", reason: "Could not verify this recipe; try again." };
  }
  const notices = action.refusals ?? [];
  if (allowed.length === 0) {
    return { status: "failed",
      reason: notices.join(" ") || "No verified ingredients remain, so the recipe was not saved." };
  }
  const h = ctx.account ?? accountHandle();
  const id = await replayId(h, action);
  const opId = await replayId(h, action, "op");
  const prior = await priorRecipe(h, id);
  assertCurrent(h);
  if (prior === "unread") return { status: "failed", reason: UNREAD };
  if (prior === "removed") return { status: "failed", reason: REMOVED };
  // Still as the card saved it (a create is revision 1): that Undo is exact. An edited one gets none.
  if (prior !== "absent") return prior.rev !== 1 ? alreadyDone(notices) : { status: "applied",
    token: { kind: "save_recipe", recipeId: id, rev: 1 }, ...(notices.length > 0 ? { notices } : {}) };
  // JG-002: the rules once more after the server was asked, and the Avoid marks at the write itself.
  await ctx.recheck?.();
  const { recipeId, rev } = await saveRecipe({
    id, opId, name: action.name, servings: 1,
    items: allowed.map((item, index) => ({
      seq: index + 1, foodRefId: item.foodRefId, qty: item.grams, unit: "g",
      grams: item.grams, state: "raw" as const,
      foodRevisionId: item.catalogFoodRevisionId ?? null,
      per100g: {
        energy_kcal: item.kcalPer100g, protein: item.proteinPer100g,
        carbohydrate: item.carbsPer100g, fat_total: item.fatPer100g,
      } as never,
    })),
  }, { account: h, precondition: ({ current }) => {
    if (current) throw new Error(UNREAD); // another tab saved it since it was looked up
    const held = allowed.find((item) => nameOnAvoid(h, item.name));
    if (held) throw new Error(onAvoid(held.name));
  } });
  return {
    status: "applied", token: { kind: "save_recipe", recipeId, rev },
    ...(notices.length > 0 ? { notices } : {}),
  };
}

/** Undo a recipe by deleting the revision it created, the same soft delete the Foods tab queues. A
 *  recipe the person changed since is theirs, so it stays. */
export async function undoSaveRecipe(
  token: Extract<UndoToken, { kind: "save_recipe" }>, h: AccountHandle = accountHandle(),
): Promise<void> {
  const existing = await getRow(h, "recipes", token.recipeId) as Stored | undefined;
  if (existing?.deleted_at) return;
  const at = new Date().toISOString();
  await enqueueWithRow(h, { ...existing, id: token.recipeId, deleted_at: at, rev: token.rev + 1 }, {
    op_id: crypto.randomUUID(), entity: "recipes", entity_id: token.recipeId,
    kind: "delete", base_rev: token.rev, payload: {}, client_ts: at,
  }, Date.now(), ({ current }) => {
    if (current && (current.deleted_at || current.rev !== token.rev)) {
      throw new Error("This recipe changed since, so Undo left it alone.");
    }
  });
}
