import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acceptsProviderMode, type BillingEnv } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";
import type { CheckoutProvider } from "@/lib/server/billing/stripe";
import { syncSubscription } from "@/lib/server/billing/sync";

/**
 * Ends everything that could still charge an account, before the account is removed. Afterwards nothing
 * connects a payment to the person, so what is not proven to have ended stops the removal.
 */

export type ClosureDeps = {
  admin: SupabaseClient;
  /** Built only when there is something to end: an account that never paid can go without the provider's settings. */
  provider: () => CheckoutProvider;
  env?: BillingEnv;
};

const ATTEMPTS = 4;
/** Marks a row in `billing_checkouts` that is no checkout. No provider reference starts like this. */
const SEAL = "closing_";
const COUNTED = { count: "exact" } as const;

const unavailable = (cause: unknown) => new HttpError(502, "provider_unavailable",
  "We could not confirm that your membership has ended, so your account was not deleted. Try again.", { cause });
const paymentPending = () => new HttpError(409, "payment_pending",
  "A payment for your membership is still being processed, so your account was not deleted. Try again in a few minutes.");
/** Holds a code only: the database's message can quote the row. */
const failed = (step: string, code = "unknown") => new HttpError(500, "internal", `billing closure ${step} failed`, { cause: { code } });

type Listed = { data: unknown; error: { code?: string } | null; count: number | null };
/** Zero rows are believed only with the database's own count, because the client reports an empty 404 the same way. */
function listed<T>({ data, error, count }: Listed, step: string): T[] {
  if (error) throw failed(step, error.code);
  if (!Array.isArray(data) || count !== data.length) throw failed(step, "no_count");
  return data as T[];
}

/** Every failure of the provider reads the same: nothing is known, so nothing is deleted. */
async function asked<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (e) { throw e instanceof HttpError ? e : unavailable(e); }
}

/**
 * Closes the account's open checkout and puts a seal in its place. The database allows one open row per
 * account, so until the seal is gone no request can open another payment page. The removal takes the seal
 * and the account in one transaction, which leaves no moment in between.
 */
async function sealCheckouts({ admin, provider }: ClosureDeps, userId: string, seal: string): Promise<void> {
  const rows = () => admin.from("billing_checkouts");
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const [open] = listed<{ id: string; session_ref: string | null }>(
      await rows().select("id, session_ref", COUNTED).eq("user_id", userId).eq("state", "open"), "checkout read");
    const ref = open?.session_ref ?? null;

    if (open && ref?.startsWith(SEAL)) {
      // Left by a removal that stopped half-way, or held by one that runs now. Whoever took it last lifts it.
      const { data, error } = await rows().update({ session_ref: seal })
        .eq("id", open.id).eq("state", "open").eq("session_ref", ref).select("id");
      if (error) throw failed("seal", error.code);
      if (data.length === 1) return;
      continue;
    }
    if (open) {
      if (ref !== null && await asked(() => provider().closeCheckout(ref)) === "completed") throw paymentPending();
      // Without a session another request is opening one right now. It finds its row ended, closes the
      // session and gives out no address.
      const end = rows().update({ state: "failed" }).eq("id", open.id).eq("state", "open");
      const { error } = await (ref === null ? end.is("session_ref", null) : end.eq("session_ref", ref));
      if (error) throw failed("checkout update", error.code);
    }

    const now = new Date().toISOString();
    const { data, error } = await rows().insert({
      user_id: userId, tier: "individual", price_ref: "none", request_key: seal, session_ref: seal, created_at: now, expires_at: now,
    }).select("id");
    if (data?.length === 1) return;
    if (error?.code === "23503") return; // The account is gone already.
    // 23505: a row is open again, or the one above got its session after it was read.
    if (error?.code !== "23505") throw failed("seal", error?.code);
  }
  throw failed("seal", "too_many_changes");
}

/** Ends each running subscription at the provider now, and keeps its final state for the bookkeeping. */
async function endSubscriptions({ admin, provider, env }: ClosureDeps, userId: string): Promise<void> {
  const [customer] = listed<{ id: string }>(
    await admin.from("billing_customers").select("id", COUNTED).eq("account_id", userId), "customer read");
  if (!customer) return;
  const running = listed<{ subscription_ref: string; provider: string; mode: string }>(await admin.from("billing_subscriptions")
    .select("subscription_ref, provider, mode", COUNTED).eq("customer_id", customer.id).neq("state", "expired"), "subscription read");
  for (const { subscription_ref: ref, provider: name, mode } of running) {
    const live = mode === "live";
    if (!acceptsProviderMode(live, env)) {
      // A test subscription charges nobody. A live one does, and this server cannot end it.
      if (live) throw unavailable({ code: "subscription_mode" });
      continue;
    }
    await asked(async () => {
      // A new key each time: the provider answers a repeated key with its first answer, a failure included.
      const { endedAt } = await provider().cancel(ref, `closing-${randomUUID()}`);
      if (endedAt === null) throw unavailable({ code: "not_cancelled" });
      await syncSubscription({ admin, provider: provider(), env }, name, ref);
    });
  }
}

/**
 * Runs `remove` once nothing can charge the account any more. Throws before `remove` when that is not
 * certain. Safe to repeat after any failure: what has ended is left alone, and the rest is tried again.
 */
export async function withBillingClosed<T>(deps: ClosureDeps, userId: string, remove: () => Promise<T>): Promise<T> {
  const seal = `${SEAL}${randomUUID()}`;
  try {
    await sealCheckouts(deps, userId, seal);
    await endSubscriptions(deps, userId);
    return await remove();
  } catch (e) {
    // The account may still be there, and then it can buy again. After a removal this finds nothing.
    const lifted = await deps.admin.from("billing_checkouts").delete().eq("user_id", userId).eq("session_ref", seal)
      .then(({ error }) => !error, () => false);
    if (!lifted) console.warn("billing closure: a seal was not lifted; the next deletion takes it over");
    throw e;
  }
}
