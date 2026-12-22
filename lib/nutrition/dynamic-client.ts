// Client for Liquid Dynamic Nutrition overlay (display-only; never mutates Settings or target revisions).
import type { AccountHandle } from "@/lib/device/account";
import { cachedRead, sendJson, type CachedRead } from "@/lib/health/cached-read";
import { NIGHT_RULE } from "@/lib/health/workouts-client";
import type { LiquidDynamicResult, LiquidPreferences } from "@/lib/nutrition/liquid-dynamic-types";

export const DYNAMIC_CACHE_NAME = "nutrition_dynamic";
type FetchOpts = { fetchImpl?: typeof fetch };

export function dynamicUrl(date: string, today: string, tz: string | null): string {
  const params = new URLSearchParams({ date, today });
  if (tz) params.set("tz", tz);
  return `/api/nutrition/dynamic?${params.toString()}`;
}
export const fetchDynamic = (h: AccountHandle, date: string, today: string, tz: string | null, opts: FetchOpts = {}): Promise<CachedRead<LiquidDynamicResult>> =>
  cachedRead<LiquidDynamicResult>(h, DYNAMIC_CACHE_NAME, `${NIGHT_RULE}|${date}|${tz ?? ""}`, dynamicUrl(date, today, tz), opts);
export const fetchDynamicPreferences = async (h: AccountHandle, opts: FetchOpts = {}): Promise<LiquidPreferences> =>
  (await sendJson<LiquidPreferences>(h, "/api/nutrition/dynamic/preferences", "GET", undefined, opts)) as LiquidPreferences;
export const saveDynamicPreferences = async (h: AccountHandle, prefs: LiquidPreferences, opts: FetchOpts = {}): Promise<LiquidPreferences> =>
  (await sendJson<LiquidPreferences>(h, "/api/nutrition/dynamic/preferences", "PUT", prefs, opts)) as LiquidPreferences;
