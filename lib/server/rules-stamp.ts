import "server-only";
/**
 * JG-002: the stamp a Dash answer carries (lib/foods/world/rules-stamp.ts), taken around the food
 * judgement itself. The phone used to read the counters before it asked; a turn that looked a food
 * up for the first time then moved the evidence counter and refused its own write.
 *
 * Read the counters, read the rules, judge, read the counters again. Unmoved: that is the stamp.
 * Moved (a rule written meanwhile, or this answer's own new food): read the rules and judge once
 * more. Still moving, or anything unreadable or late: no stamp, so the phone writes nothing from
 * this answer. A stamp failure never fails the answer.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CoachAction } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import { judgePlanFood, type PlanFood } from "@/lib/coach/plan-item-policy";
import { PLAN_WRITE_KINDS } from "@/lib/coach/plan-policy";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import { nextRuleBoundary } from "@/lib/policy/profiles/rule-boundary";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import { readPolicyProfile, type PolicyProfile } from "@/lib/server/policy-profile";
import { readRulesToken } from "@/lib/server/rules-clock";

/** A slow counter read never holds an answer up for longer. */
const TOKEN_READ_MS = 1_000;
/** Stamp work ends this long before the reply is due, so its overrun cannot cost the answer. */
const RESERVE_MS = 500;

/** The account's rules, and the counters read before them. */
export type RulesReading = Awaited<ReturnType<typeof readPolicyProfile>>
  & { asOf: Date; token: RulesToken | null };

/** The counters, or null when they cannot be read in time. Never throws. */
export async function tokenOrNull(
  client: SupabaseClient, userId: string, deadlineAt = Infinity,
): Promise<RulesToken | null> {
  const read = await beforeDeadline(async () => readRulesToken(client, userId),
    Math.min(Date.now() + TOKEN_READ_MS, deadlineAt)).catch(() => null);
  return read === LATE ? null : read;
}

/** The counters are read first, so a rule written any later always shows as moved. */
export async function readRulesUnder(
  client: SupabaseClient, userId: string, asOf: Date,
): Promise<RulesReading> {
  const token = await tokenOrNull(client, userId);
  return { ...await readPolicyProfile(client, userId, asOf), asOf, token };
}

/** The stamp for foods judged under `reading`, or null when a counter moved since. */
export async function stampNow(
  client: SupabaseClient, userId: string,
  reading: Pick<RulesReading, "token" | "instances" | "asOf">, deadlineAt?: number,
): Promise<RulesStamp | null> {
  if (reading.token === null) return null;
  const after = await tokenOrNull(client, userId, deadlineAt);
  if (after === null || !sameRulesToken(reading.token, after)) return null;
  const boundary = nextRuleBoundary(reading.instances, reading.asOf);
  return boundary === undefined ? null : { ...after, ruleBoundaryAt: boundary?.toISOString() ?? null };
}

type JudgedFood = Pick<PlanFood, "name" | "foodRefId" | "catalogFoodRevisionId" | "verdict">;

/** Whether every food offered as allowed still is, by the pass a plan write runs. */
async function stillAllowed(
  userId: string, offered: readonly JudgedFood[], profile: PolicyProfile,
): Promise<boolean> {
  const foods = offered.filter((food) => food.verdict === "allowed");
  if (foods.length === 0) return true;
  const evidence = await loadSuggestionEvidence(userId, foods,
    { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) });
  return foods.every((food) => judgePlanFood(food, evidence, profile).verdict === "allowed");
}

/** A stamp for foods already offered: all of them judged again under rules read now, or null. */
export async function stampFoods(
  client: SupabaseClient, userId: string, offered: readonly JudgedFood[], asOf = new Date(),
): Promise<RulesStamp | null> {
  try {
    const reading = await readRulesUnder(client, userId, asOf);
    if (reading.token === null || !await stillAllowed(userId, offered, reading.profile)) return null;
    return await stampNow(client, userId, reading);
  } catch { return null; }
}

/** Whether the phone checks this action's foods again before it writes (plan-food-recheck.ts). */
export const needsStamp = (action: CoachAction): boolean =>
  PLAN_WRITE_KINDS.has(action.kind) || action.kind === "save_recipe";

export async function judgeUnderRules<T>(args: {
  client: SupabaseClient; userId: string; reading: RulesReading; now: () => number; deadlineAt: number;
  /** The final food judgement. Run again, under fresh rules, when a counter moved. */
  judge: (profile: PolicyProfile) => Promise<T>;
  /** Cards judged earlier in the turn, stamped with it. */
  cards: readonly ComposedMeal[];
}): Promise<{ value: T; rules: RulesStamp | null }> {
  const { client, userId, reading, judge, cards } = args;
  const deadlineAt = args.deadlineAt - RESERVE_MS;
  const value = await judge(reading.profile);
  const rules = await stampNow(client, userId, reading, deadlineAt);
  if (rules) return { value, rules };
  const again = await beforeDeadline(async () => {
    const fresh = await readRulesUnder(client, userId, new Date(args.now()));
    if (fresh.token === null) return null;
    const second = await judge(fresh.profile);
    const held = await stillAllowed(userId, cards.flatMap((card) => card.items), fresh.profile);
    return { value: second, rules: held ? await stampNow(client, userId, fresh) : null };
  }, deadlineAt).catch(() => null);
  return again === LATE || again === null ? { value, rules: null } : again;
}
