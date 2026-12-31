/** Shared prices (20270206090000) on a throwaway Postgres: only who said yes counts, three people at least, and nothing of a person comes out. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";

const UP = "20270206090000_shopping_shared_prices.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const PRELUDE = `
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key, created_at timestamptz not null default now() - interval '30 days');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;`;
const user = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`, receipt = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Cell = { scope: string; chain: string; food: string | null; ratio: number; people: number; month: string };

describe.skipIf(!HAS_PG)("shared prices on Postgres", () => {
  let pg: TempPg, next = 0;
  const server = (sql: string) => pg.must(sql, { role: "service_role" });
  /** One receipt with a price for each ratio, and the yes of its person unless `quiet`. */
  const buys = (who: number, ratios: Record<string, number>, { chain = "Aldi" as string | null, state = "IL" as string | null, ago = 5, quiet = false } = {}) => {
    const id = receipt(++next); save(who, id, ratios, !quiet, { chain, state, ago });
    return id;
  };
  const save = (who: number, id: string, ratios: Record<string, number>, yes: boolean | null, { chain = "Aldi" as string | null, state = "IL" as string | null, ago = 5 } = {}): { status: string; shared: boolean } => {
    const lines = Object.entries(ratios).map(([food, r]) => ({ food_key: `name:${food}`, name: food, basis: "package", amount: 3, quantity: 1, unit: "lb", grams_per_unit: 453.6, average_key: food, average_ratio: r }));
    return JSON.parse(server(`select public.shopping_receipt_save('${user(who)}', '${id}', 'f', 'Store', ${chain ? `'${chain}'` : "null"}, ${state ? `'${state}'` : "null"}, 'USD', now() - interval '${ago} days', '${JSON.stringify(lines)}'::jsonb, ${yes})`));
  };
  const cells = (state: string | null = "IL", chains = "Aldi,Lidl"): Cell[] => JSON.parse(server(`select public.shopping_shared_prices(string_to_array('${chains}', ','), ${state ? `'${state}'` : "null"}, '{"IL": 100, "WI": 100, "HI": 125}')`));
  const level = (state?: string | null, chain = "Aldi", scope = "state") => cells(state).find((c) => c.scope === scope && c.chain === chain && c.food === null);
  beforeAll(() => { pg = startTempPg("shared-prices-", { prelude: PRELUDE, files: ["20270111090000_shopping_price_book.sql", "20270205090000_shopping_receipts.sql"] }); pg.mustApply(UP); });
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must(`truncate public.user_price_quotes; delete from auth.users; insert into auth.users select ('aaaaaaaa-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 30) n`));

  it("answers from three people on, and not before", () => {
    for (const who of [1, 2]) buys(who, { eggs: 0.8, milk: 0.8, rice: 0.8 });
    buys(2, { eggs: 0.8, milk: 0.8, rice: 0.8 });
    expect(cells(), "two people, three receipts").toEqual([]);
    buys(3, { eggs: 0.8, milk: 0.8, rice: 0.8 });
    expect(level()).toEqual({ scope: "state", chain: "Aldi", food: null, ratio: 0.8, people: 3, month: expect.stringMatching(/^\d{4}-\d{2}$/) });
    expect(cells().map((c) => `${c.scope} ${c.food}`)).toEqual(["state null", "state eggs", "state milk", "state rice", "us null", "us eggs", "us milk", "us rice"]);
  });
  it("counts only who said yes, and forgets who takes it back, removes the receipt or leaves", () => {
    for (const who of [1, 2, 3]) buys(who, { eggs: 1, milk: 1, rice: 1 });
    const fourth = buys(4, { eggs: 1, milk: 1, rice: 1 }, { quiet: true });
    expect(pg.must("select count(*) from public.user_price_quotes where shared")).toBe("9");
    const quiet = (sql: string) => { const was = cells().length; server(sql); return [was, cells().length]; };
    expect(quiet(`select public.shopping_receipts_share('${user(3)}', null, false)`)).toEqual([8, 0]);
    expect(quiet(`select public.shopping_receipts_share('${user(4)}', '${fourth}', true)`)).toEqual([0, 8]);
    expect(quiet(`select public.shopping_receipt_remove('${user(4)}', '${fourth}')`)).toEqual([8, 0]);
    server(`select public.shopping_receipts_share('${user(3)}', null, true)`); expect(cells()).toHaveLength(8);
    pg.must(`delete from auth.users where id = '${user(1)}'`); expect(cells()).toEqual([]);
  });
  it("lets the middle person decide, each once, so that nobody moves a price alone", () => {
    for (const [who, r] of [[1, 0.9], [2, 1], [3, 1.1]] as const) buys(who, { eggs: r, milk: r, rice: r });
    for (let i = 0; i < 5; i += 1) buys(3, { eggs: 4, milk: 4, rice: 4 });
    expect(level()!.ratio).toBe(1);
  });
  it("gives no exact price: the ratio comes in steps of 0.05", () => {
    for (const [who, r] of [[1, 0.25], [2, 0.813], [3, 1.127]] as const) buys(who, { eggs: r, milk: r, rice: r });
    expect(cells().map((c) => c.ratio)).toEqual(Array(8).fill(0.8));
  });
  it("counts no account that is younger than 14 days", () => {
    for (const who of [1, 2, 3]) buys(who, { eggs: 1, milk: 1, rice: 1 });
    pg.must(`update auth.users set created_at = now() - interval '13 days' where id = '${user(3)}'`); expect(cells()).toEqual([]);
    pg.must(`update auth.users set created_at = now() - interval '15 days' where id = '${user(3)}'`); expect(cells()).toHaveLength(8);
  });
  it("keeps the yes or no of the receipt: a no always counts, and a late yes never undoes it", () => {
    const id = receipt(500), foods = { eggs: 1 }, stop = () => server(`select public.shopping_receipts_share('${user(1)}', null, false)`);
    expect(save(1, id, foods, true)).toMatchObject({ status: "created", shared: true });
    expect(save(1, id, foods, true)).toMatchObject({ status: "existing", shared: true });
    expect(save(1, id, foods, null), "sharing is not on offer").toMatchObject({ status: "existing", shared: true });
    expect(save(1, id, foods, false)).toMatchObject({ status: "existing", shared: false });
    expect(save(1, id, foods, true)).toMatchObject({ status: "existing", shared: false });
    const second = receipt(501); save(1, second, foods, true); stop(); expect(save(1, second, foods, true).shared, "after a stop for all").toBe(false);
    expect([save(1, receipt(502), foods, false), save(1, receipt(503), foods, null)].map((r) => r.shared)).toEqual([false, false]);
    save(1, receipt(504), foods, true); server(`select public.shopping_receipt_remove('${user(1)}', '${receipt(504)}')`);
    expect(save(1, receipt(504), foods, true)).toMatchObject({ status: "existing", removed: true, shared: false });
  });
  it("brings the prices of a dear state to the US level, and leaves out a receipt without its state", () => {
    for (const who of [1, 2, 3]) buys(who, { eggs: 1.25, milk: 1.25, rice: 1.25 }, { state: "HI" });
    expect([level("HI")!.ratio, level("IL", "Aldi", "us")!.ratio]).toEqual([1.25, 1]);
    for (const who of [4, 5, 6]) buys(who, { eggs: 3, milk: 3, rice: 3 }, { chain: "Lidl", state: null });
    expect(cells("IL", "Lidl")).toEqual([]);
  });
  it("answers for the chains asked for only", () => {
    for (const who of [1, 2, 3]) { buys(who, { eggs: 1, milk: 1, rice: 1 }); buys(who, { eggs: 1, milk: 1, rice: 1 }, { chain: "Lidl" }); }
    expect([[...new Set(cells("IL", "Lidl").map((c) => c.chain))], cells("IL", "Target")]).toEqual([["Lidl"], []]);
  });
  it("gives a food without a level when people bought fewer than three foods", () => {
    for (const who of [1, 2, 3]) buys(who, { eggs: 0.7, milk: 0.9 });
    expect(cells().map((c) => [c.scope, c.food, c.ratio])).toEqual([["state", "eggs", 0.7], ["state", "milk", 0.9], ["us", "eggs", 0.7], ["us", "milk", 0.9]]);
  });
  it("tells the state from the country, and leaves out old prices, unknown shops and typed prices", () => {
    for (const who of [1, 2, 3]) { buys(who, { eggs: 1, milk: 1, rice: 1 }, { state: who === 1 ? "WI" : "IL" }); buys(who, { eggs: 1, milk: 1, rice: 1 }, { chain: null }); buys(who, { eggs: 1, milk: 1, rice: 1 }, { chain: "Lidl", ago: 200 }); }
    expect([level("IL"), level("IL", "Aldi", "us")?.people, level(null, "Aldi", "us")?.people]).toEqual([undefined, 3, 3]);
    expect([...new Set(cells().map((c) => `${c.scope} ${c.chain}`))]).toEqual(["us Aldi"]);
    server(`select public.shopping_price_quote_record('${user(1)}', '${receipt(999)}', 'f', 'name:rice', 'Rice', null, null, 'package', 2, 1, 'kg', 1000, 'USD', now())`);
    expect(pg.sql("update public.user_price_quotes set shared = true where source = 'manual'").err).toMatch(/user_price_quotes_shared_receipt/);
  });
  it("says at least how many people, never how many, and nothing else about them", () => {
    for (let who = 1; who <= 4; who += 1) buys(who, { eggs: 1, milk: 1, rice: 1 });
    expect(level()!.people).toBe(3); buys(5, { eggs: 1, milk: 1, rice: 1 }); expect(level()!.people).toBe(5);
    for (let who = 6; who <= 26; who += 1) buys(who, { eggs: 1, milk: 1, rice: 1 });
    expect(level()!.people).toBe(25);
    expect([...new Set(cells().flatMap((c) => Object.keys(c)))].sort()).toEqual(["chain", "food", "month", "people", "ratio", "scope"]);
    expect(JSON.stringify(cells())).not.toMatch(/aaaaaaaa|cccccccc|Store/);
  });
  it("shares nothing of another account, and lets no signed-in person run either function", () => {
    const mine = buys(1, { eggs: 1 }, { quiet: true });
    expect(server(`select public.shopping_receipts_share('${user(2)}', '${mine}', true)`)).toBe("0");
    for (const role of ["authenticated", "anon"]) for (const sql of [`select public.shopping_receipts_share('${user(1)}', null, true)`, "select public.shopping_shared_prices(array['Aldi'], 'IL', '{}')", "update public.user_price_quotes set shared = true"])
      expect(pg.sql(sql, { user: user(1), role }).err, `${role}: ${sql}`).toMatch(/permission denied/);
    expect(pg.must("select count(*) from public.user_price_quotes where shared")).toBe("0");
  });
  it("goes back and forth, and starts with nothing shared", () => {
    buys(1, { eggs: 1 }); pg.mustApply(DOWN);
    expect([pg.must("select count(*) from public.user_price_quotes"), pg.must("select count(*) from pg_proc where proname in ('shopping_receipts_share', 'shopping_shared_prices', 'shopping_receipt_save')")]).toEqual(["1", "0"]);
    pg.mustApply(UP); pg.mustApply(UP); expect(pg.must("select count(*) from public.user_price_quotes where shared")).toBe("0");
  });
});
