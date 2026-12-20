import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TargetProfile } from "@/lib/api-types";
import { HttpError } from "@/lib/server/auth";
import { fetchAllChunked } from "@/lib/server/paged-read";
import { readTargetProfileRows } from "@/lib/server/query-helpers";
import { isCalendarDate, isUuid } from "@/lib/server/validate";
import type { DayType } from "@/lib/types";

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
export { isCalendarDate as isLocalDate, isUuid };
export const isIsoInstant = (value: string): boolean =>
  ISO_INSTANT.test(value) && isCalendarDate(value.slice(0, 10)) && !Number.isNaN(Date.parse(value));
const malformed = () => new HttpError(422, "bad_request", "malformed cursor");
export const encodeTextCursor = (value: string): string => Buffer.from(value, "utf8").toString("base64url");
export function decodeTextCursor(raw: string): string {
  const value = Buffer.from(raw, "base64url").toString("utf8");
  if (!value) throw malformed();
  return value;
}
export const decodeDateCursor = (raw: string): string => {
  const v = decodeTextCursor(raw); if (!isCalendarDate(v)) throw malformed(); return v;
};
export const decodeIdCursor = (raw: string): string => {
  const v = decodeTextCursor(raw); if (!isUuid(v)) throw malformed(); return v;
};
type OverrideRow = { local_date: string; day_type_override: string | null };
export function dayTypeOverrides(rows: readonly OverrideRow[] | null | undefined): Map<string, DayType> {
  const byDate = new Map<string, DayType>();
  for (const row of rows ?? []) if (row.day_type_override) byDate.set(row.local_date, row.day_type_override as DayType);
  return byDate;
}
export async function loadDayTypeOverrides(client: SupabaseClient, userId: string, dates: readonly string[]) {
  if (dates.length === 0) return new Map<string, DayType>();
  return dayTypeOverrides(await fetchAllChunked<string, OverrideRow>([...new Set(dates)], (batch, from, to) =>
    client.from("plan_days").select("local_date, day_type_override").eq("user_id", userId)
      .in("local_date", batch).order("local_date", { ascending: true }).range(from, to)));
}
export const loadTargetProfiles = (client: SupabaseClient, userId: string, through: string | undefined) =>
  through ? readTargetProfileRows<TargetProfile>(client, userId, through) : Promise.resolve([] as TargetProfile[]);
export function profileForDate(profiles: readonly TargetProfile[], localDate: string): TargetProfile | null {
  let selected: TargetProfile | null = null;
  for (const p of profiles) { if (p.effective_from > localDate) break; selected = p; }
  return selected;
}
