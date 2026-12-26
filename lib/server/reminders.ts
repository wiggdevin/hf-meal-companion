/** The reminders of one account: the one place that reads and writes them (docs/specs/reminders.md). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ianaTimeZoneSchema } from "@/lib/health/contract";
import { REMINDER_MAX, type Reminder, type ReminderResult, type ReminderSetStatus } from "@/lib/reminders/types";
import { zoneName } from "@/lib/reminders/zone";
import { HttpError } from "@/lib/server/auth";
import { lowerUuidSchema, ok, toIso } from "@/lib/server/training-shared";
import { isCalendarDate } from "@/lib/server/validate";

const UNAVAILABLE = "Reminders are not available yet.", LOCKED = "55P03", NO_SUCH_ZONE = "22023";
export const REMINDER_REQUEST_BYTES = 4 * 1024;

/** One line. Characters that nobody sees go; the joiner stays, because it holds an emoji together. */
const oneLine = (raw: string): string => raw.normalize("NFC").replace(/(?!\u200d)\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim();
export const reminderSchema = z.strictObject({
  id: lowerUuidSchema,
  text: z.string().max(1_000).refine((t) => !/\p{Cs}/u.test(t), "unsupported character").transform(oneLine)
    .refine((t) => { const { length } = [...t]; return length > 0 && length <= REMINDER_MAX; }, `1 to ${REMINDER_MAX} characters`),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  date: z.string().refine(isCalendarDate, "a date (YYYY-MM-DD)").nullable(),
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7).transform((d) => [...new Set(d)].sort()).nullable(),
  // "+05:30" is a zone for this server, and the database reads it the other way round.
  zone: ianaTimeZoneSchema.refine((zone) => /^[a-z]/i.test(zone), "the name of a time zone").transform(zoneName),
}).refine((r) => (r.date === null) !== (r.days === null), "either a date or days of the week");
export type ReminderInput = z.output<typeof reminderSchema>;

type Row = { id: string; body: string; at_time: string; on_date: string | null; on_days: number[] | null; time_zone: string; next_at: string | null; last_at: string | null; last_result: ReminderResult | null };
const toReminder = (r: Row): Reminder => ({ id: r.id, text: r.body, time: r.at_time.slice(0, 5), date: r.on_date, days: r.on_days, zone: r.time_zone,
  nextAt: r.next_at && toIso(r.next_at), lastAt: r.last_at && toIso(r.last_at), lastResult: r.last_result });

/** The next one first, then those that are done, the last one first. */
export async function readReminders(client: SupabaseClient, userId: string): Promise<Reminder[]> {
  const rows = ok(await client.from("reminders").select("id, body, at_time, on_date, on_days, time_zone, next_at, last_at, last_result").eq("user_id", userId)
    .order("next_at", { ascending: true, nullsFirst: false }).order("last_at", { ascending: false, nullsFirst: false }).order("id", { ascending: true }).limit(200), "reminders read", UNAVAILABLE);
  return ((rows ?? []) as unknown as Row[]).map(toReminder);
}

const answerSchema = z.object({ status: z.enum(["set", "past", "full"]), next_at: z.string().nullable() });
/** Adds it, or changes the one with this id. */
export async function setReminder(admin: SupabaseClient, userId: string, r: ReminderInput): Promise<{ status: ReminderSetStatus; nextAt: string | null }> {
  const res = await admin.rpc("reminder_set", { p_user_id: userId, p_id: r.id, p_body: r.text, p_time: r.time, p_date: r.date, p_days: r.days, p_zone: r.zone });
  if (res.error?.code === LOCKED) throw new HttpError(503, "busy", "Another reminder is being saved. Try again.");
  if (res.error?.code === NO_SUCH_ZONE) throw new HttpError(400, "bad_request", "That time zone is not known.");
  const answer = answerSchema.safeParse(ok(res, "reminder set", UNAVAILABLE, true));
  if (!answer.success) throw new Error("reminder set: unreadable answer");
  return { status: answer.data.status, nextAt: answer.data.next_at && toIso(answer.data.next_at) };
}
/** Answers the reminder that went, so that it can come back, or null when there was none. */
export async function deleteReminder(admin: SupabaseClient, userId: string, id: string): Promise<Reminder | null> {
  const rows = ok(await admin.from("reminders").delete().eq("user_id", userId).eq("id", id).select("id, body, at_time, on_date, on_days, time_zone, next_at, last_at, last_result"), "reminder delete", UNAVAILABLE) as unknown as Row[] | null;
  return rows?.[0] ? toReminder(rows[0]) : null;
}
