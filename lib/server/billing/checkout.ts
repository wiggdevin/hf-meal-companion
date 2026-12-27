import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PaidTier } from "@/lib/billing/catalog";
import { acceptsProviderMode, type BillingEnv } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";
import { BillingProviderError, KEY_IN_USE, type CheckoutProvider } from "@/lib/server/billing/stripe";

export type CheckoutDeps = {
  admin: SupabaseClient;
  provider: CheckoutProvider;
  now: () => Date;
  env?: BillingEnv;
  /** Replaced in tests. */
  wait?: (ms: number) => Promise<void>;
};
export type CheckoutRequest = { userId: string; tier: PaidTier; priceRef: string; requestKey: string };

type Row = {
  id: string; tier: string; price_ref: string; request_key: string; session_ref: string | null;
  state: "open" | "completed" | "expired" | "failed"; created_at: string;
};
const COLUMNS = "id, tier, price_ref, request_key, session_ref, state, created_at";

/**
 * A provider session lives 24 hours from the moment the provider opens it. A row whose session is not
 * known may be taken up again for RESUME_MS only, so its session always ends before `expires_at`.
 */
const LIFETIME_MS = 25 * 60 * 60_000;
export const RESUME_MS = 45 * 60_000;
const ATTEMPTS = 4;
/** How often, and how long each time, a request waits for another one that is opening the same session. */
const WAITS = 10;
const WAIT_MS = 750;
const pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });

const staleRequest = () => new HttpError(400, "invalid_request", "This checkout can no longer be used. Start again.");
const alreadyMember = () => new HttpError(409, "already_member", "This account already has a membership.");
const unavailable = (cause?: unknown) =>
  new HttpError(502, "provider_unavailable", "Checkout is not available right now. Try again.", { cause });
const dbFailed = (step: string, error: { code?: string } | null) =>
  new HttpError(500, "internal", `checkout ${step} failed`, { cause: { code: error?.code ?? "unknown" } });

/**
 * Gives the account the address of its one open checkout and opens one when there is none.
 *
 * - The database allows one open row per account, so of two requests at once one opens it and the other
 *   gets the same session.
 * - While another request is opening the session, this one waits for it and never ends its row.
 * - An address is given out only after its session is stored. A session that cannot be stored is closed at
 *   the provider, so nobody can pay through a checkout this server does not know.
 * - A session somebody already paid through keeps its row open until the payment event marks it completed.
 *   Until then the account cannot start a second purchase.
 */
export async function startCheckout(deps: CheckoutDeps, request: CheckoutRequest): Promise<{ url: string }> {
  const { admin, provider } = deps;
  const { userId, tier, priceRef, requestKey } = request;
  const rows = () => admin.from("billing_checkouts");

  async function find(column: "request_key" | "state" | "id", value: string): Promise<Row | null> {
    const { data, error } = await rows().select(COLUMNS).eq("user_id", userId).eq(column, value).maybeSingle();
    if (error) throw dbFailed("read", error);
    return data as Row | null;
  }

  /** The account's provider customer, if it has one. Refuses an account whose subscription has not ended. */
  async function customerWithoutMembership(): Promise<string | undefined> {
    const customer = await admin.from("billing_customers").select("id, customer_ref, mode").eq("account_id", userId).maybeSingle();
    if (customer.error) throw dbFailed("customer read", customer.error);
    if (!customer.data) return undefined;
    const running = await admin.from("billing_subscriptions").select("id")
      .eq("customer_id", customer.data.id).neq("state", "expired").limit(1);
    if (running.error) throw dbFailed("subscription read", running.error);
    if (running.data.length > 0) throw alreadyMember();
    if (!acceptsProviderMode(customer.data.mode === "live", deps.env)) throw unavailable({ code: "customer_mode" });
    return customer.data.customer_ref as string;
  }

  /** Ends an open row, unless another request has changed its session since it was read. */
  async function finish(row: Row, state: "expired" | "failed"): Promise<void> {
    const update = rows().update({ state }).eq("id", row.id).eq("user_id", userId).eq("state", "open");
    const { error } = await (row.session_ref === null ? update.is("session_ref", null) : update.eq("session_ref", row.session_ref));
    if (error) throw dbFailed("update", error);
  }

  /** Makes sure nobody can still pay through a row, then ends it. */
  async function withdraw(row: Row): Promise<void> {
    if (row.session_ref !== null) {
      const ended = await provider.closeCheckout(row.session_ref).catch((e: unknown) => { throw unavailable(e); });
      if (ended === "completed") throw alreadyMember();
    }
    await finish(row, "failed");
  }

  async function insert(): Promise<Row | null> {
    const now = deps.now().getTime();
    const { data, error } = await rows().insert({
      user_id: userId, tier, price_ref: priceRef, request_key: requestKey,
      created_at: new Date(now).toISOString(), expires_at: new Date(now + LIFETIME_MS).toISOString(),
    }).select(COLUMNS).single();
    if (!error) return data as Row;
    if (error.code === "23503") throw new HttpError(401, "sign_in", "Sign in to continue.");
    if (error.code !== "23505") throw dbFailed("insert", error);
    // Another request of this account was first, or the key belongs to another account.
    if (/request_key/.test(error.message) && !await find("request_key", requestKey)) throw staleRequest();
    return null;
  }

  async function store(row: Row, sessionRef: string): Promise<boolean> {
    const { data } = await rows().update({ session_ref: sessionRef }).eq("id", row.id).eq("user_id", userId)
      .eq("state", "open").or(`session_ref.is.null,session_ref.eq.${sessionRef}`).select("id");
    if (data?.length === 1) return true;
    // The answer to the write can get lost, so look before the session is closed.
    const stored = await find("id", row.id).catch(() => null);
    return stored?.state === "open" && stored.session_ref === sessionRef;
  }

  /**
   * Opens the session of a row. The key is the row's own, so a repeat gives the same session.
   * Null while another request is opening it: the row is that request's to finish.
   */
  async function open(row: Row, customerRef: string | undefined): Promise<{ sessionRef: string; url: string } | null> {
    let session: { sessionRef: string; url: string };
    try {
      session = await provider.checkout({
        checkoutRef: row.id, priceRef: row.price_ref, idempotencyKey: `checkout-${row.id}`, ...(customerRef ? { customerRef } : {}),
      });
    } catch (e) {
      if (e instanceof BillingProviderError && e.code === KEY_IN_USE) return null;
      // If a session was opened after all, nobody has its address.
      await finish(row, "failed");
      throw unavailable(e);
    }
    if (await store(row, session.sessionRef)) return session;
    let cause: unknown = { code: "session_not_stored" };
    try { await provider.closeCheckout(session.sessionRef); } catch (e) { cause = e; }
    await finish(row, "failed").catch(() => undefined);
    throw unavailable(cause);
  }

  let waits = 0;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const mine = await find("request_key", requestKey);
    if (mine?.state === "completed" || mine?.state === "expired") {
      await customerWithoutMembership();
      throw staleRequest();
    }
    if (mine?.state === "failed") {
      // Nobody can pay through a failed row, so the same request may try again with a new one.
      const { error } = await rows().delete().eq("id", mine.id).eq("user_id", userId).eq("state", "failed");
      if (error) throw dbFailed("delete", error);
    }

    const found = mine?.state === "open" ? mine : await find("state", "open");
    if (found) {
      const tooOld = found.session_ref === null && deps.now().getTime() - Date.parse(found.created_at) > RESUME_MS;
      if (tooOld || found.tier !== tier || found.price_ref !== priceRef) { await withdraw(found); continue; }
    }
    const row = found ?? await insert();
    if (!row) continue;

    // After the row, not before: from here no other request can open a checkout for this account, and a
    // purchase that ended an earlier row has already written its subscription.
    let customerRef: string | undefined;
    try {
      customerRef = await customerWithoutMembership();
    } catch (e) {
      if (!found) await finish(row, "failed");
      else if (e instanceof HttpError && e.code === "already_member") {
        // The answer stays "already a member" when the close fails; the next request tries it again.
        await withdraw(row).catch(() => console.warn("billing checkout: a member's open session was not closed"));
      }
      throw e;
    }

    const opened = row.session_ref === null ? await open(row, customerRef) : null;
    if (row.session_ref === null && opened === null) {
      if (waits >= WAITS) throw unavailable({ code: KEY_IN_USE });
      waits += 1;
      attempt -= 1; // A wait is not a failed attempt.
      await (deps.wait ?? pause)(WAIT_MS);
      continue;
    }
    if (!found && opened) return { url: opened.url };

    // The session was opened before this request, so ask what became of it.
    const sessionRef = opened?.sessionRef ?? row.session_ref!;
    const session = await provider.readCheckout(sessionRef).catch((e: unknown) => { throw unavailable(e); });
    if (session.state === "open") return { url: session.url };
    if (session.state === "completed") throw alreadyMember();
    await finish({ ...row, session_ref: sessionRef }, "expired");
  }
  throw unavailable({ code: "too_many_changes" });
}
