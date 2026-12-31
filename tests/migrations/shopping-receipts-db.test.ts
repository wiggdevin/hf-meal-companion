/** Receipts in the price book (20270205090000) on a throwaway Postgres: all lines or none, once, and only the owner reads them. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";

const UP = "20270205090000_shopping_receipts.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const [A, B, R] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b", "cccccccc-0000-4000-8000-00000000000c"];
const PRELUDE = `
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;`;
const EGGS = { food_key: "name:eggs", name: "Eggs", basis: "each", amount: 0.25, quantity: 1, unit: "each", grams_per_unit: null, average_key: "APU0000708111", average_ratio: 0.9 };
const OATS = { food_key: "name:oats", name: "Oats", basis: "package", amount: 3, quantity: 42, unit: "oz", grams_per_unit: 1190, average_key: null, average_ratio: null };

describe.skipIf(!HAS_PG)("receipts in the price book on Postgres", () => {
  let pg: TempPg;
  const record = (user = A, lines: unknown = [EGGS, OATS], fp = "f1", receipt = R) => `select public.shopping_receipt_record('${user}', '${receipt}', '${fp}', 'Aldi', 'Aldi', 'IL', 'USD', now(), '${JSON.stringify(lines)}'::jsonb)`;
  const server = (sql: string) => pg.must(sql, { role: "service_role" }), save = (...a: Parameters<typeof record>) => JSON.parse(server(record(...a)));
  const remove = (user = A) => server(`select public.shopping_receipt_remove('${user}', '${R}')`), rows = (where = "true") => pg.must(`select count(*) from public.user_price_quotes where ${where}`);
  beforeAll(() => { pg = startTempPg("receipts-", { prelude: PRELUDE, files: ["20270111090000_shopping_price_book.sql"] }); pg.mustApply(UP); });
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must(`truncate public.user_price_quotes; delete from auth.users; insert into auth.users values ('${A}'), ('${B}')`));

  it("saves every line with the store, the state and the average", () => {
    expect(save()).toEqual({ status: "created", saved: 2, removed: false });
    expect(pg.must("select string_agg(concat_ws('|', name, source, chain, region, basis, amount, average_key, average_ratio), ';' order by name) from public.user_price_quotes"))
      .toBe("Eggs|receipt|Aldi|IL|each|0.25|APU0000708111|0.9;Oats|receipt|Aldi|IL|package|3");
  });
  it("saves a receipt once, tells other lines apart, and never brings a removed one back", () => {
    save();
    expect(save()).toEqual({ status: "existing", saved: 2, removed: false });
    expect(save(A, [EGGS], "f2")).toEqual({ status: "idempotency_conflict", saved: 2, removed: false });
    expect([remove(), rows("deleted_at is null")]).toEqual(["2", "0"]);
    const first = pg.must("select min(deleted_at) from public.user_price_quotes");
    expect(pg.must("select distinct concat_ws('|', food_key, name, store_name, chain, region, basis, amount, unit, average_key, average_ratio, observed_at = created_at) from public.user_price_quotes"), "nothing of it is left").toBe("removed|removed|package|1|g|t");
    expect(save()).toEqual({ status: "existing", saved: 2, removed: true });
    expect([remove(), pg.must("select max(deleted_at) from public.user_price_quotes"), rows()]).toEqual(["2", first, "2"]);
  });
  it("waits with a removal until a save of the same receipt has ended: both hold one lock", () => {
    const locks = (...calls: string[]) => server(`begin; ${calls.map((call) => `do $x$ begin perform ${call.replace(/^select /, "")}; end $x$;`).join(" ")} select 'locks ' || count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid(); commit`).match(/locks (\d+)/)?.[1];
    const removal = (receipt = R) => `select public.shopping_receipt_remove('${A}', '${receipt}')`;
    expect([locks(removal()), locks(record(), removal()), locks(record(), removal(B))]).toEqual(["1", "1", "2"]);
  });
  it("saves all lines or none", () => {
    for (const lines of [[EGGS, { ...OATS, amount: 0 }], [EGGS, { ...OATS, average_ratio: 1 }], [EGGS, { ...OATS, unit: "each" }], [], {}, Array.from({ length: 61 }, () => EGGS)])
      expect(pg.sql(record(A, lines), { role: "service_role" }).ok, JSON.stringify(lines).slice(0, 120)).toBe(false);
    expect(rows()).toBe("0");
  });
  it("keeps the receipts of two accounts apart, also with one id", () => {
    save(); expect(save(B, [OATS], "f9")).toEqual({ status: "created", saved: 1, removed: false });
    expect([remove(B), rows(`user_id = '${A}' and deleted_at is null`)]).toEqual(["1", "2"]);
    expect([A, B].map((user) => pg.must("select count(*) from public.user_price_quotes", { user }))).toEqual(["2", "1"]);
    pg.must(`delete from auth.users where id = '${A}'`); expect(rows()).toBe("1");
  });
  it("lets no signed-in person save, change or remove one", () => {
    save();
    for (const role of ["authenticated", "anon"]) for (const sql of [record(A, [EGGS], "f3", B), `select public.shopping_receipt_remove('${A}', '${R}')`, "update public.user_price_quotes set average_ratio = 1", "delete from public.user_price_quotes"])
      expect(pg.sql(sql, { user: A, role }).err, `${role}: ${sql.slice(0, 40)}`).toMatch(/permission denied/);
    expect(rows("deleted_at is null")).toBe("2");
  });
  it("leaves a price that was typed in as it was", () => {
    server(`select public.shopping_price_quote_record('${A}', '${R}', 'f', 'name:rice', 'Rice', null, null, 'package', 2, 1, 'kg', 1000, 'USD', now())`);
    expect(pg.must("select source || (receipt_id is null)::text from public.user_price_quotes")).toBe("manualtrue");
    expect(pg.sql(`update public.user_price_quotes set receipt_id = '${R}'`).err).toMatch(/user_price_quotes_receipt_source/);
  });
  it("goes back and forth without losing a price", () => {
    save(); pg.mustApply(DOWN);
    expect([rows("source = 'receipt'"), pg.must("select count(*) from information_schema.columns where table_name = 'user_price_quotes' and column_name in ('receipt_id','chain','region','average_key','average_ratio')")]).toEqual(["2", "0"]);
    expect(pg.must("select count(*) from pg_proc where proname like 'shopping_receipt%'")).toBe("0");
    pg.mustApply(UP); expect(save()).toMatchObject({ status: "created" }); pg.mustApply(UP); expect(save()).toMatchObject({ status: "existing" });
  });
});
