import "server-only";
// Service-role reads/write for Favor only; always scoped to the session user id (tests/tenancy/admin-favor.test.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/server/admin";
import { readByIdBatches } from "@/lib/server/date-chunks";
import { select, toErr, uniqSorted } from "@/lib/server/taste-shared";

export type MembershipMark = { name_norm: string; status: "eats" | "avoid" | null; rev: number };
export type MembershipReader = (userId: string, names: string[]) => Promise<Map<string, MembershipMark>>;
export type FamilySets = (userId: string, families: string[]) => Promise<Map<string, string[]>>;
export type FavorWrite = {
  keyFamily: string | null; families: { name_norm: string; ref_ids: string[] }[];
  allowed: string[]; rulesVersion: number; evidenceVersion: number;
};
export type FavorOutcome =
  | { status: "ok"; favored: string[]; written: string[] }
  | { status: "rules_changed"; rulesVersion: number }
  | { status: "set_changed" | "avoid" | "not_allowed"; family: string };
export type FavorWriter = (userId: string, write: FavorWrite) => Promise<FavorOutcome>;

const FAMILY_BATCH = 20;
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

export function membershipReader(client: () => SupabaseClient): MembershipReader {
  return async (userId, names) => {
    const rows = await readByIdBatches([...new Set(names)], (b) => select<{ name_norm: string; status: string | null; rev: unknown }>(
      client().from("food_membership_revisions").select("name_norm,status,rev").eq("user_id", userId).in("name_norm", b)));
    const out = new Map<string, MembershipMark>();
    for (const row of rows) {
      const rev = Number(row.rev);
      if (!Number.isSafeInteger(rev) || rev < 0) throw new Error("malformed food membership revision");
      out.set(row.name_norm, { name_norm: row.name_norm, status: row.status === "eats" || row.status === "avoid" ? row.status : null, rev });
    }
    return out;
  };
}
export const readMembershipRevisions: MembershipReader = membershipReader(adminClient);
export const readFamilySets: FamilySets = async (userId, families) => {
  const out = new Map<string, string[]>(), names = uniqSorted(families);
  for (let i = 0; i < names.length; i += FAMILY_BATCH) {
    const { data, error } = await adminClient().rpc("favor_family_sets", { p_user: userId, p_families: names.slice(i, i + FAMILY_BATCH) });
    if (error) throw toErr(error);
    for (const row of (Array.isArray(data) ? data : []) as { name?: unknown; ref_ids?: unknown }[]) {
      if (typeof row.name !== "string" || !isStrArr(row.ref_ids)) throw new Error("malformed family set");
      out.set(row.name, [...row.ref_ids].sort());
    }
  }
  return out;
};
export const writeFavorFamilies: FavorWriter = async (userId, write) => {
  const { data, error } = await adminClient().rpc("favor_food_families", {
    p_user: userId, p_key_family: write.keyFamily, p_families: write.families, p_allowed: write.allowed,
    p_rules_rev: write.rulesVersion, p_evidence_rev: write.evidenceVersion,
  });
  if (error) throw toErr(error);
  const row = (data ?? {}) as Record<string, unknown>;
  if (row.status === "ok" && isStrArr(row.favored) && isStrArr(row.written)) return { status: "ok", favored: row.favored, written: row.written };
  if (row.status === "rules_changed") return { status: "rules_changed", rulesVersion: Number(row.rules_rev) };
  if ((row.status === "set_changed" || row.status === "avoid" || row.status === "not_allowed") && typeof row.family === "string") {
    return { status: row.status, family: row.family };
  }
  throw new Error("malformed favor result");
};
