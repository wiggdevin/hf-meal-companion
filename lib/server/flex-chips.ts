/**
 * JADOS Flex Chips (`social.profile_badges`) recomputation.
 *
 * Strictly consent-gated and privacy-safe:
 *   - Reads `public.social_metric_consents` for `userId`.
 *   - For any metric where `enabled !== true`, IMMEDIATELY deletes `social.profile_badges`.
 *   - Never reads HealthKit-imported `health_samples`; reads ONLY:
 *       * manual weigh-ins from `weigh_ins` (`source_kind = 'manual'`),
 *       * user price quotes (`user_price_quotes`) + `log_entries` / `log_items`,
 *       * live `log_entries` + manual `health_workouts` (`source_id is null`) for active streaks.
 *   - Persists only sanitized milestone/summary strings (zero raw weights, dollars, or health IDs).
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

const FOOD_BY_FDC_ID = new Map(
  FOOD_DB.filter((f) => typeof f.fdcId === "number").map((f) => [f.fdcId as number, f]),
);

export const FLEX_METRICS: readonly FlexMetric[] = [
  "weight_milestone",
  "avg_meal_cost",
  "active_streak",
];

type ConsentRow = {
  metric: string;
  enabled: boolean;
  consent_version: number;
};

type BadgeUpsertRow = {
  public_profile_id: string;
  metric: FlexMetric;
  label: string;
  display_value: string;
  window_label: string;
  as_of: string;
  consent_version: number;
  updated_at: string;
};

type WeighInRow = {
  local_date: string;
  value: number | string;
  unit: string;
  source_kind?: string | null;
};

type QuoteRow = {
  id: string;
  food_key: string;
  store_id: string | null;
  store_name: string | null;
  basis: string;
  amount: number | string;
  quantity: number | string;
  unit: string;
  grams_per_unit: number | string | null;
  currency: string;
  source: string;
  observed_at: string;
  created_at: string;
};

type LogItemCostRow = {
  seq: number;
  qty: number | string;
  unit: string;
  grams: number | string | null;
  food_ref_id: string;
  food_revision_id?: number | null;
};

type LogEntryCostRow = {
  id: string;
  local_date: string;
  log_items?: LogItemCostRow[] | null;
};

type FoodRefRow = {
  id: string;
  kind: string;
  catalog_food_id: number | null;
  user_food_id: string | null;
};

function isMissingTableError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "42P01" || code === "PGRST205";
}

function toChip(row: BadgeUpsertRow): FlexChip {
  return {
    metric: row.metric,
    label: row.label,
    displayValue: row.display_value,
    windowLabel: row.window_label,
    asOf: row.as_of,
  };
}

async function deleteBadge(
  admin: SupabaseClient,
  publicProfileId: string,
  metric: string,
): Promise<void> {
  const { error } = await admin
    .schema("social")
    .from("profile_badges")
    .delete()
    .eq("public_profile_id", publicProfileId)
    .eq("metric", metric);
  if (error) {
    throw new Error(`profile_badges delete (${metric}) failed: ${error.message}`);
  }
}

function formatSinceMonth(earliestDate: string, today: string): string {
  const month = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(
    new Date(`${earliestDate}T00:00:00Z`),
  );
  return earliestDate.slice(0, 4) === today.slice(0, 4)
    ? month
    : `${month} ${earliestDate.slice(0, 4)}`;
}

/**
 * Strictly non-HealthKit manual weigh-in milestone: requires >= 2 manual weigh-ins at least 7 days
 * apart. Never exposes absolute weights.
 */
async function computeWeightMilestone(
  admin: SupabaseClient,
  userId: string,
  publicProfileId: string,
  today: string,
  consentVersion: number,
): Promise<BadgeUpsertRow | null> {
  const from = addIsoDays(today, -1825);
  const rows = await readByDateChunks(from, today, async (start, end) => {
    const { data, error } = await admin
      .from("weigh_ins")
      .select("local_date, value, unit, source_kind")
      .eq("user_id", userId)
      .eq("source_kind", "manual")
      .gte("local_date", start)
      .lte("local_date", end);
    if (error) throw new Error(`weigh_ins read failed: ${error.message}`);
    return (data ?? []) as WeighInRow[];
  });

  const byDate = new Map<string, number>();
  for (const row of rows) {
    // Defense in depth: never admit any HealthKit / Oura / unknown reading even if mocked broadly.
    if (row.source_kind !== "manual") continue;
    const date = String(row.local_date).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) continue;
    const raw = Number(row.value);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    let kg: number;
    try {
      kg = toCanonical("body_mass", raw, row.unit).value;
    } catch {
      continue;
    }
    if (Number.isFinite(kg) && kg > 0) byDate.set(date, kg);
  }

  const points = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, kg]) => ({ date, kg }));

  if (points.length < 2) return null;
  const earliest = points[0];
  const latest = points[points.length - 1];
  const spanDays = (Date.parse(`${latest.date}T00:00:00Z`) - Date.parse(`${earliest.date}T00:00:00Z`)) / 86_400_000;
  if (spanDays < 7) return null;

  const deltaLb = kgToLb(latest.kg) - kgToLb(earliest.kg);
  const absRounded = Math.round(Math.abs(deltaLb));
  const since = formatSinceMonth(earliest.date, today);
  const unitLabel = absRounded === 1 ? "lb" : "lbs";
  const displayValue = absRounded === 0
    ? `Maintained weight since ${since}`
    : deltaLb < 0
      ? `Lost ${absRounded} ${unitLabel} since ${since}`
      : `Gained ${absRounded} ${unitLabel} since ${since}`;

  return {
    public_profile_id: publicProfileId,
    metric: "weight_milestone",
    label: "Weight milestone",
    display_value: displayValue,
    window_label: `Since ${since}`,
    as_of: today,
    consent_version: consentVersion,
    updated_at: new Date().toISOString(),
  };
}

function toQuote(row: QuoteRow): PriceBookQuote {
  return {
    id: String(row.id),
    key: String(row.food_key),
    storeId: row.store_id ?? null,
    storeName: row.store_name ?? null,
    basis: row.basis as PriceBookQuote["basis"],
    amount: Number(row.amount),
    quantity: Number(row.quantity),
    unit: row.unit as PriceBookQuote["unit"],
    gramsPerUnit: row.grams_per_unit == null ? null : Number(row.grams_per_unit),
    currency: String(row.currency),
    source: row.source as PriceBookQuote["source"],
    observedAt: new Date(String(row.observed_at)).toISOString(),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function refIdFromQuoteKey(key: string): string | null {
  if (!key.startsWith("[")) return null;
  try {
    const parsed: unknown = JSON.parse(key);
    return Array.isArray(parsed) && typeof parsed[0] === "string" ? parsed[0] : null;
  } catch {
    return null;
  }
}

function foodDbIdFromQuoteKey(key: string): string | null {
  if (!key.startsWith("[")) return null;
  try {
    const parsed: unknown = JSON.parse(key);
    return Array.isArray(parsed) && typeof parsed[1] === "string" ? parsed[1] : null;
  } catch {
    return null;
  }
}

function proportionalItemCost(
  item: LogItemCostRow,
  quote: PriceBookQuote,
  itemGrams: number | null,
): number | null {
  const grams = item.grams == null ? null : Number(item.grams);
  const qty = Number(item.qty);
  if (quote.basis === "each") {
    if (grams === null && Number.isFinite(qty) && qty > 0) {
      return qty * quote.amount;
    }
    if (grams !== null && Number.isFinite(grams) && grams > 0 && itemGrams && itemGrams > 0) {
      return (grams / itemGrams) * quote.amount;
    }
    return null;
  }
  if (grams !== null && Number.isFinite(grams) && grams > 0 && quote.gramsPerUnit && quote.gramsPerUnit > 0) {
    return (grams / quote.gramsPerUnit) * quote.amount;
  }
  return null;
}

function dominantCurrency(quotes: readonly PriceBookQuote[]): string {
  const counts = new Map<string, number>();
  for (const q of quotes) {
    counts.set(q.currency, (counts.get(q.currency) ?? 0) + 1);
  }
  let best = "USD";
  let max = -1;
  for (const [currency, count] of counts) {
    if (count > max) {
      max = count;
      best = currency;
    }
  }
  return best;
}

function formatMealCost(avg: number, currency: string): string {
  try {
    return `${new Intl.NumberFormat("en-US", { style: "currency", currency }).format(avg)} / meal`;
  } catch {
    return `${avg.toFixed(2)} ${currency} / meal`;
  }
}

/**
 * Estimates average meal cost over the last 30 days from the user's own `user_price_quotes` and
 * `log_entries`. Suppressed if fewer than 3 priced meals exist.
 */
async function computeAvgMealCost(
  admin: SupabaseClient,
  userId: string,
  publicProfileId: string,
  today: string,
  consentVersion: number,
): Promise<BadgeUpsertRow | null> {
  const quoteCutoff = new Date(Date.parse(`${addIsoDays(today, -90)}T00:00:00Z`)).toISOString();
  const quoteRows = await fetchAllRows<QuoteRow>((fromIdx, toIdx) =>
    admin
      .from("user_price_quotes")
      .select("id,food_key,store_id,store_name,basis,amount,quantity,unit,grams_per_unit,currency,source,observed_at,created_at")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .gte("observed_at", quoteCutoff)
      .order("id")
      .range(fromIdx, toIdx),
  );
  const quotes = quoteRows.map(toQuote).filter((q) => Number.isFinite(q.amount) && q.amount > 0);
  if (quotes.length === 0) return null;

  const from30 = addIsoDays(today, -29);
  const entries = await readByDateChunks(from30, today, async (start, end) => {
    const { data, error } = await admin
      .from("log_entries")
      .select("id, local_date, log_items(seq, qty, unit, grams, food_ref_id, food_revision_id)")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .gte("local_date", start)
      .lte("local_date", end);
    if (error) throw new Error(`log_entries read failed: ${error.message}`);
    return (data ?? []) as LogEntryCostRow[];
  });
  if (entries.length < 3) return null;

  const refIds = [...new Set(
    entries.flatMap((e) => (e.log_items ?? []).map((i) => i.food_ref_id)).filter(Boolean),
  )];
  if (refIds.length === 0) return null;

  const refs = await fetchAllChunked<string, FoodRefRow>(refIds, (batch, fromIdx, toIdx) =>
    admin
      .from("food_refs")
      .select("id, kind, catalog_food_id, user_food_id")
      .in("id", batch)
      .order("id")
      .range(fromIdx, toIdx),
  );

  const userFoodIds = refs
    .filter((r) => r.kind === "user" && r.user_food_id)
    .map((r) => r.user_food_id as string);
  const catalogFoodIds = refs
    .filter((r) => r.kind === "catalog" && r.catalog_food_id != null)
    .map((r) => r.catalog_food_id as number);

  const [userFoods, catalogRevs, srCatalog] = await Promise.all([
    userFoodIds.length
      ? fetchAllChunked<string, { id: string; name: string }>(userFoodIds, (batch, f, t) =>
          admin.from("user_foods").select("id, name").eq("user_id", userId).in("id", batch).order("id").range(f, t),
        )
      : Promise.resolve([]),
    catalogFoodIds.length
      ? fetchAllChunked<number, { catalog_food_id: number; description: string }>(
          catalogFoodIds,
          (batch, f, t) =>
            admin
              .from("catalog_food_revisions")
              .select("catalog_food_id, description")
              .in("catalog_food_id", batch)
              .eq("is_active", true)
              .order("id")
              .range(f, t),
        )
      : Promise.resolve([]),
    catalogFoodIds.length
      ? fetchAllChunked<number, { id: number; source: string; source_id: string }>(
          catalogFoodIds,
          (batch, f, t) =>
            admin
              .from("catalog_foods")
              .select("id, source, source_id")
              .in("id", batch)
              .eq("source", "fdc_sr_legacy")
              .order("id")
              .range(f, t),
        )
      : Promise.resolve([]),
  ]);

  const userFoodName = new Map(userFoods.map((f) => [f.id, f.name]));
  const catalogName = new Map(catalogRevs.map((r) => [r.catalog_food_id, r.description]));
  const srByCatalog = new Map(srCatalog.map((c) => [c.id, Number(c.source_id)]));
  const refById = new Map(refs.map((r) => [r.id, r]));

  // Pre-index identity-keyed quotes by foodRefId for fast lookup.
  const keysByRefId = new Map<string, string[]>();
  for (const q of quotes) {
    const refId = refIdFromQuoteKey(q.key);
    if (refId) {
      const list = keysByRefId.get(refId) ?? [];
      if (!list.includes(q.key)) list.push(q.key);
      keysByRefId.set(refId, list);
    }
  }

  const currency = dominantCurrency(quotes);
  const pricedMeals: number[] = [];

  for (const entry of entries) {
    const items = entry.log_items ?? [];
    if (items.length === 0) continue;
    let mealTotal = 0;
    let allItemsPriced = true;

    for (const item of items) {
      const ref = refById.get(item.food_ref_id);
      const name = ref?.kind === "user" && ref.user_food_id
        ? userFoodName.get(ref.user_food_id)
        : ref?.kind === "catalog" && ref.catalog_food_id != null
          ? catalogName.get(ref.catalog_food_id)
          : undefined;
      const candidateKeys: string[] = [...(keysByRefId.get(item.food_ref_id) ?? [])];
      if (name) {
        candidateKeys.push(`name:${normalizedNameKey(name)}`);
      }

      const fdcId = ref?.catalog_food_id != null ? srByCatalog.get(ref.catalog_food_id) : undefined;
      let itemGrams: number | null = null;
      if (fdcId) {
        const dbMatch = FOOD_BY_FDC_ID.get(fdcId);
        if (dbMatch) itemGrams = foodItemGrams(dbMatch.id);
      }

      const gramless = item.grams == null;
      let matchedCost: number | null = null;
      for (const key of candidateKeys) {
        const dbId = foodDbIdFromQuoteKey(key);
        const keyItemGrams = itemGrams ?? foodItemGrams(dbId);
        const pick = pickQuote(quotes, {
          key,
          currency,
          storeId: null,
          asOf: String(entry.local_date).slice(0, 10),
          itemGrams: keyItemGrams,
          gramless,
        });
        if (pick.quote) {
          matchedCost = proportionalItemCost(item, pick.quote, keyItemGrams);
          if (matchedCost !== null) break;
        }
      }
      if (matchedCost === null || !Number.isFinite(matchedCost)) {
        allItemsPriced = false;
        break;
      }
      mealTotal += matchedCost;
    }

    if (allItemsPriced && mealTotal > 0) {
      pricedMeals.push(mealTotal);
    }
  }

  if (pricedMeals.length < 3) return null;
  const avg = pricedMeals.reduce((sum, v) => sum + v, 0) / pricedMeals.length;
  const roundedAvg = Math.round(avg * 100) / 100;

  return {
    public_profile_id: publicProfileId,
    metric: "avg_meal_cost",
    label: "Est. avg meal cost",
    display_value: formatMealCost(roundedAvg, currency),
    window_label: "Last 30 days",
    as_of: today,
    consent_version: consentVersion,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Counts consecutive local dates ending today or yesterday with >= 1 live logged meal OR >= 1
 * manual workout (`health_workouts` where `source_id is null` — never HealthKit workouts).
 */
async function computeActiveStreak(
  admin: SupabaseClient,
  userId: string,
  publicProfileId: string,
  today: string,
  consentVersion: number,
): Promise<BadgeUpsertRow | null> {
  const from = addIsoDays(today, -365);
  const mealRows = await readByDateChunks(from, today, async (start, end) => {
    const { data, error } = await admin
      .from("log_entries")
      .select("local_date")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .gte("local_date", start)
      .lte("local_date", end);
    if (error) throw new Error(`log_entries streak read failed: ${error.message}`);
    return (data ?? []) as { local_date: string }[];
  });

  const activeDates = new Set<string>();
  for (const row of mealRows) {
    const date = String(row.local_date).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today) {
      activeDates.add(date);
    }
  }

  // Strictly manual workouts only (`source_id is null`): never HealthKit vendor workouts.
  const workoutSince = `${addIsoDays(today, -366)}T00:00:00Z`;
  const { data: workoutRows, error: workoutErr } = await admin
    .from("health_workouts")
    .select("start_time, tz")
    .eq("user_id", userId)
    .is("source_id", null)
    .is("deleted_at", null)
    .gte("start_time", workoutSince)
    .limit(1000);

  if (workoutErr) {
    if (!isMissingTableError(workoutErr)) {
      throw new Error(`health_workouts streak read failed: ${workoutErr.message}`);
    }
  } else {
    for (const w of (workoutRows ?? []) as { start_time: string; tz: string }[]) {
      try {
        const d = localDateOf(w.start_time, w.tz || "UTC");
        if (d <= today) activeDates.add(d);
      } catch {
        // Ignore malformed workout row timestamp/zone.
      }
    }
  }

  let cursor = activeDates.has(today) ? today : addIsoDays(today, -1);
  if (!activeDates.has(cursor)) return null;

  let streak = 0;
  while (activeDates.has(cursor) && streak < 366) {
    streak += 1;
    cursor = addIsoDays(cursor, -1);
  }
  if (streak === 0) return null;

  return {
    public_profile_id: publicProfileId,
    metric: "active_streak",
    label: "Active streak",
    display_value: `${streak}-day active streak`,
    window_label: "Current streak",
    as_of: today,
    consent_version: consentVersion,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Recomputes all Flex Chips for `publicProfileId` from `userId`'s consented private data.
 * Immediately deletes any badge whose consent is missing or `enabled === false`, or whose metric
 * has insufficient non-HealthKit evidence.
 */
export async function recomputeFlexChips(
  admin: SupabaseClient,
  userId: string,
  publicProfileId: string,
  today: string,
): Promise<FlexChip[]> {
  const { data: consentData, error: consentErr } = await admin
    .from("social_metric_consents")
    .select("metric, enabled, consent_version")
    .eq("user_id", userId);
  if (consentErr) {
    throw new Error(`social_metric_consents read failed: ${consentErr.message}`);
  }

  const consents = new Map<string, ConsentRow>();
  for (const row of (consentData ?? []) as ConsentRow[]) {
    consents.set(row.metric, row);
  }

  const metricSet = new Set<string>(FLEX_METRICS);
  for (const metric of consents.keys()) metricSet.add(metric);

  const activeBadges: FlexChip[] = [];

  for (const metric of metricSet) {
    const consent = consents.get(metric);
    if (!consent || consent.enabled !== true) {
      await deleteBadge(admin, publicProfileId, metric);
      continue;
    }

    let computed: BadgeUpsertRow | null = null;
    if (metric === "weight_milestone") {
      // Never publish a weight milestone badge for minors or accounts under a RATE_HOLDS hold
      // (including eating_disorder). Setting computed = null deletes any previously stored badge.
      const eligibility = await readTargetEligibility(admin, userId, today);
      if (!eligibility.minor && eligibility.holds.length === 0) {
        computed = await computeWeightMilestone(
          admin,
          userId,
          publicProfileId,
          today,
          consent.consent_version,
        );
      }
    } else if (metric === "avg_meal_cost") {
      computed = await computeAvgMealCost(
        admin,
        userId,
        publicProfileId,
        today,
        consent.consent_version,
      );
    } else if (metric === "active_streak") {
      computed = await computeActiveStreak(
        admin,
        userId,
        publicProfileId,
        today,
        consent.consent_version,
      );
    }

    if (!computed) {
      await deleteBadge(admin, publicProfileId, metric);
      continue;
    }

    const { error: upsertErr } = await admin
      .schema("social")
      .from("profile_badges")
      .upsert(computed, { onConflict: "public_profile_id,metric" });
    if (upsertErr) {
      throw new Error(`profile_badges upsert (${metric}) failed: ${upsertErr.message}`);
    }
    activeBadges.push(toChip(computed));
  }

  return activeBadges;
}
