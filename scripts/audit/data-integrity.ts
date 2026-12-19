/** L1 production data-integrity sweep. Production is always read-only. */
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeFoodName } from "@/lib/foods/normalize";
import { uuidV5 } from "@/lib/foods/uuid5";
import { toCanonical } from "@/lib/health/units";
import { TARGET_FORMULA_NAME, deriveTargetRevision } from "@/lib/profile/derive";
import { isProfileComplete } from "@/lib/profile/energy";
import { adminClient } from "@/lib/server/admin";
import { writeDerivedTargets } from "@/lib/server/targets";
import type { Macros, Settings, TargetRevision } from "@/lib/types";
import { contradictions, fixContradictions } from "@/scripts/food-membership-audit";

const PROD_REF = "fivatgdpuenszxxnijpc", UUID_NS = "6ba7b810-9dad-11d1-80b4-00c04fd430c8", PAGE = 1_000;
const RLS_TABLES = ["user_food_prefs", "food_refs", "user_foods", "user_settings",
  "target_profiles", "plan_days", "health_samples", "water_log"] as const;
const NAMES = ["membership_contradictions", "prefs_orphans", "food_refs_dangling", "food_refs_unused",
  "user_foods_without_ref", "targets_consistency", "profile_ranges", "plan_slots_on_avoid", "health_ranges", "rls_smoke"] as const;
const TARGET_COLS = "id,user_id,effective_from,rev,target_source,training_macros,rest_macros,pin_training_kcal,"
  + "pin_rest_kcal,pin_protein_g,input_weight_kg,input_weight_source,input_training_weekdays,"
  + "input_activity_level,input_goal,formula_name";
const SETTINGS_COLS = "user_id,first_opened_at,training_kcal,rest_kcal,protein_g,height_cm,birth_year,sex,"
  + "body_fat_pct,weight_kg,activity_level,goal,training_weekdays,diet_prefs,onboarded_at";
const NULL_TARGET = { target_source: null, training_macros: null, rest_macros: null, pin_training_kcal: null,
  pin_rest_kcal: null, pin_protein_g: null, input_weight_kg: null, input_weight_source: null,
  input_training_weekdays: null, input_activity_level: null, input_goal: null, formula_name: null };
export const reportDate = (now: () => number = Date.now) => new Date(now()).toISOString().slice(0, 10);
export const reportPath = (date: string) => `docs/audit/${date}-data-integrity.md`;
type Sev = "high" | "medium" | "low" | "info";
export type FindingName = typeof NAMES[number];
export type Finding = { name: FindingName; count: number; severity: Sev; sampleIds: string[]; fixPath: string };
export type Options = { environment: "production" | "branch"; fix: boolean; accepted: Set<FindingName>; twice: boolean };
type PageRes<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
type Contradiction = Awaited<ReturnType<typeof contradictions>>[number]; type N = number | null; type S = string | null;
type PrefRow = { user_id: string; food_ref_id: string; status: "eats" | "avoid"; updated_at: string };
type RefRow = { id: string; kind: "catalog" | "user"; catalog_food_id: N; user_food_id: S };
type UserFoodRow = { id: string; user_id: string; name: string }; type RevRow = { catalog_food_id: number; description: string };
type SettingsRow = { user_id: string; first_opened_at: string; training_kcal: N; rest_kcal: N; protein_g: N;
  height_cm: N; birth_year: N; sex: "female" | "male" | null; body_fat_pct: N; weight_kg: N;
  activity_level: Settings["activityLevel"]; goal: Settings["goal"]; training_weekdays: number[] | null;
  diet_prefs: unknown; onboarded_at: S };
type TargetRow = { id: string; user_id: string; effective_from: string; rev: number;
  target_source: TargetRevision["source"] | null; training_macros: unknown; rest_macros: unknown;
  pin_training_kcal: N; pin_rest_kcal: N; pin_protein_g: N; input_weight_kg: N;
  input_weight_source: "weigh-in" | "onboarding" | null; input_training_weekdays: number[] | null;
  input_activity_level: Settings["activityLevel"]; input_goal: Settings["goal"]; formula_name: S };
type PlanRow = { user_id: string; local_date: string; swaps?: unknown;
  item_overrides?: unknown; components?: unknown; extras?: unknown };
type HealthRow = { id: string; user_id?: string; start_time?: string; value: number; unit: string };
type WaterRow = { user_id: string; local_date: string; cups: number };
type Reason = "missing_target" | "settings_drift" | "macro_drift" | "u1_columns_unavailable";
type Mismatch = { userId: string; settings: SettingsRow; target: TargetRow | null;
  expected: TargetRevision | null; reason: Reason };
type AvoidIdx = { refs: Set<string>; names: Set<string> };
type RepairState = { contradictions: Contradiction[]; orphanPrefs: PrefRow[]; danglingRefs: RefRow[];
  foodsWithoutRef: UserFoodRow[]; targetMismatches: Mismatch[] };
const errMsg = (e: unknown) => e instanceof Error ? e.message : String(e);
const mkFinding = (name: FindingName, severity: Sev, ids: string[], fixPath: string): Finding => {
  const s = [...ids].sort(); return { name, count: s.length, severity, sampleIds: s.slice(0, 5), fixPath }; };
const ft = async <T>(db: SupabaseClient, tbl: string, cols: string, eq?: [string, unknown]) => { const rows: T[] = [];
  for (let from = 0; ; from += PAGE) { const q = db.from(tbl).select(cols);
    const { data, error } = await ((eq ? q.eq(eq[0], eq[1]) : q).range(from, from + PAGE - 1) as PageRes<T>);
    if (error) throw new Error(`${tbl}: ${error.message}`);
    rows.push(...(data ?? [])); if ((data?.length ?? 0) < PAGE) return rows; } };
const toSettings = (r: SettingsRow): Settings => ({
  trainingKcal: r.training_kcal, restKcal: r.rest_kcal, proteinG: r.protein_g, proteinLocked: true,
  slotTimes: {}, shiftMinutes: 0, changedAt: null, heightCm: r.height_cm, birthYear: r.birth_year,
  sex: r.sex, bodyFatPct: r.body_fat_pct, weightKg: r.weight_kg, activityLevel: r.activity_level,
  goal: r.goal, trainingWeekdays: r.training_weekdays, dietPrefs: null, onboardedAt: r.onboarded_at, });
const macro = (v: unknown): Macros | null => { if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const m = { kcal: Number(r.kcal), protein: Number(r.protein), carbs: Number(r.carbs), fat: Number(r.fat) };
  return Object.values(m).every(Number.isFinite) ? m : null; };
const offBy1 = (a: Macros | null, e: Macros) => !a || (Object.keys(e) as (keyof Macros)[]).some((k) => Math.abs(a[k] - e[k]) > 1);
const sameN = (a: N, b: N) => a === null || b === null ? a === b : Number(a) === Number(b);
const daysKey = (d: number[] | null) => JSON.stringify([...(d ?? [])].sort((a, b) => a - b));
const refIdOf = (r: Record<string, unknown>) =>
  typeof r.food_ref_id === "string" ? r.food_ref_id : typeof r.foodRefId === "string" ? r.foodRefId : null;
const badRange = (v: N, lo: number, hi: number) => v !== null && !(v >= lo && v <= hi);
const tInput = (row: SettingsRow, t: TargetRow | null, latestWeighInKg: N, today: string) => ({
  settings: toSettings(row), latestWeighInKg, today, trainingWeekdays: row.training_weekdays ?? [],
  source: (t?.target_source === "manual" ? "manual" : "derived") as "manual" | "derived", });
const delCheck = async (p: PromiseLike<{ error: { message: string } | null }>, lbl: string) => {
  const { error } = await p; if (error) throw new Error(`${lbl}: ${error.message}`); };
export const profileRangeIds = (rows: SettingsRow[]) => rows.filter((r) => { const wd = r.training_weekdays;
  return badRange(r.weight_kg, 20, 400) || badRange(r.height_cm, 50, 260) || badRange(r.body_fat_pct, 3, 70)
    || (wd !== null && (wd.some((d) => !Number.isInteger(d) || d < 0 || d > 6) || new Set(wd).size !== wd.length))
    || (r.diet_prefs !== null && (typeof r.diet_prefs !== "object" || Array.isArray(r.diet_prefs)));
}).map((r) => r.user_id);
const expectedTarget = (r: SettingsRow, t: TargetRow | null, w: N): TargetRevision | null => {
  const date = t?.effective_from ?? r.onboarded_at?.slice(0, 10); if (!isProfileComplete(toSettings(r)) || !date) return null;
  if (t && t.formula_name !== null && t.formula_name !== TARGET_FORMULA_NAME) return null;
  return deriveTargetRevision(tInput(r, t, w, date)); };
const matches = (r: SettingsRow, t: TargetRow, w: N) =>
  sameN(t.pin_training_kcal, r.training_kcal) && sameN(t.pin_rest_kcal, r.rest_kcal)
  && sameN(t.pin_protein_g, r.protein_g) && sameN(t.input_weight_kg, w ?? r.weight_kg)
  && t.input_weight_source === (w === null ? "onboarding" : "weigh-in")
  && daysKey(t.input_training_weekdays) === daysKey(r.training_weekdays)
  && t.input_activity_level === r.activity_level && t.input_goal === r.goal;
export function targetMismatches( settingsRows: SettingsRow[], targetRows: TargetRow[], weights = new Map<string, number>(), u1 = true,
): Mismatch[] { const latest = new Map<string, TargetRow>();
  for (const t of targetRows) { const p = latest.get(t.user_id);
    if (!p || t.effective_from > p.effective_from || (t.effective_from === p.effective_from && t.rev > p.rev))
      latest.set(t.user_id, t); }
  const out: Mismatch[] = [];
  for (const s of settingsRows) {
    if (!isProfileComplete(toSettings(s))) continue;
    const userId = s.user_id;
    if (!u1) { out.push({ userId, settings: s, target: null, expected: null, reason: "u1_columns_unavailable" }); continue; }
    const target = latest.get(userId) ?? null, w = weights.get(userId) ?? null, exp = expectedTarget(s, target, w);
    const reason: Reason | null = !target ? "missing_target" : !matches(s, target, w) ? "settings_drift"
      : exp && (offBy1(macro(target.training_macros), exp.training)
        || offBy1(macro(target.rest_macros), exp.rest)) ? "macro_drift" : null;
    if (reason) out.push({ userId, settings: s, target, expected: exp, reason }); }
  return out; }
function hasAvoid(val: unknown, avoids: AvoidIdx): boolean {
  if (Array.isArray(val)) return val.some((i) => hasAvoid(i, avoids));
  if (!val || typeof val !== "object") return false;
  const r = val as Record<string, unknown>, ref = refIdOf(r); if (ref !== null && avoids.refs.has(ref)) return true;
  if (ref === null && typeof r.name === "string" && avoids.names.has(normalizeFoodName(r.name))) return true;
  return Object.entries(r).some(([k, v]) => !["food_ref_id", "foodRefId", "name"].includes(k) && hasAvoid(v, avoids)); }
function slotsOf(row: PlanRow): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  for (const v of [row.swaps, row.item_overrides]) if (v && typeof v === "object" && !Array.isArray(v)) out.push(...Object.entries(v));
  if (row.components !== undefined) out.push(["components", row.components]);
  if (Array.isArray(row.extras)) row.extras.forEach((ex, i) => out.push([
    ex && typeof ex === "object" && typeof (ex as { id?: unknown }).id === "string" ? (ex as { id: string }).id : `extra-${i + 1}`, ex]));
  return out; }
export function planAvoidIds(rows: PlanRow[], avoidByUser: Map<string, AvoidIdx>): string[] {
  const ids: string[] = [];
  for (const row of rows) { const a = avoidByUser.get(row.user_id);
    if (a) for (const [slot, p] of slotsOf(row)) if (hasAvoid(p, a)) ids.push(`${row.user_id}:${row.local_date}:${slot}`); }
  return [...new Set(ids)]; }
const refOk = (r: RefRow, f: Set<string>, c: Set<number>) =>
  r.kind === "user" ? r.user_food_id !== null && f.has(r.user_food_id) : r.catalog_food_id !== null && c.has(r.catalog_food_id);
export const foodRefDanglingIds = (refs: RefRow[], f: Set<string>, c: Set<number>) =>
  refs.filter((r) => !refOk(r, f, c)).map((r) => r.id);
export const foodRefUnusedIds = (refs: RefRow[], f: Set<string>, c: Set<number>, used: Set<string>) =>
  refs.filter((r) => refOk(r, f, c) && !used.has(r.id)).map((r) => r.id);
export const healthRangeIds = (health: HealthRow[], water: WaterRow[]) => [
  ...health.filter((r) => {
    try { return badRange(toCanonical("body_mass", Number(r.value), r.unit).value, 20, 400); } catch { return true; }
  }).map((r) => r.id),
  ...water.filter((r) => Number(r.cups) * 240 > 10_000).map((r) => `${r.user_id}:${r.local_date}`), ];
export function membershipContradictionsFromRows(prefs: PrefRow[], nameByRef: Map<string, string>): Contradiction[] {
  const groups = new Map<string, PrefRow[]>();
  for (const p of prefs) { const n = nameByRef.get(p.food_ref_id);
    if (n) { const k = `${p.user_id}\u0000${n}`; groups.set(k, [...(groups.get(k) ?? []), p]); } }
  const rows: Contradiction[] = [];
  for (const [k, g] of groups) {
    if (new Set(g.map((r) => r.status)).size < 2) continue;
    const [user_id, name_norm] = k.split("\u0000");
    const last = (s: PrefRow["status"]) => g.filter((r) => r.status === s).map((r) => r.updated_at).sort().at(-1) ?? null;
    rows.push({ user_id, name_norm, row_count: g.length, ref_ids: g.map((r) => r.food_ref_id).sort(),
      kind: "conflict", eats_updated_at: last("eats"), avoid_updated_at: last("avoid") }); }
  return rows.sort((a, b) => `${a.user_id}:${a.name_norm}`.localeCompare(`${b.user_id}:${b.name_norm}`)); }
function projectRef(): string {
  if (!process.env.SUPABASE_URL) throw new Error("SUPABASE_URL not set");
  const ref = new URL(process.env.SUPABASE_URL).hostname.split(".")[0];
  if (!/^[a-z0-9]{15,30}$/.test(ref)) throw new Error("could not derive Supabase project ref");
  return ref; }
export async function rlsDisabledIds( ref: string, token: string, req: (u: string, i?: RequestInit) => Promise<Response> = fetch,
): Promise<string[]> {
  if (!token) throw new Error("SUPABASE_ACCESS_TOKEN not set for RLS check");
  const query = "select c.relname as tablename, c.relrowsecurity from pg_catalog.pg_class c "
    + "join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' "
    + `and c.relname in (${RLS_TABLES.map((t) => `'${t}'`).join(",")}) order by c.relname`;
  const res = await req(`https://api.supabase.com/v1/projects/${ref}/database/query`, { method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ query }) });
  if (!res.ok) throw new Error(`RLS Management API query returned ${res.status}`);
  const rows = await res.json() as { tablename: string; relrowsecurity: boolean }[];
  const byName = new Map(rows.map((r) => [r.tablename, r.relrowsecurity])); return RLS_TABLES.filter((t) => !byName.get(t)); }
async function readTargets(db: SupabaseClient): Promise<{ rows: TargetRow[]; u1Available: boolean }> {
  try { return { rows: await ft<TargetRow>(db, "target_profiles", TARGET_COLS), u1Available: true }; }
  catch (e) {
    if (!errMsg(e).includes("target_source")) throw e;
    const old = await ft<Pick<TargetRow, "id" | "user_id" | "effective_from" | "rev">>(
      db, "target_profiles", "id,user_id,effective_from,rev");
    return { u1Available: false, rows: old.map((r) => ({ ...r, ...NULL_TARGET })) }; } }
const latestWeights = (health: HealthRow[]) => { const m = new Map<string, { date: string; kg: number }>();
  for (const r of health) if (r.user_id && r.start_time) try {
    const kg = toCanonical("body_mass", Number(r.value), r.unit).value, p = m.get(r.user_id);
    if (!p || r.start_time > p.date) m.set(r.user_id, { date: r.start_time, kg });
  } catch { /* reported by health_ranges */ }
  return new Map([...m].map(([id, r]) => [id, r.kg])); };
function addRefs(v: unknown, ids: Set<string>): void {
  if (Array.isArray(v)) return void v.forEach((i) => addRefs(i, ids));
  if (!v || typeof v !== "object") return;
  const r = v as Record<string, unknown>, ref = refIdOf(r); if (ref) ids.add(ref); Object.values(r).forEach((i) => addRefs(i, ids)); }
async function collect(db: SupabaseClient): Promise<{ findings: Finding[]; repair: RepairState }> {
  const [prefs, refs, foods, revs, settings, targets, plans, health, water] = await Promise.all([
    ft<PrefRow>(db, "user_food_prefs", "user_id,food_ref_id,status,updated_at"),
    ft<RefRow>(db, "food_refs", "id,kind,catalog_food_id,user_food_id"), ft<UserFoodRow>(db, "user_foods", "id,user_id,name"),
    ft<RevRow>(db, "catalog_food_revisions", "catalog_food_id,description", ["is_active", true]),
    ft<SettingsRow>(db, "user_settings", SETTINGS_COLS), readTargets(db),
    ft<PlanRow>(db, "plan_days", "user_id,local_date,swaps,item_overrides"),
    ft<HealthRow>(db, "health_samples", "id,user_id,start_time,value,unit", ["type", "body_mass"]),
    ft<WaterRow>(db, "water_log", "user_id,local_date,cups"),
  ]); const refById = new Map(refs.map((r) => [r.id, r])), foodById = new Map(foods.map((r) => [r.id, r]));
  const revByFood = new Map(revs.map((r) => [r.catalog_food_id, r])), nameByRef = new Map<string, string>();
  for (const r of refs) { const n = r.kind === "user" && r.user_food_id ? foodById.get(r.user_food_id)?.name
      : r.catalog_food_id === null ? undefined : revByFood.get(r.catalog_food_id)?.description;
    if (n) nameByRef.set(r.id, normalizeFoodName(n)); }
  let cRows: Contradiction[];
  try { cRows = await contradictions(db); } catch (e) {
    if (!errMsg(e).includes("food_membership_contradictions")) throw e;
    cRows = membershipContradictionsFromRows(prefs, nameByRef); }
  const fIds = new Set(foodById.keys()), cIds = new Set(revByFood.keys());
  const danglingIds = foodRefDanglingIds(refs, fIds, cIds), danglingSet = new Set(danglingIds);
  const orphanPrefs = prefs.filter((p) => !refById.has(p.food_ref_id) || danglingSet.has(p.food_ref_id));
  const usedFoods = new Set(refs.filter((r) => r.kind === "user" && r.user_food_id).map((r) => r.user_food_id!));
  const foodsWithoutRef = foods.filter((r) => !usedFoods.has(r.id)), usedRefIds = new Set(prefs.map((r) => r.food_ref_id));
  for (const t of ["recipe_items", "favorites_foods", "favorites_meal_items", "log_items"])
    (await ft<{ food_ref_id: string }>(db, t, "food_ref_id")).forEach((r) => usedRefIds.add(r.food_ref_id));
  (await ft<{ avoid_food_ref_ids: string[] | null }>(db, "constraint_profiles", "avoid_food_ref_ids"))
    .forEach((r) => r.avoid_food_ref_ids?.forEach((id) => usedRefIds.add(id)));
  plans.forEach((r) => addRefs(r, usedRefIds)); const avoidByUser = new Map<string, AvoidIdx>();
  for (const p of prefs.filter((r) => r.status === "avoid")) {
    const idx = avoidByUser.get(p.user_id) ?? { refs: new Set<string>(), names: new Set<string>() };
    idx.refs.add(p.food_ref_id); const n = nameByRef.get(p.food_ref_id); if (n) idx.names.add(n); avoidByUser.set(p.user_id, idx); }
  const mm = targetMismatches(settings, targets.rows, latestWeights(health), targets.u1Available);
  const u1Miss = mm.some((m) => m.reason === "u1_columns_unavailable");
  const rls = await rlsDisabledIds(projectRef(), process.env.SUPABASE_ACCESS_TOKEN ?? "");
  const rows: Array<[FindingName, Sev, string[], string]> = [
    ["membership_contradictions", "high", cRows.map((r) => r.user_id),
      "scripts/food-membership-audit.ts --fix (branch; production needs --fix --production)"],
    ["prefs_orphans", "medium", orphanPrefs.map((r) => r.food_ref_id), "delete orphan prefs (--branch --fix only)"],
    ["food_refs_dangling", "medium", danglingIds, "delete dangling ref (--branch --fix only; production requires owner step)"],
    ["food_refs_unused", "info", foodRefUnusedIds(refs, fIds, cIds, usedRefIds), "none; informational only"],
    ["user_foods_without_ref", "low", foodsWithoutRef.map((r) => r.id), "mint deterministic UUID v5 ref (--branch --fix only)"],
    ["targets_consistency", "high", mm.map((m) => m.reason === "u1_columns_unavailable" ? `${m.userId}: U1 columns unavailable`
      : m.userId), u1Miss ? "apply the U1 target-authority migration before claiming consistency"
      : "scripts/recompute-target.ts --user-id <id> --fix (production needs --fix --production)"],
    ["profile_ranges", "medium", profileRangeIds(settings), "owner step: correct the stored profile input"],
    ["plan_slots_on_avoid", "high", planAvoidIds(plans, avoidByUser),
      "owner step: review the stored slot; rotation rules guard new days"],
    ["health_ranges", "low", healthRangeIds(health, water), "owner step: review and correct the source record"],
    ["rls_smoke", "high", rls, "owner step: enable RLS and restore the table policy"], ];
  return { findings: rows.map((r) => mkFinding(...r)), repair: { contradictions: cRows, orphanPrefs,
    danglingRefs: refs.filter((r) => danglingSet.has(r.id)), foodsWithoutRef, targetMismatches: mm } }; }
async function repair(db: SupabaseClient, st: RepairState): Promise<void> {
  await fixContradictions(db, st.contradictions);
  for (const p of st.orphanPrefs) await delCheck(
    db.from("user_food_prefs").delete().eq("user_id", p.user_id).eq("food_ref_id", p.food_ref_id), "delete orphan pref");
  for (const r of st.danglingRefs)
    await delCheck(db.from("food_refs").delete().eq("id", r.id), `delete dangling food ref ${r.id}`);
  for (const f of st.foodsWithoutRef) {
    const id = await uuidV5(UUID_NS, `food-ref:user:${f.id}`);
    const { error } = await db.from("food_refs").insert({ id, kind: "user", user_food_id: f.id });
    if (error && error.code !== "23505") throw new Error(`mint food ref ${f.id}: ${error.message}`); }
  for (const m of st.targetMismatches) if (m.expected) {
    const w = m.expected.inputs.weightSource === "weigh-in" ? m.expected.inputs.weightKg : null;
    await writeDerivedTargets(db, m.userId, tInput(m.settings, m.target, w, m.target?.effective_from ?? m.expected.effectiveFrom)); } }
const esc = (s: string) => s.replaceAll("|", "\\|");
export const reportChecksum = (body: string) => createHash("sha256").update(body, "utf8").digest("hex");
export const exitCode = (findings: Finding[], accepted: Set<FindingName>) =>
  findings.some((r) => r.severity !== "info" && r.count > 0 && !accepted.has(r.name)) ? 1 : 0;
export const markdown = (findings: Finding[], accepted: Set<FindingName>, countsOnly = false) => [
  "| name | count | severity | sample ids (≤ 5) | fix path |", "|---|---:|---|---|---|",
  ...findings.map((r) => `| ${r.name} | ${r.count} | ${r.severity} | ${esc(countsOnly
    ? "withheld (production counts only)" : r.sampleIds.join(", ") || "—")} | ${esc(accepted.has(r.name) && r.count > 0
    ? `${r.fixPath}; accepted owner step` : r.fixPath)} |`),
].join("\n");
export function parseArgs(argv: string[]): Options {
  const valid = new Set<string>(NAMES), accepted = new Set<FindingName>();
  let environment: Options["environment"] | null = null, fix = false, reqFix = false, twice = false;
  for (let i = 0; i < argv.length; i += 1) { const a = argv[i]; if (a === "--production") environment = "production";
    else if (a === "--branch") environment = "branch";
    else if (a === "--read-only") fix = false;
    else if (a === "--fix") { fix = true; reqFix = true; } else if (a === "--twice") twice = true;
    else if (a === "--accept" || a.startsWith("--accept=")) {
      const val = a === "--accept" ? argv[++i] : a.slice(9); if (!val) throw new Error("--accept needs a comma-separated finding list");
      for (const n of val.split(",")) {
        if (!valid.has(n)) throw new Error(`unknown --accept finding: ${n}`);
        accepted.add(n as FindingName); }
    } else throw new Error(`unknown argument: ${a}`); }
  if (!environment) throw new Error("choose --production or --branch");
  if (environment === "production" && reqFix) throw new Error("--fix is forbidden on production");
  if (environment === "production" && projectRef() !== PROD_REF) throw new Error(`--production requires project ${PROD_REF}`);
  if (environment === "branch" && projectRef() === PROD_REF) throw new Error(`--branch refuses production project ${PROD_REF}`);
  return { environment, fix, accepted, twice }; }
export async function main(argv: string[]): Promise<void> {
  const opts = parseArgs(argv), db = adminClient(); let st = await collect(db);
  if (opts.fix) { await repair(db, st.repair); st = await collect(db); }
  const body = markdown(st.findings, opts.accepted), sum = reportChecksum(body);
  if (opts.twice) { const again = reportChecksum(markdown((await collect(db)).findings, opts.accepted));
    if (again !== sum) throw new Error(`--twice checksum mismatch: ${sum} != ${again}`); }
  console.log(`${body}\n\nsha256: ${sum}${opts.twice ? `\ntwice: matched ${sum}` : ""}`);
  if (opts.environment === "production") { const date = reportDate(), pBody = markdown(st.findings, opts.accepted, true);
    await writeFile(reportPath(date), `# Production data-integrity audit — ${date}\n\n`
      + "Production run is read-only. Personal row contents and sample identifiers are omitted here.\n\n"
      + `${pBody}\n\nsha256: ${reportChecksum(pBody)}\n`
      + (opts.twice ? "\nTwo consecutive read-only runs produced the same finding-table checksum.\n" : ""), "utf8"); }
  process.exitCode = exitCode(st.findings, opts.accepted); }
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  main(process.argv.slice(2)).catch((e) => { console.error(errMsg(e)); process.exitCode = 1; });
