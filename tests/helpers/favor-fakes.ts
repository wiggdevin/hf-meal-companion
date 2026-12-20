/** Phase 18 D6 Favor doubles modelling `favor_family_sets` and `favor_food_families` in memory. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { baseFoodName } from "@/lib/foods/base-name";
import { membershipReader, type FavorOutcome, type FavorWrite } from "@/lib/server/membership-revisions";
import type { TastePorts } from "@/lib/server/taste-admission";
import type { FavorPorts } from "@/lib/server/taste-favor";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
export type FavorCall = { userId: string; write: FavorWrite };
const findPref = (t: Record<string, Row[]>, u: string, id: unknown) =>
  t.user_food_prefs.find((p) => p.user_id === u && p.food_ref_id === id);
const findMark = (t: Record<string, Row[]>, u: string, fam: string) =>
  t.food_membership_revisions.find((m) => m.user_id === u && m.name_norm === fam);
function familyOfRef(t: Record<string, Row[]>, u: string, refId: unknown): string | null {
  const ref = t.food_refs.find((r) => r.id === refId);
  if (!ref) return null;
  const name = ref.kind === "user"
    ? t.user_foods.find((f) => f.id === ref.user_food_id && f.user_id === u && !f.deleted_at)?.name
    : t.catalog_food_revisions.find((rev) => rev.catalog_food_id === ref.catalog_food_id && rev.is_active)?.description;
  return typeof name === "string" ? baseFoodName(name) || null : null;
}
export function familyRefs(t: Record<string, Row[]>, u: string, family: string): string[] {
  const own = t.food_refs.filter((r) => r.kind === "user" && t.user_foods.some((f) =>
    f.id === r.user_food_id && f.user_id === u && !f.deleted_at
    && baseFoodName(String(f.name)) === family)).map((r) => String(r.id)).sort();
  const used = (id: unknown) => String(findPref(t, u, id)?.updated_at ?? "");
  const catalog = t.food_refs.filter((r) => r.kind === "catalog" && t.catalog_food_revisions.some((rev) =>
    rev.catalog_food_id === r.catalog_food_id && rev.is_active && baseFoodName(String(rev.description)) === family))
    .sort((a, b) => used(b.id).localeCompare(used(a.id)) || String(a.id).localeCompare(String(b.id)))
    .slice(0, Math.max(50 - own.length, 0)).map((r) => String(r.id));
  return [...own, ...catalog].sort();
}
export const clockOf = (t: Record<string, Row[]>, u: string): number =>
  Number(t.account_rules_clock.find((r) => r.user_id === u)?.rules_rev ?? 0);
export function bumpClock(t: Record<string, Row[]>, u: string): void {
  const row = t.account_rules_clock.find((r) => r.user_id === u);
  if (row) row.rules_rev = Number(row.rules_rev) + 1; else t.account_rules_clock.push({ user_id: u, rules_rev: 1 });
}
const familyAvoided = (t: Record<string, Row[]>, u: string, fam: string) => findMark(t, u, fam)?.status === "avoid"
  || t.user_food_prefs.some((p) => p.user_id === u && p.status === "avoid" && familyOfRef(t, u, p.food_ref_id) === fam);
export function favorFamilies(t: Record<string, Row[]>, u: string, write: FavorWrite): FavorOutcome {
  const rules = clockOf(t, u);
  if (rules !== write.rulesVersion || Number(t.evidence_clock[0].evidence_rev) !== write.evidenceVersion) {
    return { status: "rules_changed", rulesVersion: rules };
  }
  if (write.keyFamily && familyAvoided(t, u, write.keyFamily)) return { status: "avoid", family: write.keyFamily };
  const [toWrite, toFill]: { family: string; refIds: string[] }[][] = [[], []];
  const favored: string[] = [];
  for (const { name_norm: family, ref_ids: refIds } of [...write.families].sort((a, b) => a.name_norm.localeCompare(b.name_norm))) {
    const current = familyRefs(t, u, family);
    if (!current.length || current.join() !== [...refIds].sort().join()) return { status: "set_changed", family };
    if (familyAvoided(t, u, family) || t.user_food_prefs.some((p) =>
      p.user_id === u && p.status === "avoid" && current.includes(String(p.food_ref_id)))) return { status: "avoid", family };
    if (current.some((id) => !write.allowed.includes(id))) return { status: "not_allowed", family };
    const mark = findMark(t, u, family);
    const missing = current.filter((id) => findPref(t, u, id)?.status !== "eats");
    if (mark?.status === "eats" && !missing.length) favored.push(family); // W029: every ref must carry eats
    else (mark?.status === "eats" ? toFill : toWrite).push({ family, refIds: mark?.status === "eats" ? missing : current });
  }
  const setEats = (id: string) => {
    const p = findPref(t, u, id);
    if (p) p.status = "eats"; else t.user_food_prefs.push({ user_id: u, food_ref_id: id, status: "eats" });
  };
  for (const { family, refIds } of toFill) { refIds.forEach(setEats); favored.push(family); }
  for (const { family, refIds } of toWrite) {
    let mark = findMark(t, u, family);
    if (!mark) t.food_membership_revisions.push(mark = { user_id: u, name_norm: family, rev: 0 });
    Object.assign(mark, { status: "eats", rev: Number(mark.rev) + 1, favor_rev: Number(mark.rev) + 1 });
    refIds.forEach(setEats); favored.push(family);
  }
  if (toWrite.length || toFill.length) bumpClock(t, u);
  return { status: "ok", favored, written: [...toWrite, ...toFill].map(({ family }) => family) };
}
/** Session client returning no `food_membership_revisions` rows. */
export function sessionClient(tables: Record<string, Row[]>): SupabaseClient {
  const [fake, hidden] = [fakeDb(tables).client, fakeDb({ food_membership_revisions: [] }).client];
  const from = fake.from.bind(fake);
  (fake as unknown as { from: unknown }).from = (t: string) => (t === "food_membership_revisions" ? hidden.from(t) : from(t));
  return fake;
}
export function favorPorts(t: Record<string, Row[]>, taste: TastePorts): FavorPorts & { calls: FavorCall[] } {
  t.food_membership_revisions ??= []; t.account_rules_clock ??= []; t.evidence_clock ??= [{ id: 1, evidence_rev: 500 }];
  const calls: FavorCall[] = [];
  return { calls, taste, memberships: membershipReader(() => fakeDb(t).client),
    familySets: async (u, fams) => new Map(fams.map((f) => [f, familyRefs(t, u, f)])),
    write: async (u, w) => { calls.push({ userId: u, write: w }); return favorFamilies(t, u, w); },
    clock: async (_c, u) => ({ rulesVersion: clockOf(t, u), evidenceVersion: Number(t.evidence_clock[0].evidence_rev) }) };
}
