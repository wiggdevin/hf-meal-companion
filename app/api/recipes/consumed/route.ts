import { z } from "zod";
import { acceptedSelectionRuleMarks } from "@/lib/server/recipe-candidates";
import type { RuleMark } from "@/lib/types";
import { HttpError, readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const slotId = z.enum(["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"]);
const bodySchema = z.object({
  requestId: z.uuid(), localDate: z.iso.date(), slotId, selectionId: z.uuid(),
  planRevision: z.number().int().positive(), actualServings: z.number().finite().positive().max(20),
}).strict();
const undoSchema = z.object({
  requestId: z.uuid(), localDate: z.iso.date(), slotId, expectedChangedAt: z.iso.datetime({ offset: true }),
}).strict();
const UNCHECKED: RuleMark = {
  verdict: "unknown", reason: "This recipe could not be checked against your current food rules.",
};
type Client = Awaited<ReturnType<typeof requireRecipeUser>>["client"];
async function consumedRuleMark(client: Client, userId: string, selectionId: string): Promise<RuleMark | null> {
  const row = await client.from("recipe_plan_selections").select("id,recipe_revision_id,ingredient_snapshot")
    .eq("id", selectionId).eq("user_id", userId).maybeSingle();
  if (row.error || !row.data) return UNCHECKED;
  const marks = await acceptedSelectionRuleMarks(client, userId, [{
    id: row.data.id as string,
    recipeRevisionId: row.data.recipe_revision_id as string,
    ingredientSnapshot: Array.isArray(row.data.ingredient_snapshot) ? row.data.ingredient_snapshot as unknown[] : undefined,
  }]);
  return marks.has(selectionId) ? marks.get(selectionId) ?? null : UNCHECKED;
}
function mapRpcError(error: { code?: string }, conflict: [string, string], invalid: [string, string], fallback: string): HttpError {
  if (error.code === "40001" || error.code === "55P03") return new HttpError(409, conflict[0], conflict[1]);
  if (error.code === "22023") return new HttpError(400, invalid[0], invalid[1]);
  return new HttpError(503, fallback, undefined, { cause: error });
}
export async function POST(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`recipe-consumed:${userId}`, 30, 60);
    const body = await readJson(req, bodySchema, 1000);
    const saved = await client.rpc("recipe_log_consumed", {
      p_request_id: body.requestId, p_local_date: body.localDate, p_slot_id: body.slotId,
      p_selection_id: body.selectionId, p_plan_revision: body.planRevision, p_actual_servings: body.actualServings,
    });
    if (saved.error) throw mapRpcError(saved.error,
      ["accepted_plan_changed", "This meal changed. Refresh Today and open it again."],
      ["invalid_consumption", "This eaten amount cannot be saved."], "consumed_unavailable");
    const ruleMark = await consumedRuleMark(client, userId, body.selectionId).catch(() => UNCHECKED);
    return { ...(saved.data as Record<string, unknown>), ruleMark };
  });
}
export async function DELETE(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`recipe-consumed:${userId}`, 30, 60);
    const body = await readJson(req, undoSchema, 1000);
    const saved = await client.rpc("recipe_undo_consumed", {
      p_request_id: body.requestId, p_local_date: body.localDate,
      p_slot_id: body.slotId, p_expected_changed_at: body.expectedChangedAt,
    });
    if (saved.error) throw mapRpcError(saved.error,
      ["logged_meal_changed", "This logged meal changed. Refresh Today before undoing it."],
      ["invalid_undo", "This logged meal cannot be undone."], "undo_unavailable");
    return saved.data;
  });
}
