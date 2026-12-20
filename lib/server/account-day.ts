/**
 * Account day chain: clientDay (if plausible) -> account time_zone -> requestZone -> UTC (logged).
 * Never consults HEALTH_TZ or raw UTC ISO slicing.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIanaTimeZone } from "@/lib/health/contract";

export const ACCOUNT_DAY_LAST_RESORT_ZONE = "UTC";
export type AccountDaySource = "client_day" | "account_zone" | "request_zone" | "utc_last_resort";
export type AccountDay = { date: string; zone: string | null; source: AccountDaySource };
export type AccountDayInput = {
  purpose: string; storedZone?: string | null; requestZone?: string | null;
  clientDay?: unknown; now?: Date;
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export const isoDateIn = (zone: string, now: Date = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

export function plausibleClientDay(day: unknown, now: Date = new Date()): string | null {
  if (typeof day !== "string" || !ISO_DAY.test(day)) return null;
  const at = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== day) return null;
  const utcDay = Date.parse(`${isoDateIn(ACCOUNT_DAY_LAST_RESORT_ZONE, now)}T00:00:00Z`);
  return Math.abs(at - utcDay) <= DAY_MS ? day : null;
}

export function resolveAccountDay(input: AccountDayInput): AccountDay {
  const now = input.now ?? new Date();
  const clientDay = plausibleClientDay(input.clientDay, now);
  if (clientDay) return { date: clientDay, zone: null, source: "client_day" };
  for (const [zone, source] of [[input.storedZone, "account_zone"], [input.requestZone, "request_zone"]] as const) {
    if (isIanaTimeZone(zone)) return { date: isoDateIn(zone, now), zone, source };
  }
  console.warn(`account-day: ${input.purpose} has no account or request zone; dating by ${ACCOUNT_DAY_LAST_RESORT_ZONE} (last resort)`);
  return { date: isoDateIn(ACCOUNT_DAY_LAST_RESORT_ZONE, now), zone: ACCOUNT_DAY_LAST_RESORT_ZONE, source: "utc_last_resort" };
}

export const addIsoDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export async function readAccountZoneStrict(client: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await client.from("user_settings").select("time_zone").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`account-day: time zone read failed: ${error.message ?? "unknown"}`);
  const zone = (data as { time_zone?: unknown } | null)?.time_zone;
  return typeof zone === "string" && zone.trim() !== "" ? zone : null;
}

export async function readAccountZone(client: SupabaseClient, userId: string): Promise<string | null> {
  try { return await readAccountZoneStrict(client, userId); }
  catch (e) { console.warn(e instanceof Error ? e.message : "account-day: time zone read failed: unknown"); return null; }
}

export async function accountDay(
  client: SupabaseClient, userId: string, input: Omit<AccountDayInput, "storedZone">,
): Promise<AccountDay> {
  if (plausibleClientDay(input.clientDay, input.now ?? new Date())) return resolveAccountDay(input);
  return resolveAccountDay({ ...input, storedZone: await readAccountZone(client, userId) });
}
