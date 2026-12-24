/**
 * Consent-gated `social.profile_badges` recomputation: never reads HealthKit `health_samples`,
 * deletes any badge missing consent, and stores only sanitized summary strings.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { FOOD_DB } from "@/lib/food-db";
import { localDateOf } from "@/lib/health/daily";
import { kgToLb, toCanonical } from "@/lib/health/units";
import { addIsoDays } from "@/lib/server/account-day";
import { readByDateChunks } from "@/lib/server/date-chunks";
import { fetchAllChunked, fetchAllRows } from "@/lib/server/paged-read";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { foodItemGrams, pickQuote, type PriceBookQuote } from "@/lib/shopping/pricing";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import type { FlexChip, FlexMetric } from "@/lib/social/types";

const FOOD_BY_FDC_ID = new Map(FOOD_DB.filter((f) => typeof f.fdcId === "number").map((f) => [f.fdcId as number, f]));
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const FLEX_METRICS: readonly FlexMetric[] = ["weight_milestone", "avg_meal_cost", "active_streak"];

type ConsentRow = { metric: string; enabled: boolean; consent_version: number };
type BadgeRow = {
  public_profile_id: string; metric: FlexMetric; label: string; display_value: string;
  window_label: string; as_of: string; consent_version: number; updated_at: string;
};
type WeighInRow = { local_date: string; value: number | string; unit: string; source_kind?: string | null };
type QuoteRow = {
  id: string; food_key: string; store_id: string | null; store_name: string | null; basis: string;
  amount: number | string; quantity: number | string; unit: string; grams_per_unit: number | string | null;
  currency: string; source: string; observed_at: string; created_at: string;
};
type LogItemCostRow = { seq: number; qty: number | string; unit: string; grams: number | string | null; food_ref_id: string };
type LogEntryCostRow = { id: string; local_date: string; log_items?: LogItemCostRow[] | null };
type FoodRefRow = { id: string; kind: string; catalog_food_id: number | null; user_food_id: string | null };

const isMissingTable = (err: unknown) => ["42P01", "PGRST205"].includes((err as { code?: string } | null)?.code ?? "");
const validDay = (raw: string, today: string) => { const d = String(raw).slice(0, 10); return ISO_DATE.test(d) && d <= today ? d : null; };
const makeBadge = (
  public_profile_id: string, metric: FlexMetric, label: string, display_value: string,
  window_label: string, as_of: string, consent_version: number,
): BadgeRow => ({ public_profile_id, metric, label, display_value, window_label, as_of, consent_version, updated_at: new Date().toISOString() });

async function readUserDays<T>(
  admin: SupabaseClient, table: string, select: string, userId: string, from: string, to: string, label: string,
  opts?: { sourceKind?: string; notDeleted?: boolean },
): Promise<T[]> {
  return readByDateChunks(from, to, async (start, end) => {
    let q = admin.from(table).select(select).eq("user_id", userId);
    if (opts?.sourceKind) q = q.eq("source_kind", opts.sourceKind);
    if (opts?.notDeleted) q = q.is("deleted_at", null);
    const { data, error } = await q.gte("local_date", start).lte("local_date", end);
    if (error) throw new Error(`${label} read failed: ${error.message}`);
    return (data ?? []) as T[];
  });
}

async function deleteBadge(admin: SupabaseClient, publicProfileId: string, metric: string): Promise<void> {
  const { error } = await admin.schema("social").from("profile_badges").delete()
    .eq("public_profile_id", publicProfileId).eq("metric", metric);
  if (error) throw new Error(`profile_badges delete (${metric}) failed: ${error.message}`);
}

function quoteKeyPart(key: string, idx: 0 | 1): string | null {
  if (!key.startsWith("[")) return null;
  try { const p: unknown = JSON.parse(key); return Array.isArray(p) && typeof p[idx] === "string" ? p[idx] : null; }
  catch { return null; }
}

const toQuote = (r: QuoteRow): PriceBookQuote => ({
  id: String(r.id), key: String(r.food_key), storeId: r.store_id ?? null, storeName: r.store_name ?? null,
  basis: r.basis as PriceBookQuote["basis"], amount: Number(r.amount), quantity: Number(r.quantity),
  unit: r.unit as PriceBookQuote["unit"], gramsPerUnit: r.grams_per_unit == null ? null : Number(r.grams_per_unit),
  currency: String(r.currency), source: r.source as PriceBookQuote["source"],
  observedAt: new Date(String(r.observed_at)).toISOString(), createdAt: new Date(String(r.created_at)).toISOString(),
});

function proportionalItemCost(item: LogItemCostRow, q: PriceBookQuote, itemGrams: number | null): number | null {
  const grams = item.grams == null ? null : Number(item.grams), qty = Number(item.qty);
  if (q.basis === "each" && grams === null && Number.isFinite(qty) && qty > 0) return qty * q.amount;
  const denom = q.basis === "each" ? itemGrams : q.gramsPerUnit;
  return grams !== null && Number.isFinite(grams) && grams > 0 && denom && denom > 0 ? (grams / denom) * q.amount : null;
}

function dominantCurrency(quotes: readonly PriceBookQuote[]): string {
  const counts = new Map<string, number>();
  let best = "USD", max = -1;
  for (const q of quotes) {
    const n = (counts.get(q.currency) ?? 0) + 1;
    counts.set(q.currency, n);
    if (n > max) { max = n; best = q.currency; }
  }
  return best;
}

async function computeWeightMilestone(
  admin: SupabaseClient, userId: string, publicProfileId: string, today: string, consentVersion: number,
): Promise<BadgeRow | null> {
  const rows = await readUserDays<WeighInRow>(admin, "weigh_ins", "local_date, value, unit, source_kind",
    userId, addIsoDays(today, -1825), today, "weigh_ins", { sourceKind: "manual" });
  const byDate = new Map<string, number>();
  for (const row of rows) {
    if (row.source_kind !== "manual") continue; // Defense in depth: manual rows only.
    const date = validDay(row.local_date, today), raw = Number(row.value);
    if (!date || !Number.isFinite(raw) || raw <= 0) continue;
    try { const kg = toCanonical("body_mass", raw, row.unit).value; if (Number.isFinite(kg) && kg > 0) byDate.set(date, kg); }
    catch { /* skip invalid unit */ }
  }
  const points = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (points.length < 2) return null;
  const [earliestDate, earliestKg] = points[0], [latestDate, latestKg] = points[points.length - 1];
  if ((Date.parse(`${latestDate}T00:00:00Z`) - Date.parse(`${earliestDate}T00:00:00Z`)) / 86_400_000 < 7) return null;
  const deltaLb = kgToLb(latestKg) - kgToLb(earliestKg), abs = Math.round(Math.abs(deltaLb));
  const month = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${earliestDate}T00:00:00Z`));
  const since = earliestDate.slice(0, 4) === today.slice(0, 4) ? month : `${month} ${earliestDate.slice(0, 4)}`;
  const display = abs === 0 ? `Maintained weight since ${since}`
    : `${deltaLb < 0 ? "Lost" : "Gained"} ${abs} ${abs === 1 ? "lb" : "lbs"} since ${since}`;
  return makeBadge(publicProfileId, "weight_milestone", "Weight milestone", display, `Since ${since}`, today, consentVersion);
}

async function computeAvgMealCost(
  admin: SupabaseClient, userId: string, publicProfileId: string, today: string, consentVersion: number,
): Promise<BadgeRow | null> {
  const quoteCutoff = new Date(Date.parse(`${addIsoDays(today, -90)}T00:00:00Z`)).toISOString();
  const quoteRows = await fetchAllRows<QuoteRow>((f, t) => admin.from("user_price_quotes")
    .select("id,food_key,store_id,store_name,basis,amount,quantity,unit,grams_per_unit,currency,source,observed_at,created_at")
    .eq("user_id", userId).is("deleted_at", null).gte("observed_at", quoteCutoff).order("id").range(f, t));
  const quotes = quoteRows.map(toQuote).filter((q) => Number.isFinite(q.amount) && q.amount > 0);
  if (!quotes.length) return null;
  const entries = await readUserDays<LogEntryCostRow>(admin, "log_entries",
    "id, local_date, log_items(seq, qty, unit, grams, food_ref_id, food_revision_id)",
    userId, addIsoDays(today, -29), today, "log_entries", { notDeleted: true });
  const refIds = [...new Set(entries.flatMap((e) => (e.log_items ?? []).map((i) => i.food_ref_id)).filter(Boolean))];
  if (entries.length < 3 || !refIds.length) return null;
  const refs = await fetchAllChunked<string, FoodRefRow>(refIds, (b, f, t) =>
    admin.from("food_refs").select("id, kind, catalog_food_id, user_food_id").in("id", b).order("id").range(f, t));
  const userIds = refs.flatMap((r) => r.kind === "user" && r.user_food_id ? [r.user_food_id] : []);
  const catIds = refs.flatMap((r) => r.kind === "catalog" && r.catalog_food_id != null ? [r.catalog_food_id] : []);
  const [userFoods, catRevs, srCatalog] = await Promise.all([
    userIds.length ? fetchAllChunked<string, { id: string; name: string }>(userIds, (b, f, t) =>
      admin.from("user_foods").select("id, name").eq("user_id", userId).in("id", b).order("id").range(f, t)) : [],
    catIds.length ? fetchAllChunked<number, { catalog_food_id: number; description: string }>(catIds, (b, f, t) =>
      admin.from("catalog_food_revisions").select("catalog_food_id, description").in("catalog_food_id", b).eq("is_active", true).order("id").range(f, t)) : [],
    catIds.length ? fetchAllChunked<number, { id: number; source_id: string }>(catIds, (b, f, t) =>
      admin.from("catalog_foods").select("id, source, source_id").in("id", b).eq("source", "fdc_sr_legacy").order("id").range(f, t)) : [],
  ]);
  const userFoodName = new Map(userFoods.map((f) => [f.id, f.name]));
  const catalogName = new Map(catRevs.map((r) => [r.catalog_food_id, r.description]));
  const srByCatalog = new Map(srCatalog.map((c) => [c.id, Number(c.source_id)]));
  const refById = new Map(refs.map((r) => [r.id, r]));
  const keysByRefId = new Map<string, string[]>();
  for (const q of quotes) {
    const refId = quoteKeyPart(q.key, 0);
    if (!refId) continue;
    const list = keysByRefId.get(refId) ?? [];
    if (!list.includes(q.key)) list.push(q.key);
    keysByRefId.set(refId, list);
  }
  const currency = dominantCurrency(quotes), pricedMeals: number[] = [];
  for (const entry of entries) {
    const items = entry.log_items ?? [];
    if (!items.length) continue;
    let total = 0, ok = true;
    for (const item of items) {
      const ref = refById.get(item.food_ref_id);
      const name = ref?.kind === "user" && ref.user_food_id ? userFoodName.get(ref.user_food_id)
        : ref?.kind === "catalog" && ref.catalog_food_id != null ? catalogName.get(ref.catalog_food_id) : undefined;
      const keys = [...(keysByRefId.get(item.food_ref_id) ?? []), ...(name ? [`name:${normalizedNameKey(name)}`] : [])];
      const fdcId = ref?.catalog_food_id != null ? srByCatalog.get(ref.catalog_food_id) : undefined;
      const itemGrams = fdcId ? foodItemGrams(FOOD_BY_FDC_ID.get(fdcId)?.id ?? null) : null;
      let cost: number | null = null;
      for (const key of keys) {
        const keyGrams = itemGrams ?? foodItemGrams(quoteKeyPart(key, 1));
        const pick = pickQuote(quotes, { key, currency, storeId: null,
          asOf: String(entry.local_date).slice(0, 10), itemGrams: keyGrams, gramless: item.grams == null });
        if (pick.quote && (cost = proportionalItemCost(item, pick.quote, keyGrams)) !== null) break;
      }
      if (cost === null || !Number.isFinite(cost)) { ok = false; break; }
      total += cost;
    }
    if (ok && total > 0) pricedMeals.push(total);
  }
  if (pricedMeals.length < 3) return null;
  const rounded = Math.round((pricedMeals.reduce((s, v) => s + v, 0) / pricedMeals.length) * 100) / 100;
  let label: string;
  try { label = `${new Intl.NumberFormat("en-US", { style: "currency", currency }).format(rounded)} / meal`; }
  catch { label = `${rounded.toFixed(2)} ${currency} / meal`; }
  return makeBadge(publicProfileId, "avg_meal_cost", "Est. avg meal cost", label, "Last 30 days", today, consentVersion);
}

async function computeActiveStreak(
  admin: SupabaseClient, userId: string, publicProfileId: string, today: string, consentVersion: number,
): Promise<BadgeRow | null> {
  const mealRows = await readUserDays<{ local_date: string }>(admin, "log_entries", "local_date",
    userId, addIsoDays(today, -365), today, "log_entries streak", { notDeleted: true });
  const active = new Set<string>(mealRows.flatMap((r) => { const d = validDay(r.local_date, today); return d ? [d] : []; }));
  // Strictly manual workouts (`source_id is null`): never HealthKit vendor workouts.
  const { data: workouts, error: workoutErr } = await admin.from("health_workouts").select("start_time, tz")
    .eq("user_id", userId).is("source_id", null).is("deleted_at", null)
    .gte("start_time", `${addIsoDays(today, -366)}T00:00:00Z`).limit(1000);
  if (workoutErr && !isMissingTable(workoutErr)) throw new Error(`health_workouts streak read failed: ${workoutErr.message}`);
  for (const w of (workouts ?? []) as { start_time: string; tz: string }[]) {
    try { const d = localDateOf(w.start_time, w.tz || "UTC"); if (d <= today) active.add(d); } catch { /* skip malformed */ }
  }
  let cursor = active.has(today) ? today : addIsoDays(today, -1), streak = 0;
  while (active.has(cursor) && streak < 366) { streak += 1; cursor = addIsoDays(cursor, -1); }
  return streak === 0 ? null : makeBadge(publicProfileId, "active_streak", "Active streak",
    `${streak}-day active streak`, "Current streak", today, consentVersion);
}

async function readConsents(admin: SupabaseClient, userId: string): Promise<Map<string, ConsentRow>> {
  const { data, error } = await admin.from("social_metric_consents").select("metric, enabled, consent_version").eq("user_id", userId);
  if (error) throw new Error(`social_metric_consents read failed: ${error.message}`);
  return new Map(((data ?? []) as ConsentRow[]).map((r) => [r.metric, r]));
}

/** The member can switch a chip off while its badge is computed. The badge written last would then stay public, so ask again. */
async function stillShared(admin: SupabaseClient, userId: string, publicProfileId: string, metric: string): Promise<boolean> {
  let shared = false;
  try { shared = (await readConsents(admin, userId)).get(metric)?.enabled === true; }
  finally { if (!shared) await deleteBadge(admin, publicProfileId, metric); }
  return shared;
}

export async function recomputeFlexChips(
  admin: SupabaseClient, userId: string, publicProfileId: string, today: string,
): Promise<FlexChip[]> {
  const consents = await readConsents(admin, userId);
  const metrics = [...new Set<string>([...FLEX_METRICS, ...consents.keys()])];
  // Everything switched off goes first, and one failure does not keep the others public.
  const removed = await Promise.allSettled(metrics.filter((m) => !consents.get(m)?.enabled).map((m) => deleteBadge(admin, publicProfileId, m)));
  const failed = removed.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  const badges: FlexChip[] = [];
  for (const metric of metrics) {
    const consent = consents.get(metric);
    if (!consent?.enabled) continue;
    let computed: BadgeRow | null = null;
    if (metric === "weight_milestone") {
      // Suppress weight badges for minors and accounts under RATE_HOLDS.
      const el = await readTargetEligibility(admin, userId, today);
      if (!el.minor && !el.holds.length) computed = await computeWeightMilestone(admin, userId, publicProfileId, today, consent.consent_version);
    } else if (metric === "avg_meal_cost") computed = await computeAvgMealCost(admin, userId, publicProfileId, today, consent.consent_version);
    else if (metric === "active_streak") computed = await computeActiveStreak(admin, userId, publicProfileId, today, consent.consent_version);
    if (!computed) { await deleteBadge(admin, publicProfileId, metric); continue; }
    const { error: upsertErr } = await admin.schema("social").from("profile_badges").upsert(computed, { onConflict: "public_profile_id,metric" });
    if (upsertErr) throw new Error(`profile_badges upsert (${metric}) failed: ${upsertErr.message}`);
    if (!await stillShared(admin, userId, publicProfileId, metric)) continue;
    badges.push({ metric: computed.metric, label: computed.label, displayValue: computed.display_value, windowLabel: computed.window_label, asOf: computed.as_of });
  }
  return badges;
}
