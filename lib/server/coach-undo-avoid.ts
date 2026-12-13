/**
 * JG-002: a server Undo never brings back a food that is on Avoid now. The phone asks the same
 * before it calls (lib/coach/plan-write.ts); this covers the phone that has no token, or has not
 * seen the mark yet. Only a meal's previous lines can come back this way: a skip, a restore, or a
 * whole-meal swap. A plan-following meal is the plan's own and is drawn without avoided foods.
 *
 * Read just before `perform_coach_undo`, not inside it: a mark saved between the two is not seen.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { HttpError } from "@/lib/server/auth";
import { readAvoidNames } from "@/lib/server/avoid-list";

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" ? value as Record<string, unknown> : null;

/** The food names a stored slot override shows; none when it is hidden or follows the plan. */
function shownNames(value: unknown): string[] {
  const override = asRecord(value);
  if (!override || override.cleared === true || override.removed === true || override.followPlan === true
    || !Array.isArray(override.components)) return [];
  return override.components.flatMap((line) => {
    const name = asRecord(line)?.name;
    return typeof name === "string" ? [name] : [];
  });
}

/** Refuses (409 `undo_avoid`) when the override this Undo puts back shows an avoided food again. */
export async function assertNoAvoidedReturn(
  client: SupabaseClient, userId: string, back: { previous: unknown; applied: unknown },
): Promise<void> {
  const there = new Set(shownNames(back.applied));
  const returning = shownNames(back.previous).filter((name) => !there.has(name));
  if (returning.length === 0) return;
  let families: Set<string>;
  try { families = avoidFamilies(await readAvoidNames(client, userId)); }
  catch (error) {
    throw new HttpError(500, "undo_store_failed", "Could not check your Avoid list. Try again.", { cause: error });
  }
  const held = returning.find((name) => inAvoidFamily([name], families));
  if (held) {
    throw new HttpError(409, "undo_avoid", `${held} is on your Avoid list now, so Undo left that meal alone.`);
  }
}
