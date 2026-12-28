/** Checkout doubles: a provider that keeps sessions in memory, and the billing tables with their unique indexes. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { BillingProviderError, KEY_IN_USE, type CheckoutProvider, type CheckoutSession } from "@/lib/server/billing/stripe";
import { makeQueryBuilder, matchFilter, type DbResult, type DbRow, type QueryState } from "../server/_helpers";

type Session = { ref: string; state: CheckoutSession["state"]; url: string; input: Parameters<CheckoutProvider["checkout"]>[0] };

/** Like the real one: a repeated idempotency key gives the first answer again, and is refused while the first call runs. */
export function fakeCheckoutProvider() {
  const sessions: Session[] = [];
  const closed: string[] = [];
  const running = new Set<string>();
  const byRef = (ref: string) => {
    const session = sessions.find((s) => s.ref === ref);
    if (!session) throw new Error("no such session");
    return session;
  };
  const unused = async () => { throw new Error("not part of a checkout"); };
  const provider: CheckoutProvider = {
    async checkout(input) {
      if (running.has(input.idempotencyKey)) throw new BillingProviderError(KEY_IN_USE);
      running.add(input.idempotencyKey);
      await new Promise((done) => setTimeout(done, 10));
      running.delete(input.idempotencyKey);
      let session = sessions.find((s) => s.input.idempotencyKey === input.idempotencyKey);
      if (!session) {
        const ref = `cs_test_${crypto.randomUUID().replaceAll("-", "")}`;
        session = { ref, state: "open", url: `https://pay.test/${ref}`, input };
        sessions.push(session);
      }
      return { sessionRef: session.ref, url: session.url };
    },
    async readCheckout(ref) {
      const { state, url } = byRef(ref);
      return state === "open" ? { state, url } : { state };
    },
    async closeCheckout(ref) {
      const session = byRef(ref);
      closed.push(ref);
      if (session.state === "completed") return "completed";
      session.state = "expired";
      return "expired";
    },
    price: unused, portal: unused, retrieve: unused, cancel: unused, currentPayment: unused, refundable: unused, movements: unused,
    verifyEvent: () => { throw new Error("not part of a checkout"); },
  };
  return { provider, sessions, closed, openSessions: () => sessions.filter((s) => s.state === "open") };
}

export type BillingTables = { billing_checkouts: DbRow[]; billing_customers: DbRow[]; billing_subscriptions: DbRow[] };

/** `before` runs ahead of each statement: return a result to answer in its place, or change the tables. */
export function fakeBillingDb(tables: BillingTables, before: (q: QueryState) => DbResult | undefined | void = () => undefined): SupabaseClient {
  const duplicate = (index: string): DbResult =>
    ({ data: null, error: { code: "23505", message: `duplicate key value violates unique constraint "${index}"` } });
  const answer = (q: QueryState): DbResult => {
    const early = before(q);
    if (early) return early;
    const name = q.table as keyof BillingTables;
    if (!(name in tables)) throw new Error(`unexpected table ${q.table}`);
    let rows: DbRow[];
    if (q.op === "insert") {
      const row: DbRow = { id: crypto.randomUUID(), session_ref: null, state: "open", ...(q.payload as DbRow) };
      if (tables[name].some((r) => r.request_key === row.request_key)) return duplicate("billing_checkouts_request_key_key");
      if (tables[name].some((r) => r.user_id === row.user_id && r.state === "open")) return duplicate("billing_checkouts_one_open");
      tables[name].push(row);
      rows = [row];
    } else {
      const either = q.orExprs.map((e) => /^session_ref\.is\.null,session_ref\.eq\.(\w+)$/.exec(e)![1]);
      rows = tables[name].filter((r) => q.filters.every((f) => matchFilter(r, f))
        && either.every((ref) => r.session_ref === null || r.session_ref === ref));
      if (q.op === "update") for (const row of rows) Object.assign(row, q.payload);
      if (q.op === "delete") tables[name] = tables[name].filter((r) => !rows.includes(r));
    }
    // Copies, because a row that was read does not change when the table does.
    const data = rows.map((r) => ({ ...r }));
    return { data: q.mode === "many" ? data : data[0] ?? null, error: null };
  };
  return { from: (table: string) => makeQueryBuilder(answer, table) } as unknown as SupabaseClient;
}
