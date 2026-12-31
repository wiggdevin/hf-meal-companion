// Migration 20270205090100 (ops_metrics_snapshot): static contract and rolled-back DB checks.
import "../tenancy/local-only";
import { describe, expect, it } from "vitest";
import { CALL_REGISTRY } from "@/lib/ai/call-registry";
import { HAS_DB, runSql } from "../helpers/supabase";
import { expectSvcOnly, fnExec, ins, readDown, readMig, seq, sqlCode, txLines } from "./_mig-b-helpers";

const [UP, DOWN] = [readMig("20270205090100_ops_metrics_receipts.sql"), readDown("20270205090100_ops_metrics_receipts.down.sql")].map(sqlCode);
const purposes = (s: string) =>
  [...(s.match(/v_purposes text\[\] := array\[([\s\S]*?)\];/)?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]);
const FN_HDR = "create or replace function public.ops_metrics_snapshot(p_days int default 30)";
type Row = Record<string, string | number | boolean | null>;
describe("ops_metrics_snapshot (static)", () => {
  it.each([
    ["is one security-definer function with a pinned search_path and service_role-only execute", () => {
      expect(UP).toContain(FN_HDR); expect(UP).toMatch(/stable\s+security definer\s+set search_path = pg_catalog, public, pg_temp/);
      expectSvcOnly(UP, "public.ops_metrics_snapshot(int)");
      expect([UP.match(/\bgrant\b/g)?.length, /\b(create (role|schema|view)|password)\b/i.test(UP)]).toEqual([1, false]);
    }],
    ["allowlists exactly the purposes in CALL_REGISTRY", () => expect([...purposes(UP)].sort()).toEqual(Object.keys(CALL_REGISTRY).sort())],
    ["selects no sensitive column and the down restores the prior 35-purpose function and grants", () => {
      for (const col of ["email", "media_ref", "message", "snapshot", "input_hash", "\\berror\\b", "\\bnote\\b"])
        expect(UP).not.toMatch(new RegExp(`(select|from)[^;]*${col}`, "i"));
      const PRIOR = sqlCode(readMig("20270114090300_ops_metrics_jadas.sql"));
      expect([purposes(PRIOR).length, purposes(DOWN), DOWN.trim()]).toEqual([35, purposes(PRIOR), PRIOR.trim()]);
      expect(DOWN).not.toMatch(/drop\s+function/i); expect(DOWN).toContain(FN_HDR); expectSvcOnly(DOWN, "public.ops_metrics_snapshot(int)");
    }],
  ])("%s", (_n, fn) => fn());
});
describe.skipIf(!HAS_DB)("ops_metrics_snapshot on the installed database (rolled back)", () => {
  const DAY = (n: number) => `((now() at time zone 'UTC')::date - ${n})`;
  const D = (n: number) => `(${DAY(n)}::timestamp at time zone 'UTC' + interval '12 hours')`;
  const uid = (i: number) => `00000000-0000-4000-8000-00000a5000${String(i).padStart(2, "0")}`;
  const users = (n: number, ago: number, from = 1) => seq(n, (i) =>
    ins("auth.users", "id, email, created_at", `'${uid(from + i)}', 'ops-${from + i}@meal-companion.test', ${D(ago)}`));
  const ent = (u: number, ago: number, m = "text") => ins("public.log_entries",
    "id, user_id, eaten_at, tz, local_date, slot, method", `gen_random_uuid(), '${uid(u)}', now(), 'UTC', ${DAY(ago)}, 'lunch', '${m}'`);
  const call = (p: string, u: number, sdk: string, ago: number, col = "", val = "") => ins("public.ai_calls",
    `purpose, user_id, provider, model_id, sdk_version, created_at${col}`, `'${p}', '${uid(u)}', 'p', 'm', '${sdk}', ${D(ago)}${val}`);
  const snap = (...seed: string[]) => {
    const raw = txLines(/^json:/, ...seed, "select 'json:' || public.ops_metrics_snapshot(90)::text;")[0];
    return { raw, json: JSON.parse(raw.slice(5)) as Record<string, Row[]> & { notes: Record<string, string> } };
  };
  const dayOf = (n: number) => runSql(`select ${DAY(n)}::text;`);
  const at = (rows: Row[], n: number) => rows.find((r) => r.day === dayOf(n));
  it.each([
    ["nulls a count under 5 and keeps one of 5 or more", () => {
      const { json } = snap(...users(3, 85), ...users(5, 86, 10));
      const by = Object.fromEntries(json.signups_by_day.map((r) => [r.day, r.accounts_created_surviving]));
      expect([by[dayOf(85)], by[dayOf(86)]]).toEqual([null, 5]);
      expect([json.notes.accounts_created_surviving, json.notes.rule]).toEqual([expect.stringMatching(/deleted accounts drop out/),
        expect.stringMatching(/Completed UTC days only[\s\S]*fewer than 5[\s\S]*null[\s\S]*No totals are published/)]);
    }],
    ["maps an unknown ai purpose to 'other', emits no raw purpose text, and nulls a cell under 5 accounts", () => {
      const { json, raw } = snap(...users(5, 80, 30), ...seq(5, (i) => call("zz-secret-purpose", 30 + i, `s${i}`, 84, ", latency_ms",
        `, ${100 + i}`)), ...seq(4, (i) => call("lookup", 30 + i, `s${i}`, 83, ", latency_ms", `, ${100 + i}`)));
      expect(raw).not.toContain("zz-secret-purpose");
      expect(at(json.ai_calls_by_day, 84)).toMatchObject({ purpose: "other", status: "ok", calls: 5, p50_latency_ms: null });
      expect(at(json.ai_calls_by_day, 83)).toMatchObject({ purpose: "lookup", calls: null, cost_estimate: null,
        p50_latency_ms: null, p95_latency_ms: null });
    }],
    ["nulls EVERY value of a cell one account dominates (5+ entries, 1 account)", () => {
      const { json } = snap(...users(1, 70, 20), ...seq(7, () => ent(20, 75, "voice")));
      expect(at(json.log_entries_by_day_method, 75)).toMatchObject({ method: "voice", entries: null, accounts: null });
      expect(at(json.active_accounts_by_day, 75)).toMatchObject({ active_accounts: null });
    }],
    ["publishes ok and failed coach calls as separate cells, each on its own accounts, with no total", () => {
      const cc = (i: number, st: string) => call("coach", 70 + i, `c${i}`, 74, ", status", `, '${st}'`);
      const row = at(snap(...users(5, 70, 70), ...seq(5, (i) => cc(i, "ok")), cc(0, "provider_error"),
        cc(1, "provider_error")).json.coach_call_failures_by_purpose_by_day, 74)!;
      expect(row).toMatchObject({ purpose: "coach", ok_calls: 5, failed_calls: null }); expect(row).not.toHaveProperty("total_calls");
    }],
    ["has no totals block, no entries beside active accounts, and no total_calls anywhere", () => {
      const { json, raw } = snap(...users(5, 60, 80));
      expect(json).not.toHaveProperty("totals"); expect(raw).not.toMatch(/total_accounts|active_7d|active_30d|total_calls/);
      expect(at(snap(...users(5, 60, 80), ...seq(5, (i) => ent(80 + i, 65))).json.active_accounts_by_day, 65))
        .toEqual({ day: dayOf(65), active_accounts: 5 });
    }],
    ["excludes today: the window ends yesterday (UTC)", () => {
      const { json } = snap(...users(5, 0, 90), ...seq(5, (i) => ent(90 + i, 0))); expect(json.to).toBe(dayOf(1));
      for (const k of ["active_accounts_by_day", "log_entries_by_day_method", "signups_by_day"])
        expect(json[k].map((r) => r.day)).not.toContain(dayOf(0));
    }],
    ["excludes a future local_date and reports past days", () => {
      const { json } = snap(...users(5, 70, 40), ...seq(5, (i) => ent(40 + i, 84)), ent(40, -5));
      expect([json.active_accounts_by_day.map((r) => r.day), json.log_entries_by_day_method.map((r) => r.day)])
        .toEqual([expect.not.arrayContaining([dayOf(-5)]), expect.not.arrayContaining([dayOf(-5)])]);
      expect(at(json.active_accounts_by_day, 84)).toEqual({ day: dayOf(84), active_accounts: 5 });
    }],
    ["buckets client_timings by the server's created_at and nulls percentiles under 10 samples", () => {
      const t = (i: number, cAgo: number, aAgo: number) => ins("public.client_timings", "user_id, run_id, path, step, ms, at, " +
        "created_at", `'${uid(60 + (i % 5))}', gen_random_uuid(), 'barcode', 'lookup', ${100 + i}, ${D(aAgo)}, ${D(cAgo)}`);
      const rows = snap(...users(5, 80, 60), ...seq(10, (i) => t(i, 82, 10)), ...seq(9, (i) => t(i, 81, 10)))
        .json.client_timings_by_day;
      expect([at(rows, 10), at(rows, 82), at(rows, 81)]).toEqual([undefined,
        expect.objectContaining({ samples: 10, p50_ms: expect.any(Number) }),
        expect.objectContaining({ samples: 9, p50_ms: null, p95_ms: null })]);
    }],
    ["clamps p_days and reports the window", () => expect(runSql("select (public.ops_metrics_snapshot(0)->>'days') || ',' || " +
      "(public.ops_metrics_snapshot(500)->>'days') || ',' || (public.ops_metrics_snapshot(null)->>'days');")).toBe("1,90,30")],
    ["grants EXECUTE to nobody but service_role (has_function_privilege)", () => expect(["public", "anon", "authenticated",
      "service_role"].map((r) => runSql(`select ${fnExec(r, "public.ops_metrics_snapshot(integer)")}::text;`)))
      .toEqual(["false", "false", "false", "true"])],
    ["refuses anon and authenticated with SQLSTATE 42501 and lets service_role run it", () => {
      const st = (role: string) => txLines(/^state:/, "do $t$ begin", `execute 'set local role ${role}';`,
        "perform public.ops_metrics_snapshot(7); perform set_config('test.state', 'allowed', true);",
        "exception when others then perform set_config('test.state', sqlstate, true); end $t$;",
        "select 'state:' || current_setting('test.state', true);")[0];
      expect(["anon", "authenticated", "service_role"].map(st)).toEqual(["state:42501", "state:42501", "state:allowed"]);
    }],
  ])("%s", (_n, fn) => fn());
});
