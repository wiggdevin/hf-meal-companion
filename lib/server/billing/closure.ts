import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acceptsProviderMode, type BillingEnv } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";
import type { CheckoutProvider } from "@/lib/server/billing/stripe";
import { syncSubscription } from "@/lib/server/billing/sync";
import { isMissingSchemaOrTable } from "@/lib/server/query-helpers";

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
/** A seal belongs to one deletion for this long, which is more than the route may run. After that it was left behind. */
const SEAL_MS = 2 * 60_000;
const TABLES = ["billing_checkouts", "billing_customers", "billing_subscriptions"] as const;
const COUNTED = { count: "exact" } as const;
/** The name the webhook stores with each customer. */
const PROVIDER = "stripe";

const unavailable = (cause: unknown) => new HttpError(502, "provider_unavailable",
  "We could not confirm that your membership has ended, so your account was not deleted. Try again.", { cause });
const alreadyRunning = () => new HttpError(409, "deletion_running",
  "Your account is already being deleted. Try again in a few minutes.");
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

const sealedUntil = () => new Date(Date.now() + SEAL_MS).toISOString();

type OpenCheckout = { id: string; session_ref: string | null; expires_at: string };
async function openCheckout(admin: SupabaseClient, userId: string): Promise<OpenCheckout | undefined> {
  return listed<OpenCheckout>(await admin.from("billing_checkouts")
    .select("id, session_ref, expires_at", COUNTED).eq("user_id", userId).eq("state", "open"), "checkout read")[0];
}

type Running = { id: string; subscription_ref: string; provider: string; mode: string };
async function runningSubscriptions(admin: SupabaseClient, userId: string): Promise<Running[]> {
  const [customer] = listed<{ id: string }>(
    await admin.from("billing_customers").select("id", COUNTED).eq("account_id", userId), "customer read");
  if (!customer) return [];
  return listed<Running>(await admin.from("billing_subscriptions")
    .select("id, subscription_ref, provider, mode", COUNTED).eq("customer_id", customer.id).neq("state", "expired"), "subscription read");
}

/**
 * Whether this database has the billing tables. Asked while membership is switched off, when an account can
 * still have a subscription, or a checkout that is being opened. False only when all of them are reported
 * missing; one alone can be a stale answer, and then nothing is known.
 */
export async function hasBillingTables(admin: SupabaseClient): Promise<boolean> {
  const answers = await Promise.all(TABLES.map((table) => admin.from(table).select("id").limit(1)));
  const missing = answers.filter(({ error }) => isMissingSchemaOrTable(error)).length;
  if (missing === TABLES.length) return false;
  const error = answers.find((answer) => answer.error)?.error;
  if (error) throw failed("table check", error.code);
  return true;
}

/**
 * True when the subscription belongs to another provider customer than the one stored for the account. It can
 * never be stored then, however often it is tried.
 */
function isOtherCustomer(e: unknown): boolean {
  if (!(e instanceof HttpError) || e.message !== "billing customer link failed") return false;
  return ["23505", "other_account"].includes((e.cause as { code?: string } | undefined)?.code ?? "");
}

/** Ends one subscription at the provider now, then stores its final state for the bookkeeping. `id`: its row, if it has one. */
async function endSubscription({ admin, provider, env }: ClosureDeps, name: string, ref: string, id?: string): Promise<void> {
  await asked(async () => {
    // A new key each time: the provider answers a repeated key with its first answer, a failure included.
    const { endedAt } = await provider().cancel(ref, `closing-${randomUUID()}`);
    if (endedAt === null) throw unavailable({ code: "not_cancelled" });
    if (id !== undefined) {
      // Its access goes before its end is stored. Otherwise the email job, which runs every minute, could still
      // write to the person that the membership has ended and that the account is still there.
      const { error } = await admin.from("billing_entitlements").delete().eq("source_ref", id);
      if (error) throw failed("access delete", error.code);
    }
    try {
      await syncSubscription({ admin, provider: provider(), env }, name, ref);
    } catch (e) {
      // It has ended, so nothing charges the account any more. Only its bookkeeping is missing here.
      if (!isOtherCustomer(e)) throw e;
      console.error("billing closure: an ended subscription has another customer and was not stored", (e as HttpError).cause);
    }
  });
}

/**
 * Makes sure that nobody can pay through a session, and ends what somebody already paid for through it. That
 * is asked of the provider and waits for no payment event, which may never come.
 */
async function endSession(deps: ClosureDeps, sessionRef: string): Promise<"failed" | "completed"> {
  const ended = await asked(() => deps.provider().closeCheckout(sessionRef));
  if (ended === "expired") return "failed";
  const session = await asked(() => deps.provider().readCheckout(sessionRef));
  if (session.state !== "completed" || !session.subscriptionRef) throw unavailable({ code: "subscription_unnamed" });
  await endSubscription(deps, PROVIDER, session.subscriptionRef);
  return "completed";
}

/**
 * Closes the account's open checkout and puts a seal in its place. The database allows one open row per
 * account, so until the seal is gone no request can open another payment page, also after its time has run
 * out. The removal takes the seal and the account in one transaction, which leaves no moment in between.
 */
async function sealCheckouts(deps: ClosureDeps, userId: string, seal: string): Promise<void> {
  const { admin } = deps;
  const rows = () => admin.from("billing_checkouts");
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const open = await openCheckout(admin, userId);
    const ref = open?.session_ref ?? null;

    if (open && ref?.startsWith(SEAL)) {
      // Two deletions may not share a seal: the one that fails would lift it under the one that goes on.
      if (Date.parse(open.expires_at) > Date.now()) throw alreadyRunning();
      const { data, error } = await rows().update({ session_ref: seal, expires_at: sealedUntil() })
        .eq("id", open.id).eq("state", "open").eq("session_ref", ref).select("id");
      if (error) throw failed("seal", error.code);
      if (data.length === 1) return;
      continue;
    }
    if (open) {
      // Without a session another request is opening one right now. It finds its row ended, closes the
      // session and gives out no address.
      const state = ref === null ? "failed" : await endSession(deps, ref);
      const end = rows().update({ state }).eq("id", open.id).eq("state", "open");
      const { error } = await (ref === null ? end.is("session_ref", null) : end.eq("session_ref", ref));
      if (error) throw failed("checkout update", error.code);
    }

    const { data, error } = await rows().insert({
      user_id: userId, tier: "individual", price_ref: "none", request_key: seal, session_ref: seal, expires_at: sealedUntil(),
    }).select("id");
    if (data?.length === 1) return;
    if (error?.code === "23503") return; // The account is gone already.
    // 23505: a row is open again, or the one above got its session after it was read.
    if (error?.code !== "23505") throw failed("seal", error?.code);
  }
  throw failed("seal", "too_many_changes");
}

async function endSubscriptions(deps: ClosureDeps, userId: string): Promise<void> {
  for (const { id, subscription_ref: ref, provider: name, mode } of await runningSubscriptions(deps.admin, userId)) {
    const live = mode === "live";
    if (acceptsProviderMode(live, deps.env)) await endSubscription(deps, name, ref, id);
    // A test subscription charges nobody. A live one does, and this server cannot end it.
    else if (live) throw unavailable({ code: "subscription_mode" });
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
    if (!lifted) console.warn("billing closure: a seal was not lifted; a later deletion takes it over");
    throw e;
  }
}
