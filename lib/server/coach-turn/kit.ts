/** Shared ports, abort signal, food-evidence ledger, and budgets built once after the health gate. */
import { recordFoodHits } from "@/lib/server/coach-turn/food-evidence";
import type { EvidenceByName } from "@/lib/coach/policy";
import { withFavorClearance } from "@/lib/coach/eats-clearance";
import { makeExecutors } from "@/lib/coach/executors";
import { TURN_LIMITS } from "@/lib/coach/turn";
import { withSignal } from "@/lib/server/coach-helpers";
import { defaultPorts } from "@/lib/server/coach-ports";
import { localDateIn } from "@/lib/server/jobs";
import { liveLogEntryExists } from "@/lib/server/coach-unlogged-meal";
import { pinPlanSlot, planSlotOf } from "@/lib/server/coach-turn/plan-slot";
import { replyCheckPorts, type ReplyCheckPorts } from "@/lib/server/reply-check";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import type { RulesReading } from "@/lib/server/rules-stamp";

export type TurnKit = ReturnType<typeof armTurn>;

export function armTurn(turn: OpenTurn, gate: RulesReading) {
  const { client, admin, deps, now, newId, clock } = turn, { profile, instances: profileInstances, dietFlags = [] } = gate;
  const turnAbort = new AbortController(), foodEvidence: EvidenceByName = {};
  const onFoodHits = (userId: string, hits: Parameters<typeof recordFoodHits>[1]) => {
    if (userId === turn.userId && !turnAbort.signal.aborted) recordFoodHits(foodEvidence, hits);
  };
  const turnPorts = { ...defaultPorts(client, admin, newId, clock, { signal: turnAbort.signal, profile, onFoodHits }), ...deps.ports };
  const searchFoods = turnPorts.searchFoods;
  turnPorts.searchFoods = async (...args) => { const hits = await searchFoods(...args); onFoodHits(args[0], hits); return hits; };
  const executors = pinPlanSlot(makeExecutors({
    clearFavors: (userId, hits, rules) => withFavorClearance(userId, hits, rules as typeof profile | null), ...turnPorts,
  }), planSlotOf(turn.req));
  // Passive safety lookups stay outside the active tool/grounding identity ledger.
  const passiveSearch = deps.ports?.searchFoods ?? defaultPorts(client, admin, newId, clock, { signal: turnAbort.signal, profile }).searchFoods;
  const replyPorts: ReplyCheckPorts = {
    ...replyCheckPorts(passiveSearch, profileInstances, dietFlags),
    hasAvoidFoods: async (userId) => {
      const { data, error } = await withSignal(client.from("user_food_prefs").select("food_ref_id").eq("user_id", userId).eq("status", "avoid").limit(1), turnAbort.signal);
      if (error) throw error;
      return (data?.length ?? 0) > 0;
    },
    ...deps.replyCheck,
  };
  const realToday = (() => { try { return localDateIn(clock.tz, new Date(clock.now)); } catch { return clock.date; } })();
  return {
    profile, profileInstances, dietFlags, rulesReading: gate, foodEvidence, turnAbort, turnPorts, executors, replyPorts,
    logEntryExists: deps.logEntryExists ?? liveLogEntryExists, startedAt: now(),
    wallClockBudgetMs: deps.wallClockMs ?? TURN_LIMITS.wallClockMs,
    blocks: { signal: deps.signal ? AbortSignal.any([turnAbort.signal, deps.signal]) : turnAbort.signal, today: realToday },
  };
}
