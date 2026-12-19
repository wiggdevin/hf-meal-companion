import "server-only";
/** POST /api/plan/ideas: answers Plan-sheet chips in code via `suggestOptions` (Jev only reorders admitted plates). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { suggestOptions, type SuggestPorts, type SuggestionResult } from "@/lib/coach/suggest";
import type { PoolInputs } from "@/lib/coach/suggest-pool";
import type { Food } from "@/lib/foods";
import { isIanaTimeZone } from "@/lib/health/contract";
import { mealEvidence, type LocalRefs } from "@/lib/meals/snapshot";
import type { MealSnapshotV3 } from "@/lib/meals/snapshot-v3";
import { chipInput, type PlanIdeasRequest, type PlanIdeasResponse } from "@/lib/plan/chips";
import { BY_APP, byJev } from "@/lib/provenance";
import { suggestionTarget } from "@/lib/server/coach-ports";
import { composePoolPorts } from "@/lib/server/compose-pool-ports";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { foodsFor, userFoodRefIds } from "@/lib/server/day-context";
import type { SnapshotResponse } from "@/lib/server/meal-snapshot";
import { mealSnapshotV3 } from "@/lib/server/meal-snapshot-v3";
import { readOnHand } from "@/lib/server/plan-on-hand";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { stampFoods, stampNow, tokenOrNull } from "@/lib/server/rules-stamp";
import { viewedDay } from "@/lib/server/viewed-day";

/** Hard deadline keeping chip responses near ~1 s; late Jev answers are dropped rather than re-ranking post-render. */
export const JEV_DEADLINE_MS = 450;
export type PlanIdeasDeps = { systemOne?: Parameters<typeof suggestOptions>[1]["systemOne"]; universeRefs?: SuggestPorts["universeRefs"]; now?: Date };
const settle = <T>(p: Promise<T>): Promise<T> => { p.catch(() => undefined); return p; };

export async function planIdeas(client: SupabaseClient, admin: SupabaseClient, userId: string,
  request: PlanIdeasRequest, deps: PlanIdeasDeps = {}): Promise<PlanIdeasResponse> {
  const startedAt = Date.now();
  const now = deps.now ?? new Date();
  const zone = isIanaTimeZone(request.zone) ? request.zone : "UTC";
  const clock = { tz: zone, date: request.date, now: now.toISOString() };
  const input = chipInput(request);
  // Read rule counters first so edits during the build trigger a re-check before stamping.
  const token = await tokenOrNull(client, userId);
  const day = viewedDay(admin, userId, clock, input.slot);
  const target = settle(suggestionTarget(admin, userId, input, clock, day.viewed));
  const snapshot = settle(mealSnapshotV3(client, userId, now));
  const foods = settle(foodsFor(admin, userId));
  const refs = settle(userFoodRefIds(admin, userId));
  const rulesRead = settle(readPolicyProfile(client, userId, now));
  const review = settle(getRuleReviewStatus(client, userId).then((s) => s.required));
  const onHand = request.chip === "on_hand" ? settle(readOnHand(client, userId, { date: request.date, zone }, request.stated ?? [])) : Promise.resolve([]);
  const pool = settle((async (): Promise<PoolInputs> => {
    const [body, own, ids] = await Promise.all([snapshot, foods, refs]);
    if ("world" in body && body.world === "open") return (await import("@/lib/meals/open-world")).openWorldInputs(body as MealSnapshotV3, own);
    const closedBody = body as SnapshotResponse;
    const eligible = new Set(closedBody.eligible.eligibleFoodIds);
    const closed: Record<string, Food> = Object.fromEntries(Object.entries(own).filter(([id]) => eligible.has(id)));
    const local: LocalRefs = Object.fromEntries(Object.entries(ids).map(([id, ref]) => [id, { userRefId: ref }]));
    return { foods: closed, evidence: mealEvidence(closedBody, closed, local) };
  })());
  const { focus, universeRefs } = composePoolPorts(client, admin, clock.now, clock.date);
  const focusRead = settle(focus ? focus(userId) : Promise.resolve(undefined));
  const resolvedRefs = deps.universeRefs ?? universeRefs;
  const result: SuggestionResult = await suggestOptions(input, {
    userId, profile: (await rulesRead).profile, target: () => target, searchFoods: async () => [],
    ideasPool: () => pool, poolRefs: () => refs, onHand: () => onHand, focus: () => focusRead, ruleReviewRequired: () => review,
    slotClock: day.slotClock, timeOfDay: day.timeOfDay, jevDeadlineMs: JEV_DEADLINE_MS,
    ...(deps.systemOne ? { systemOne: deps.systemOne } : {}), ...(resolvedRefs ? { universeRefs: resolvedRefs } : {}),
  });
  const cards = [...result];
  const rules = cards.length === 0 ? null
    : await stampNow(client, userId, { token, asOf: now, instances: (await rulesRead).instances })
      ?? await stampFoods(client, userId, cards.flatMap((c) => c.items), now);
  return {
    cards, chip: request.chip, provenance: cards.some((c) => c.provenance?.source === "jev") ? byJev("suggest-options") : BY_APP,
    serverMs: Date.now() - startedAt, rules, ...(result.message ? { message: result.message } : {}),
    ...(result.offer ? { offer: result.offer } : {}), ...(request.chip === "quick15" ? { minutesSource: "engine" as const } : {}),
  };
}
