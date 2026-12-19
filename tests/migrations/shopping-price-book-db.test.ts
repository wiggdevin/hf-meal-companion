// Phase 20 1a (20270111090000): shopping price book idempotency, soft-delete retry, RLS, service_role, down.
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { asUser, cnt, fnExec, migPair, rec, seededR, tryPriv } from "./_mig-b-helpers";

const [UP, DOWN] = migPair("20270111090000_shopping_price_book.sql");
const [A, B, REQ] = ["a0000000-0000-4000-8000-0000000000a1", "a0000000-0000-4000-8000-0000000000b1",
  "c0000000-0000-4000-8000-0000000000c1"];
const [UPQ, UAO] = ["public.user_price_quotes", "public.user_aisle_overrides"];
const has = () => runSql(`select to_regclass('${UPQ}') is not null;`) === "t";
const seeded = (...stmts: string[]) => seededR({ mig: UP, has, grantR: true,
  users: [[A, "p20-a@meal-companion.test"], [B, "p20-b@meal-companion.test"]] }, stmts);
const quote = (u: string, fp: string, amt = 4.5) => `public.shopping_price_quote_record('${u}', '${REQ}', '${fp}', ` +
  `'name:oats', 'Oats', null, null, 'package', ${amt}, 1, 'kg', 1000, 'USD', now())`;
const REC_SIG = "public.shopping_price_quote_record(uuid, uuid, text, text, text, text, text, text, " +
  "numeric, numeric, text, numeric, text, timestamptz)";
const can = (fn: string) => rec(`${fnExec("authenticated", fn)} or ${fnExec("anon", fn)}`);
describe.skipIf(!HAS_DB)("shopping price book migration (rolled back)", () => {
  it.each([
    ["records once per request id and refuses the same id with another body", [
      rec(`${quote(A, "f1")} ->> 'status'`), rec(`${quote(A, "f1")} ->> 'status'`),
      rec(`${quote(A, "f2", 9)} ->> 'status'`), rec(cnt(UPQ, `user_id = '${A}'`))],
      ["created", "existing", "idempotency_conflict", "1"]],
    ["answers a retry after a delete with the deleted row and keeps it deleted (Sol W3)", [
      `create temp table q on commit drop as select (${quote(A, "f1")} -> 'quote' ->> 'id')::uuid as id;`,
      rec(`public.shopping_price_quote_delete('${A}', (select id from q)) ->> 'deleted_at' is not null`),
      rec(`${quote(A, "f1")} ->> 'status'`), rec(`${quote(A, "f1")} -> 'quote' ->> 'deleted_at' is not null`),
      rec(cnt(UPQ, `user_id = '${A}' and deleted_at is null`)),
      rec(`public.shopping_price_quote_delete('${B}', (select id from q)) is null`)], ["true", "existing", "true", "0", "true"]],
    ["lets a session read only its own rows and never write a quote", [`select ${quote(A, "f1")};`,
      `insert into ${UAO} (user_id, name_key, section) values ('${A}', 'tofu', 'protein');`,
      asUser(B, `insert into r select 'b-quotes:' || count(*) from ${UPQ}; insert into r select 'b-overrides:' || count(*) from ${UAO}; ` +
        tryPriv("b-insert", `insert into ${UPQ} (user_id, request_id, request_fingerprint, food_key, name, basis, amount, quantity, ` +
          `unit, grams_per_unit, currency, observed_at) values ('${B}', gen_random_uuid(), 'x', 'name:oats', 'Oats', 'package', ` +
          `1, 1, 'kg', 1000, 'USD', now());`) +
        tryPriv("b-override-for-a", `insert into ${UAO} (user_id, name_key, section) values ('${A}', 'rice', 'grains');`)),
      asUser(A, `insert into r select 'a-quotes:' || count(*) from ${UPQ}; insert into r select 'a-overrides:' || count(*) from ${UAO};`)],
      ["b-quotes:0", "b-overrides:0", "b-insert:refused", "b-override-for-a:refused", "a-quotes:1", "a-overrides:1"]],
    ["runs the two functions for service_role only",
      [can(REC_SIG), can("public.shopping_price_quote_delete(uuid, uuid)")], ["false", "false"]],
    ["removes every object with the down file", [DOWN, rec(`to_regclass('${UPQ}') is null and to_regclass('${UAO}') is null ` +
      `and to_regprocedure('public.shopping_price_quote_delete(uuid,uuid)') is null`)], ["true"]],
  ])("%s", (_n, stmts, want) => expect(seeded(...stmts)).toEqual(want));
});
