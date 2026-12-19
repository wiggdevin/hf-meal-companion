// Phase 18 W2c: read-only per-account impact report for removing Jev from diet/religious/profile rules.
import { hash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { suggestionFoodIdentity, suggestionPolicyEvidence } from "@/lib/coach/suggest-verdict";
import { evaluatePolicy, type ConstraintProfile } from "@/lib/policy/constraints";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import { fetchAllChunked, fetchAllRows } from "@/lib/server/paged-read";
import { legacyVerdict } from "@/scripts/diet-rule-jev-impact-legacy";
import { runCli } from "./_root-a-cli";

const BUILDER_REFUSED = new Set(["insert", "update", "upsert", "delete", "rpc"]);
const BLOCKED = new Set(["rpc", "storage", "functions", "channel", "realtime", "removeChannel", "removeAllChannels", "auth", "schema"]);
const refuse = (what: string): never => { throw new Error(`diet-rule-jev-impact is read-only: ${what} is refused`); };
export const assertReportArgs = (argv: readonly string[]): void => {
  if (argv.length) throw new Error(`diet-rule-jev-impact is a read-only report and takes no arguments (got ${argv.join(" ")})`);
};
function readOnlyBuilder<T extends object>(builder: T, table: string): T {
  return new Proxy(builder, {
    get(inner, method, receiver) {
      if (typeof method === "string" && BUILDER_REFUSED.has(method)) refuse(`${table}.${method}`);
      const val = Reflect.get(inner, method, receiver);
      if (typeof val !== "function") return val;
      if (method === "then" || method === "catch" || method === "finally") return val.bind(inner);
      return (...args: unknown[]) => {
        const res = val.apply(inner, args);
        return res !== null && typeof res === "object" ? readOnlyBuilder(res, table) : res;
      };
    },
  });
}
export const readOnlyClient = (client: SupabaseClient): SupabaseClient => new Proxy(client, {
  get(target, prop, receiver) {
    if (typeof prop === "string" && BLOCKED.has(prop)) refuse(`client.${prop}`);
    return prop === "from" ? (t: string) => readOnlyBuilder(target.from(t), t) : Reflect.get(target, prop, receiver);
  },
});
export const accountLabel = (userId: string): string => hash("sha256", userId, "hex").slice(0, 12);
export type EatsItem = { foodRefId: string; catalogFoodRevisionId: number | null };
export type AccountImpact = {
  account: string; eatsFoods: number; favoredFoods: number; unresolved: number; preferenceFlags: number;
  hardRules: number; allowedBefore: number; allowedAfter: number; allowedToUnverified: number;
  favoredAllowedToUnverified: number; allowedToBlocked: number; blockedToUnverified: number;
  unverifiedToAllowed: number; blockedToAllowed: number; evidenceUnavailable: boolean;
};
const MOVES: Record<string, keyof AccountImpact> = {
  "allowed->unverified": "allowedToUnverified", "allowed->blocked": "allowedToBlocked",
  "blocked->unverified": "blockedToUnverified", "unverified->allowed": "unverifiedToAllowed", "blocked->allowed": "blockedToAllowed",
};
export function accountImpact(input: {
  userId: string; items: readonly EatsItem[]; unresolved: number; favored: ReadonlySet<string>;
  profile: ConstraintProfile; evidence: SuggestionEvidence;
}): AccountImpact {
  const c: AccountImpact = {
    account: accountLabel(input.userId), eatsFoods: input.items.length + input.unresolved, favoredFoods: input.favored.size,
    unresolved: input.unresolved, preferenceFlags: input.evidence.preferenceFlags.length,
    hardRules: input.profile.profileRules?.items.length ?? 0, allowedBefore: 0, allowedAfter: 0,
    allowedToUnverified: 0, favoredAllowedToUnverified: 0, allowedToBlocked: 0, blockedToUnverified: 0,
    unverifiedToAllowed: 0, blockedToAllowed: 0, evidenceUnavailable: input.evidence.status !== "ready",
  };
  if (c.evidenceUnavailable) return c;
  for (const item of input.items) {
    const e = suggestionPolicyEvidence(item.foodRefId, input.evidence.byIdentity[suggestionFoodIdentity(item)],
      input.evidence.preferenceFlags, input.profile);
    const [before, after] = [legacyVerdict(input.profile, e), evaluatePolicy(input.profile, e).verdict];
    if (before === "allowed") c.allowedBefore += 1;
    if (after === "allowed") c.allowedAfter += 1;
    const key = MOVES[`${before}->${after}`];
    if (key) (c[key] as number) += 1;
    if (key === "allowedToUnverified" && input.favored.has(item.foodRefId)) c.favoredAllowedToUnverified += 1;
  }
  return c;
}
const SUMMED = ["eatsFoods", "favoredFoods", "unresolved", "allowedBefore", "allowedAfter", "allowedToUnverified",
  "favoredAllowedToUnverified", "allowedToBlocked", "blockedToUnverified", "unverifiedToAllowed", "blockedToAllowed"] as const;
export const impactTotals = (rows: readonly AccountImpact[]) => ({
  accounts: rows.length, accountsLosingAllowedFoods: rows.filter((r) => r.allowedToUnverified > 0).length,
  accountsEvidenceUnavailable: rows.filter((r) => r.evidenceUnavailable).length,
  ...Object.fromEntries(SUMMED.map((k) => [k, rows.reduce((s, r) => s + r[k], 0)])) as Record<(typeof SUMMED)[number], number>,
});
export type ImpactPorts = {
  accounts: () => Promise<string[]>; eatsItems: (userId: string) => Promise<{ items: EatsItem[]; unresolved: number }>;
  favored: (userId: string) => Promise<Set<string>>; profile: (userId: string) => Promise<ConstraintProfile>;
  evidence: (userId: string, items: readonly EatsItem[], profile: ConstraintProfile) => Promise<SuggestionEvidence>;
};
export async function runReport(ports: ImpactPorts, print: (line: string) => void): Promise<void> {
  const rows: AccountImpact[] = [];
  for (const userId of await ports.accounts()) {
    const [{ items, unresolved }, favored, profile] = await Promise.all([
      ports.eatsItems(userId), ports.favored(userId), ports.profile(userId)]);
    if (!items.length && !unresolved) continue;
    const evidence = await ports.evidence(userId, items, profile);
    const eatsRefs = new Set(items.map((i) => i.foodRefId));
    const row = accountImpact({ userId, items, unresolved, profile, evidence,
      favored: new Set([...favored].filter((id) => eatsRefs.has(id))) });
    rows.push(row);
    print(JSON.stringify(row));
  }
  print(JSON.stringify({ totals: impactTotals(rows) }));
}
type RefRow = { id: string; kind: string; catalog_food_id: number | null; user_food_id: string | null;
  user_foods: { id: string; user_id: string } | { id: string; user_id: string }[] | null };
export function databasePorts(client: SupabaseClient): ImpactPorts {
  const db = readOnlyClient(client);
  return {
    accounts: async () => [...new Set((await fetchAllRows<{ user_id: string }>((f, t) =>
      db.from("user_settings").select("user_id").order("user_id").range(f, t))).map((r) => r.user_id))],
    eatsItems: async (userId) => {
      const prefs = await fetchAllRows<{ food_ref_id: string }>((f, t) => db.from("user_food_prefs")
        .select("food_ref_id").eq("user_id", userId).eq("status", "eats").order("food_ref_id").range(f, t));
      const refIds = [...new Set(prefs.map((r) => r.food_ref_id))];
      const refs = await fetchAllChunked<string, RefRow>(refIds, (b, f, t) => db.from("food_refs")
        .select("id,kind,catalog_food_id,user_food_id,user_foods(id,user_id)").in("id", b).order("id").range(f, t));
      const catIds = [...new Set(refs.filter((r) => r.kind === "catalog").map((r) => r.catalog_food_id)
        .filter((id): id is number => id !== null))];
      const revs = await fetchAllChunked<number, { id: number; catalog_food_id: number }>(catIds, (b, f, t) =>
        db.from("catalog_food_revisions").select("id,catalog_food_id")
          .in("catalog_food_id", b).eq("is_active", true).order("id").range(f, t));
      const active = new Map(revs.map((r) => [r.catalog_food_id, r.id]));
      const items = refs.flatMap((ref): EatsItem[] => {
        const own = Array.isArray(ref.user_foods) ? ref.user_foods[0] : ref.user_foods;
        if (ref.kind === "user") return own?.user_id === userId && own.id === ref.user_food_id
          ? [{ foodRefId: ref.id, catalogFoodRevisionId: null }] : [];
        const rev = ref.catalog_food_id === null ? undefined : active.get(ref.catalog_food_id);
        return rev === undefined ? [] : [{ foodRefId: ref.id, catalogFoodRevisionId: rev }];
      });
      return { items, unresolved: refIds.length - items.length };
    },
    favored: async (userId) => new Set((await fetchAllRows<{ food_ref_id: string }>((f, t) =>
      db.from("favorites_foods").select("food_ref_id").eq("user_id", userId).is("deleted_at", null)
        .order("food_ref_id").range(f, t))).map((r) => r.food_ref_id)),
    profile: async (userId) => (await (await import("@/lib/server/policy-profile")).readPolicyProfile(db, userId, new Date())).profile,
    evidence: async (userId, items, profile) => (await import("@/lib/coach/suggest-policy"))
      .loadSuggestionEvidence(userId, items, { needsNoCook: false, client: db, facets: profileRuleFacets(profile.profileRules) }),
  };
}
export async function main(argv: string[]): Promise<void> {
  assertReportArgs(argv);
  await runReport(databasePorts((await import("@/lib/server/admin")).adminClient()), (line) => console.log(line));
}
runCli(import.meta.url, main);
