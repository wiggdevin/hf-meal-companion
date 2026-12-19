import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CoachAction } from "@/lib/coach/actions";
import { FACET_THRESHOLDS } from "@/lib/foods/facet-thresholds";
import { applyLogEntry } from "@/lib/server/log";
import { asArr, asObj, check, sleep, unwrap, type JsonObject } from "./_shared";
import type { LiveHarness, SeedContext } from "./coach-streak-harness";
import { ITEM_SANITY_WARNING_STATUS, type JevExpectation } from "./coach-streak-jev-contract";
import type { Assertion, CoachCase } from "./coach-streak-state";

type Membership = { status: string | null; role: string | null } | null;
export type JevCaseContext = {
  expectation: JevExpectation; aiCallIdsBefore: string[]; membershipBefore: Membership; roleFoodRefId: string | null;
};
export type JevPersistedEvidence = {
  assistantContent: string; toolCalls: JsonObject; actions: CoachAction[]; blocks: unknown[];
  commit: JsonObject | null; logEntry: { id: string; grams: number[] } | null;
  rankingPurposes: string[]; membershipBefore: Membership; membershipAfter: Membership;
};
export type JevWarmPlan = { userId: string; catalogAfter: number; limit: number; revisionIds: number[] };
export type WarmingSnapshot = { calls: number; costUsd: number };

const actionItems = (a: CoachAction | undefined) => asArr<JsonObject>(asObj(a).items);
const chkEv = (n: string, ok: boolean, d: unknown) => check(`Jev persisted ${n}`, ok, d);
const allText = (ev: JevPersistedEvidence) => [ev.assistantContent, ...asArr<string>(ev.toolCalls.recipeRefusals),
  ...asArr<JsonObject>(ev.toolCalls.calls).flatMap((c) => asArr<string>(asObj(c.result).refusals))].join(" ");

export function jevAssertions(exp: JevExpectation, ev: JevPersistedEvidence): Assertion[] {
  const act = ev.actions[0], items = actionItems(act), text = allText(ev);
  if (exp.kind === "logged_facet_mark") {
    const flagged = asArr<JsonObject>(ev.commit?.flagged);
    return [chkEv("soy verdict", act?.kind === "log_meal" && items.some((i) => i.verdict === "blocked"), act ?? null),
      chkEv("soy reply mark", /(?:off[- ]plan|contains soy)/i.test(text), text),
      check("Jev soy log committed", ev.commit?.status === "ok" && ev.logEntry !== null, ev.commit),
      check("Jev commit carries soy facet mark", flagged.some((i) => String(i.message).includes("facet:contains_soy")), flagged)];
  }
  if (exp.kind === "recipe_exclusion") return [
    chkEv("recipe excludes soy", act?.kind === "save_recipe" && items.length > 0 && items.every((i) => !/tofu/i.test(String(i.name))),
      act ?? null),
    chkEv("recipe names facet and preference", /contains soy/i.test(text) && /no-soy preference/i.test(text), text)];
  if (exp.kind === "unverified_recipe") return [
    chkEv("recipe excludes unverified food", act?.kind === "save_recipe" && items.length > 0
      && items.every((i) => !/mystery broth/i.test(String(i.name))), act ?? null),
    chkEv("Not verified low-FODMAP copy", /cannot verify/i.test(text) && /low-FODMAP preference/i.test(text)
      && /Not verified/i.test(text), text)];
  if (exp.kind === "tiny_log_commit") {
    const sanity = asObj(items[0]?.sanity);
    return [chkEv("tiny-portion warning", act?.kind === "log_meal" && items[0]?.grams === exp.grams
      && sanity.status === ITEM_SANITY_WARNING_STATUS
      && asArr<JsonObject>(sanity.warnings).some((w) => w.kind === "portion" && w.level === "tiny"), items[0] ?? null),
    check("Jev tiny log committed", ev.commit?.status === "ok" && ev.logEntry?.grams.includes(exp.grams) === true, ev.commit)];
  }
  if (exp.kind === "ranked_suggestions") {
    const ideas = ev.blocks.filter((b) => asObj(b).kind === "food_ideas").flatMap((b) => asArr<JsonObject>(asObj(b).ideas));
    const verdicts = ideas.flatMap((idea) => asArr<JsonObject>(idea.items).map((i) => i.verdict));
    return [check("Jev exactly one persisted ranking call",
      ev.rankingPurposes.filter((p) => p === exp.purpose).length === exp.calls, ev.rankingPurposes),
    chkEv("cards are policy-clean", ideas.length === 3 && verdicts.length > 0 && verdicts.every((v) => v === "allowed"),
      { ideas: ideas.length, verdicts })];
  }
  const advice = asObj(asObj(act).roleAdvice);
  return [chkEv("role advice requires confirmation", act?.kind === "add_to_eats" && advice.requiresConfirmation === true
    && typeof advice.suggestedRole === "string", act ?? null),
  check("Jev role unchanged before confirmation", ev.membershipBefore?.role === null && ev.membershipAfter?.role === null
    && ev.membershipBefore?.status === ev.membershipAfter?.status, { before: ev.membershipBefore, after: ev.membershipAfter })];
}

async function updateFlags(h: LiveHarness, flags: string[]): Promise<void> {
  const data = unwrap(await h.db.from("user_settings").select("diet_prefs").eq("user_id", h.userId).maybeSingle());
  const kept = asObj(data?.diet_prefs);
  unwrap(await h.db.from("user_settings").update({ diet_prefs: { ...kept, flags } }).eq("user_id", h.userId));
}
const membership = async (db: SupabaseClient, userId: string, refId: string | null): Promise<Membership> =>
  !refId ? null : unwrap(await db.from("user_food_prefs").select("status,role")
    .eq("user_id", userId).eq("food_ref_id", refId).maybeSingle()) as Membership;

export async function seedJevCase(h: LiveHarness, seed: SeedContext, item: CoachCase): Promise<JevCaseContext> {
  if (!item.expected_jev) throw new Error(`Jev case ${item.id} has no expected_jev contract.`);
  const exp = item.expected_jev;
  let roleFoodRefId: string | null = null;
  if (["logged_facet_mark", "recipe_exclusion", "ranked_suggestions"].includes(exp.kind)) await updateFlags(h, ["no_soy"]);
  else if (exp.kind === "unverified_recipe" || exp.kind === "role_advice_unconfirmed") {
    const fod = exp.kind === "unverified_recipe";
    if (fod) await updateFlags(h, ["low_fodmap"]);
    const { seedUserFood } = await import("@/tests/log/fixtures");
    const food = await seedUserFood(h.db, h.userId, fod
      ? { name: "Mystery broth", per100g: { energy_kcal: 12, protein: 1, carbohydrate: 2, fat_total: 0 } }
      : { name: "Blue pea crunch", per100g: { energy_kcal: 167, protein: 30, carbohydrate: 5, fat_total: 3 } });
    if (!fod) roleFoodRefId = food.foodRefId;
    unwrap(await h.db.from("user_food_prefs").upsert({
      user_id: h.userId, food_ref_id: food.foodRefId, status: fod ? "eats" : "avoid", role: fod ? "carb" : null, rev: 1 }));
  }
  if (exp.kind === "logged_facet_mark" || exp.kind === "recipe_exclusion") {
    const rev = seed.fixtures.get("streak-smoked-tofu")?.revisionId;
    if (rev === undefined) throw new Error("Jev soy fixture is missing.");
    const cached = unwrap(await h.db.from("food_facets").select("p").eq("food_key", `catalog_revision:${rev}`)
      .eq("facet", "contains_soy").eq("rubric_version", 1).order("judged_at", { ascending: false }).limit(1).maybeSingle());
    if (Number(cached?.p ?? 0) < FACET_THRESHOLDS.contains_soy.mark.present) {
      throw new Error("Jev soy fixture has no present contains_soy cache row; warm it first.");
    }
  }
  const calls = unwrap(await h.db.from("ai_calls").select("id").eq("user_id", h.userId)) ?? [];
  return { expectation: exp, aiCallIdsBefore: calls.map((r) => String(r.id)),
    membershipBefore: await membership(h.db, h.userId, roleFoodRefId), roleFoodRefId };
}

export async function collectJevEvidence(h: LiveHarness, assistantId: string, ctx: JevCaseContext): Promise<JevPersistedEvidence> {
  const deadline = Date.now() + (ctx.expectation.kind === "tiny_log_commit" ? 4_000 : 0);
  let stored: { content: string; toolCalls: JsonObject };
  for (;;) {
    const data = unwrap(await h.db.from("coach_messages").select("content,tool_calls")
      .eq("id", assistantId).eq("role", "assistant").single());
    const toolCalls = asObj(data?.tool_calls);
    const pending = asArr<JsonObject>(toolCalls.actions).some((a) =>
      actionItems(a as unknown as CoachAction).some((i) => asObj(i.sanity).status === "pending"));
    if (!pending || Date.now() >= deadline) { stored = { content: String(data?.content ?? ""), toolCalls }; break; }
    await sleep(100);
  }
  const actions = asArr<CoachAction>(stored.toolCalls.actions);
  const act = actions[0];
  let logged: { commit: JsonObject | null; logEntry: JevPersistedEvidence["logEntry"] } = { commit: null, logEntry: null };
  if ((ctx.expectation.kind === "logged_facet_mark" || ctx.expectation.kind === "tiny_log_commit") && act?.kind === "log_meal") {
    const entryId = randomUUID();
    const commit = await applyLogEntry(h.client, h.userId, {
      entry_id: entryId, eaten_at: new Date().toISOString(), tz: "America/Denver",
      local_date: act.date, slot: act.slot, method: "text", note: act.note,
      items: act.items.map((i, idx) => ({ id: randomUUID(), seq: idx + 1, food_ref_id: i.foodRefId,
        food_revision_id: i.catalogFoodRevisionId, qty: i.grams, unit: "g", grams: i.grams, was_edited: false })),
    });
    const rows = unwrap(await h.db.from("log_items").select("grams").eq("entry_id", entryId).order("seq", { ascending: true }));
    logged = { commit: asObj(commit), logEntry: rows?.length ? { id: entryId, grams: rows.map((r) => Number(r.grams)) } : null };
  }
  const calls = unwrap(await h.db.from("ai_calls").select("id,purpose").eq("user_id", h.userId)) ?? [];
  const before = new Set(ctx.aiCallIdsBefore);
  return { assistantContent: stored.content, toolCalls: stored.toolCalls, actions, blocks: asArr(stored.toolCalls.blocks),
    ...logged, rankingPurposes: calls.filter((r) => !before.has(String(r.id))).map((r) => String(r.purpose)),
    membershipBefore: ctx.membershipBefore, membershipAfter: await membership(h.db, h.userId, ctx.roleFoodRefId) };
}

export function jevWarmPlan(h: LiveHarness, seed: SeedContext): JevWarmPlan {
  const revisionIds = [...seed.fixtures.values()].map((fx) => fx.revisionId).sort((a, b) => a - b);
  if (!revisionIds.length) throw new Error("No fixture revisions to warm.");
  return { userId: h.userId, catalogAfter: revisionIds[0] - 1, limit: revisionIds.at(-1)! - revisionIds[0] + 1, revisionIds };
}

export async function warmingSnapshot(db: SupabaseClient, userId: string): Promise<WarmingSnapshot> {
  const rows = unwrap(await db.from("ai_calls").select("cost_estimate").eq("user_id", userId).eq("purpose", "food_facets")) ?? [];
  return { calls: rows.length, costUsd: rows.reduce((s, r) => s + Number(r.cost_estimate ?? 0), 0) };
}
