import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProviderEvent } from "@/lib/billing/contracts";
import { HttpError } from "@/lib/server/auth";

/**
 * The one place that accepts, claims and finishes payment events. `billing_events` is both the record and
 * the queue: a row with no `processed_at` is still to do. Only the fields of `ProviderEvent` are stored.
 */

/** An event leased to one caller. Pass it back unchanged to `finishEvent` or `retryEvent`. */
export type ClaimedEvent = ProviderEvent & {
  provider: string;
  /** How often this event was handed out, this time included. Proves that the lease is still ours. */
  attempts: number;
};

type EventRow = {
  provider: string; event_ref: string; event_type: string; object_ref: string; mode: string;
  occurred_at: string; attempts: number;
};

const RETRY_FIRST_SECONDS = 60;
const RETRY_MAX_SECONDS = 6 * 3600;

/** Keeps the database's code and drops its message, which can quote the row. */
function check(error: { code?: string } | null, step: string): void {
  if (error) throw new HttpError(500, "internal", `billing event ${step} failed`, { cause: { code: error.code } });
}

/** Stores a verified event once. Resolves only when the row is durable, so the provider may be answered. */
export async function acceptEvent(
  admin: SupabaseClient, provider: string, event: ProviderEvent,
): Promise<"stored" | "duplicate"> {
  const { data, error } = await admin.from("billing_events").upsert({
    provider, event_ref: event.ref, event_type: event.type, object_ref: event.objectRef,
    mode: event.live ? "live" : "test", occurred_at: event.createdAt,
  }, { onConflict: "provider,event_ref", ignoreDuplicates: true }).select("event_ref");
  check(error, "accept");
  return (data ?? []).length > 0 ? "stored" : "duplicate";
}

/**
 * Leases up to `limit` (1 to 100) events that are due, for `leaseSeconds` (10 to 900). Callers at the same
 * time never get the same event. One that is neither finished nor delayed comes back when its lease ends.
 */
export async function claimEvents(
  admin: SupabaseClient, options: { limit: number; leaseSeconds: number },
): Promise<ClaimedEvent[]> {
  const { data, error } = await admin.rpc("billing_claim_events", {
    p_limit: options.limit, p_lease_seconds: options.leaseSeconds,
  });
  check(error, "claim");
  return ((data ?? []) as EventRow[]).map((row) => ({
    provider: row.provider, ref: row.event_ref, type: row.event_type, objectRef: row.object_ref,
    createdAt: new Date(row.occurred_at).toISOString(), live: row.mode === "live", attempts: row.attempts,
  }));
}

/** Writes only while the event is unfinished and was not handed out again since `event` was claimed. */
async function settle(
  admin: SupabaseClient, event: ClaimedEvent, values: Record<string, string | null>, step: string,
): Promise<boolean> {
  const { data, error } = await admin.from("billing_events").update(values)
    .eq("provider", event.provider).eq("event_ref", event.ref)
    .eq("attempts", event.attempts).is("processed_at", null).select("event_ref");
  check(error, step);
  return (data ?? []).length > 0;
}

/**
 * Marks a claimed event as done. `outcome` is a short code such as "applied", never a message.
 * False: someone else has the event now or finished it, and nothing was written.
 */
export async function finishEvent(
  admin: SupabaseClient, event: ClaimedEvent, outcome: string, now: Date = new Date(),
): Promise<boolean> {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(outcome)) throw new Error("billing event outcome must be a short code");
  return settle(admin, event, { processed_at: now.toISOString(), outcome, retry_at: null, lease_until: null }, "finish");
}

/** Seconds until the next try: one minute, doubled for each attempt, at most six hours. */
export const retryDelaySeconds = (attempts: number): number =>
  Math.min(RETRY_FIRST_SECONDS * 2 ** Math.max(attempts - 1, 0), RETRY_MAX_SECONDS);

/**
 * Gives a claimed event back for a later try. An event is never given up: it waits longer each time.
 * False has the same meaning as in `finishEvent`.
 */
export async function retryEvent(admin: SupabaseClient, event: ClaimedEvent, now: Date = new Date()): Promise<boolean> {
  const retryAt = new Date(now.getTime() + retryDelaySeconds(event.attempts) * 1000).toISOString();
  return settle(admin, event, { retry_at: retryAt, lease_until: null }, "retry");
}
