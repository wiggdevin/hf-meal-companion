import { z } from "zod";
import { acceptedSelectionFromRow } from "@/lib/server/accepted-selections";
import { acceptedSelectionRuleMarks } from "@/lib/server/recipe-candidates";
import { HttpError, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Client = Awaited<ReturnType<typeof requireRecipeUser>>["client"];
const UNCHECKED = { verdict: "unknown" as const, reason: "This recipe could not be checked against your current food rules." };
/** `date:slot` for every eaten slot in range; null when unread (every row fails closed to unknown). */
async function eatenSlotKeys(client: Client, userId: string, start: string, end: string): Promise<Set<string> | null> {
  const days = await client.from("plan_days").select("local_date,eaten_slots")
    .eq("user_id", userId).gte("local_date", start).lte("local_date", end);
  if (days.error) return null;
  return new Set((days.data ?? []).flatMap((day) => Object.entries(
    (day.eaten_slots ?? {}) as Record<string, { eaten_at?: string | null; consumed?: unknown } | null>,
  ).filter(([, mark]) => Boolean(mark?.eaten_at || mark?.consumed)).map(([slot]) => `${day.local_date}:${slot}`)));
}
export async function GET(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`recipe-plan-read:${userId}`, 30, 60);
    if (req.url.length > 512) throw new HttpError(400, "bad_request", "Date query is too long.");
    const params = new URL(req.url).searchParams;
    if (params.size !== 2 || params.getAll("start").length !== 1 || params.getAll("end").length !== 1) {
      throw new HttpError(400, "bad_request", "Only start and end dates are supported.");
    }
    const start = params.get("start") ?? "";
    const end = params.get("end") ?? "";
    if (!z.iso.date().safeParse(start).success || !z.iso.date().safeParse(end).success
      || end < start || (Date.parse(end) - Date.parse(start)) / 86400000 > 30) {
      throw new HttpError(400, "bad_request", "Choose a range of at most 31 days.");
    }
    const result = await client.from("recipe_plan_selections").select("*")
      .eq("user_id", userId).is("superseded_at", null)
      .gte("local_date", start).lte("local_date", end).order("local_date").order("slot_id");
    if (result.error) throw new HttpError(503, "plan_unavailable", undefined, { cause: result.error });
    const selections = (result.data ?? []).map(acceptedSelectionFromRow);
    const eaten = await eatenSlotKeys(client, userId, start, end);
    if (eaten === null) return { selections: selections.map((row) => ({ ...row, ruleMark: UNCHECKED })) };
    const marks = await acceptedSelectionRuleMarks(client, userId,
      selections.filter((row) => !eaten.has(`${row.localDate}:${row.slotId}`)));
    return {
      // Eaten slots omit ruleMark so older clients fail closed instead of treating history as passing.
      selections: selections.map((row) => {
        if (eaten.has(`${row.localDate}:${row.slotId}`)) return row;
        const method = marks.steps?.get(row.recipeRevisionId);
        return { ...row, ...(method ? { steps: method } : {}), ruleMark: marks.has(row.id) ? marks.get(row.id) ?? null : UNCHECKED };
      }),
      ...(marks.preferenceFlags ? { ruleFlags: marks.preferenceFlags } : {}),
    };
  });
}
