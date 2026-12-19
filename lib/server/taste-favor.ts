import type { SupabaseClient } from "@supabase/supabase-js";
import { dbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { universeEntry } from "@/lib/foods/universe/manifest";
import { HttpError } from "@/lib/server/auth";
import { readByIdBatches } from "@/lib/server/date-chunks";
import { readFamilySets, readMembershipRevisions, writeFavorFamilies, type FamilySets, type FavorWriter, type MembershipReader } from "@/lib/server/membership-revisions";
import { readRulesToken } from "@/lib/server/rules-clock";
import { computeTaste, DEFAULT_TASTE_PORTS, favorKeyRefs, tasteJudge, type FavorableKeys, type TastePorts } from "@/lib/server/taste-admission";
import type { TasteHistory } from "@/lib/server/taste-history";
import { loadCatalogNames, loadOwnFoods, loadRefs, select, uniqSorted } from "@/lib/server/taste-shared";

const FAVOR_KEY_MAX = 160;
export type FavorResponse = { favored: true; refs: number; skippedAvoid: number; rulesRevision: number };
export type FavorPorts = {
  taste: TastePorts; memberships: MembershipReader; familySets: FamilySets; write: FavorWriter;
  clock: (client: SupabaseClient, userId: string) => Promise<{ rulesVersion: number; evidenceVersion: number }>;
};
const DEFAULT_FAVOR_PORTS: FavorPorts = {
  taste: DEFAULT_TASTE_PORTS, memberships: readMembershipRevisions, familySets: readFamilySets,
  write: writeFavorFamilies, clock: readRulesToken,
};
type FamilyVerdict = "ok" | "eats" | "avoid" | "blocked";
type KeyPlan = {
  key: string; keyFamily: string | null; refs: string[]; refFamily: Map<string, string | null>;
  keyAvoided: boolean; families: Map<string, { refIds: string[]; verdict: FamilyVerdict }>; favorable: boolean;
};

export class RulesChangedError extends HttpError {
  constructor(public rulesVersion: number) {
    super(409, "rules_changed", "Your food rules or foods changed. Try again.");
  }
}

export function parseTasteKey(key: unknown): { kind: "u"; id: string } | { kind: "f"; family: string } | null {
  if (typeof key !== "string" || key.length > FAVOR_KEY_MAX) return null;
  if (key.startsWith("u:")) return universeEntry(key.slice(2)) ? { kind: "u", id: key.slice(2) } : null;
  if (key.startsWith("f:")) return key.slice(2) && baseFoodName(key.slice(2)) === key.slice(2) ? { kind: "f", family: key.slice(2) } : null;
  return null;
}

const keyFamily = (key: string): string | null => {
  const p = parseTasteKey(key);
  return p ? ((p.kind === "f" ? p.family : baseFoodName(dbFood(p.id)?.name ?? "")) || null) : null;
};
const unknownKey = () => new HttpError(404, "unknown_key", "That food is not in your eaten history.");
const nothingToFavor = () => new HttpError(422, "nothing_to_favor", "That food is on your Avoid list or blocked by your food rules.");

async function refFamilies(client: SupabaseClient, userId: string, refIds: string[]): Promise<Map<string, string | null>> {
  const refs = await loadRefs(client, "id", refIds);
  const own = await loadOwnFoods(client, userId, "id", refs.flatMap((r) => r.kind === "user" && r.user_food_id ? [r.user_food_id] : []), true);
  const catalog = await loadCatalogNames(client, refs.flatMap((r) => r.kind === "catalog" && r.catalog_food_id !== null ? [Number(r.catalog_food_id)] : []));
  const ownName = new Map(own.map((r) => [r.id, r.name])), catalogName = new Map(catalog.map((r) => [Number(r.catalog_food_id), r.description]));
  const out = new Map<string, string | null>(refIds.map((id) => [id, null]));
  for (const r of refs) {
    const name = r.kind === "user" ? ownName.get(r.user_food_id ?? "")
      : r.kind === "catalog" && r.catalog_food_id !== null ? catalogName.get(Number(r.catalog_food_id)) : undefined;
    out.set(r.id, (name ? baseFoodName(name) : "") || null);
  }
  return out;
}

async function favoredRefs(client: SupabaseClient, userId: string, refIds: string[]): Promise<Set<string>> {
  const rows = await readByIdBatches(uniqSorted(refIds), (b) => select<{ food_ref_id: string }>(
    client.from("user_food_prefs").select("food_ref_id").eq("user_id", userId).eq("status", "eats").in("food_ref_id", b)));
  return new Set(rows.map((r) => r.food_ref_id));
}

/** Shared plan for both GET taste `favorable` and POST favor writes under one read of rules, Avoid, marks and sets. */
async function planFavor(
  client: SupabaseClient, userId: string, history: TasteHistory, keys: string[], ports: FavorPorts, now: Date,
): Promise<{ plans: Map<string, KeyPlan>; rulesRevision: number }> {
  const refsByKey = new Map(keys.map((k) => [k, favorKeyRefs(history, k)])), allRefs = uniqSorted([...refsByKey.values()].flat());
  const refFamily = await refFamilies(client, userId, allRefs);
  const families = uniqSorted([...refFamily.values()].filter((f): f is string => f !== null));
  const sets = families.length ? await ports.familySets(userId, families) : new Map<string, string[]>();
  const judge = await tasteJudge(client, userId, history, uniqSorted([...allRefs, ...[...sets.values()].flat()]), now, ports.taste);
  if (!judge.evidenceReady) throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.");
  const keyFamilies = keys.map(keyFamily).filter((f): f is string => f !== null);
  const marks = await ports.memberships(userId, [...new Set([...families, ...keyFamilies])]);
  const eatsRefs = await favoredRefs(client, userId,
    families.filter((f) => marks.get(f)?.status === "eats").flatMap((f) => sets.get(f) ?? []));
  const avoidedName = (f: string) => judge.avoidFamilies.has(f) || marks.get(f)?.status === "avoid";
  const verdicts = new Map(families.map((f) => {
    const set = sets.get(f) ?? [];
    // A ref minted after a Favor has no pref, so requiring every member keeps the family re-favorable.
    const verdict: FamilyVerdict = avoidedName(f) || set.some(judge.refAvoided) ? "avoid"
      : set.length === 0 || !set.every(judge.refAllowed) ? "blocked"
        : marks.get(f)?.status === "eats" && set.every((ref) => eatsRefs.has(ref)) ? "eats" : "ok";
    return [f, { refIds: set, verdict }];
  }));
  const plans = new Map<string, KeyPlan>();
  for (const key of keys) {
    const refs = refsByKey.get(key) ?? [], own = keyFamily(key);
    const keyAvoided = !judge.familyOk(key) || (own !== null && avoidedName(own));
    const mine = new Map([...new Set(refs.map((r) => refFamily.get(r) ?? null))]
      .flatMap((f) => f !== null && verdicts.has(f) ? [[f, verdicts.get(f)!] as const] : []));
    const favorable = !keyAvoided && [...mine.values()].some(({ verdict }) => verdict === "ok" || verdict === "eats");
    plans.set(key, { key, keyFamily: own, refs, refFamily, keyAvoided, families: mine, favorable });
  }
  return { plans, rulesRevision: judge.rulesRevision };
}

export function favorableResolver(
  client: SupabaseClient, userId: string, ports: FavorPorts = DEFAULT_FAVOR_PORTS, now: Date = new Date(),
): FavorableKeys {
  return async (history, keys) => {
    const withRefs = keys.filter((k) => favorKeyRefs(history, k).length > 0);
    if (!withRefs.length) return new Set();
    const { plans } = await planFavor(client, userId, history, withRefs, ports, now);
    return new Set([...plans.values()].filter((p) => p.favorable).map((p) => p.key));
  };
}

export async function favorTasteKey(
  client: SupabaseClient, userId: string, key: unknown, today: string,
  ports: FavorPorts = DEFAULT_FAVOR_PORTS, now: Date = new Date(),
): Promise<FavorResponse> {
  if (!parseTasteKey(key)) throw unknownKey();
  const identity = key as string;
  // Capture versions before every taste/policy read; favor_food_families re-checks them under lock.
  const token = await ports.clock(client, userId);
  const { history, response } = await computeTaste(client, userId, today, ports.taste, now);
  if (!response.items.some((i) => i.key === identity) || !favorKeyRefs(history, identity).length) throw unknownKey();
  const { plans, rulesRevision } = await planFavor(client, userId, history, [identity], ports, now);
  const plan = plans.get(identity)!;
  const skippedAvoid = plan.keyAvoided ? plan.refs.length
    : plan.refs.filter((r) => plan.families.get(plan.refFamily.get(r) ?? "")?.verdict === "avoid").length;
  const candidates = plan.keyAvoided ? [] : [...plan.families].filter(([, f]) => f.verdict === "ok" || f.verdict === "eats");
  if (!candidates.length) throw nothingToFavor();
  const outcome = await ports.write(userId, {
    keyFamily: plan.keyFamily, families: candidates.map(([name_norm, f]) => ({ name_norm, ref_ids: f.refIds })),
    allowed: uniqSorted(candidates.flatMap(([, f]) => f.refIds)),
    rulesVersion: token.rulesVersion, evidenceVersion: token.evidenceVersion,
  });
  if (outcome.status === "ok") {
    const favored = new Set(outcome.favored);
    return { favored: true, refs: plan.refs.filter((r) => favored.has(plan.refFamily.get(r) ?? "")).length, skippedAvoid, rulesRevision };
  }
  if (outcome.status === "avoid") throw nothingToFavor();
  if (outcome.status === "rules_changed") throw new RulesChangedError(outcome.rulesVersion);
  throw new RulesChangedError((await ports.clock(client, userId)).rulesVersion);
}
