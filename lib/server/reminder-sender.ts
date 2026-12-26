/** Sends the reminders that are due (docs/specs/reminders.md). The database moves each one on before this sends it, so none comes twice. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import type { ReminderResult } from "@/lib/reminders/types";
import { chunk } from "@/lib/server/paged-read";
import { deliver, type Device } from "@/lib/server/phone-message";
import { ok } from "@/lib/server/training-shared";
import type { VapidKeys } from "@/lib/server/vapid";

type Due = { user_id: string; id: string; body: string; at_time: string; due_at: string; late: boolean };
type Phone = Device & { id: string; user_id: string; show_words: boolean };
type Deps = { site: string; fetch?: typeof fetch; now?: () => number; wait?: (ms: number) => Promise<void> };
export type SendRun = Record<ReminderResult, number>;
/** Two groups of 20 take 25 seconds when no service answers, so a pass that starts in time also ends in time (`maxDuration` of the job). */
const PASS = 40, AT_ONCE = 20, START_MS = 25_000;
/** After an hour a reminder is not sent any more, so no service holds one longer than that. */
const WORTH_MS = 3_600_000, LEAST_S = 60;
const UNAVAILABLE = "Reminders are not available yet.";

/** What the lock screen says. Their words only where they turned that on. */
export const messageOf = (due: Pick<Due, "id" | "body" | "at_time">, words: boolean): string =>
  JSON.stringify({ id: due.id, body: words ? due.body : `Your reminder for ${clock12(due.at_time)}. Tap to read it.` });

async function phonesOf(admin: SupabaseClient, userIds: string[]): Promise<Phone[]> {
  return (ok(await admin.from("notification_devices").select("id, user_id, endpoint, p256dh, auth, show_words").in("user_id", userIds).is("gone_at", null), "notification devices read", UNAVAILABLE) ?? []) as unknown as Phone[];
}

export async function sendDueReminders(admin: SupabaseClient, keys: VapidKeys, deps: Deps): Promise<SendRun> {
  const { now = Date.now, ...how } = deps, run: SendRun = { sent: 0, no_phone: 0, failed: 0, missed: 0 }, startedAt = now();

  const sendOne = async (due: Due, phones: readonly Phone[]): Promise<ReminderResult> => {
    const keepS = Math.max(LEAST_S, Math.floor((Date.parse(due.due_at) + WORTH_MS - now()) / 1_000));
    const answers = await Promise.all(phones.map(async (phone) => {
      const answer = await deliver(phone, messageOf(due, phone.show_words), keys, { ...how, keepS });
      // It is marked and not deleted, so that this phone can come back with a new address (renewAddress in lib/reminders/phone.ts).
      // The key is named too: the same browser may have turned reminders on again a moment ago.
      if (answer === "gone") await admin.from("notification_devices").update({ gone_at: new Date(now()).toISOString() }).eq("id", phone.id).eq("p256dh", phone.p256dh);
      return answer;
    }));
    return answers.includes("sent") ? "sent" : answers.includes("failed") ? "failed" : "no_phone";
  };

  do {
    const claimed = (ok(await admin.rpc("reminders_claim", { p_max: PASS }), "reminders claim", UNAVAILABLE, true) ?? []) as unknown as Due[];
    const inTime = claimed.filter((due) => !due.late);
    run.missed += claimed.length - inTime.length;
    for (const group of chunk(inTime, AT_ONCE)) {
      const phones = await phonesOf(admin, [...new Set(group.map((due) => due.user_id))]).catch(() => null);
      await Promise.all(group.map(async (due) => {
        const result = phones ? await sendOne(due, phones.filter((phone) => phone.user_id === due.user_id)) : "failed";
        run[result] += 1;
        // Only for the time that was sent now: the person may have changed the reminder meanwhile.
        const { error } = await admin.from("reminders").update({ last_result: result }).eq("user_id", due.user_id).eq("id", due.id).eq("last_at", due.due_at);
        if (error) console.error("the result of a reminder is not stored", { result, code: error.code });
      }));
    }
    if (claimed.length < PASS) break;
  } while (now() - startedAt < START_MS);
  return run;
}
