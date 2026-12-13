/**
 * Client side of Liquid Dynamic Nutrition (Lane 4). The read is the server's overlay for one date;
 * its offline copy is that answer for that date only, shown with its age. It is display data: it
 * never writes `Settings.activeTargetProfile`, the target cache or the revision history, and the
 * plan keeps reading the server revision.
 */
import type { AccountHandle } from "@/lib/device/account";
import { cachedRead, sendJson, type CachedRead } from "@/lib/health/cached-read";
import type { LiquidDynamicResult, LiquidPreferences } from "@/lib/nutrition/liquid-dynamic-types";

export const DYNAMIC_CACHE_NAME = "nutrition_dynamic";

type FetchOpts = { fetchImpl?: typeof fetch };

export function dynamicUrl(date: string, today: string, tz: string | null): string {
  const params = new URLSearchParams({ date, today });
  if (tz) params.set("tz", tz);
  return `/api/nutrition/dynamic?${params.toString()}`;
}

export function fetchDynamic(h: AccountHandle, date: string, today: string, tz: string | null,
  opts: FetchOpts = {}): Promise<CachedRead<LiquidDynamicResult>> {
  return cachedRead<LiquidDynamicResult>(h, DYNAMIC_CACHE_NAME, date, dynamicUrl(date, today, tz), opts);
}

export async function fetchDynamicPreferences(h: AccountHandle, opts: FetchOpts = {}): Promise<LiquidPreferences> {
  const prefs = await sendJson<LiquidPreferences>(h, "/api/nutrition/dynamic/preferences", "GET", undefined, opts);
  return prefs as LiquidPreferences;
}

export async function saveDynamicPreferences(h: AccountHandle, prefs: LiquidPreferences,
  opts: FetchOpts = {}): Promise<LiquidPreferences> {
  const saved = await sendJson<LiquidPreferences>(h, "/api/nutrition/dynamic/preferences", "PUT", prefs, opts);
  return saved as LiquidPreferences;
}
