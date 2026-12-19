// Phase 14 voice agent retired (20270102090000): drops voice_ears and its three service-role RPCs.
import { describe, expect, it } from "vitest";
import { HAS_DB } from "../helpers/supabase";
import { cnt, expectSvcOnly, migPair, readMig, rxLines, tx } from "./_mig-b-helpers";

const ORIGINAL_UP = readMig("20261117090000_voice_ears.sql");
const [CLEANUP_UP, CLEANUP_DOWN] = migPair("20270102090000_voice_ears_cleanup.sql");
const FNS = ["voice_ears_open", "voice_ears_close", "voice_ears_refuse"];
const COUNTS = `select ${[cnt("information_schema.tables", "table_schema = 'public' and table_name = 'voice_ears'"),
  ...FNS.map((f) => cnt("pg_proc p join pg_namespace n on n.oid = p.pronamespace",
    `n.nspname = 'public' and p.proname = '${f}'`))].join(" || ',' || ")};`;
const counts = (...extra: string[]) =>
  rxLines(tx(ORIGINAL_UP, CLEANUP_UP, ...extra, COUNTS).replace(/^ +/gm, ""), /^\d+,\d+,\d+,\d+$/).at(-1) ?? "";
describe.skipIf(!HAS_DB)("voice_ears cleanup migration (rolled back)", () => {
  it.each([
    ["drops the table and all three functions", [], "0,0,0,0"],
    ["is idempotent: running the cleanup twice still leaves everything dropped", [CLEANUP_UP], "0,0,0,0"],
    ["the down file restores the table and all three functions", [CLEANUP_DOWN], "1,1,1,1"],
    ["after the down file, the cleanup can be re-applied cleanly", [CLEANUP_DOWN, CLEANUP_UP], "0,0,0,0"],
  ])("%s", (_n, extra, expected) => expect(counts(...extra)).toBe(expected));
  it("the down file restores RLS and the service-role-only grants", () => {
    for (const s of ["alter table voice_ears enable row level security", "alter table voice_ears force row level security",
      "revoke all on table voice_ears from anon, authenticated", "grant all on table voice_ears to service_role"]) {
      expect(CLEANUP_DOWN).toContain(s);
    }
    for (const sig of ["voice_ears_open(uuid, integer, integer)", "voice_ears_close(uuid, uuid)", "voice_ears_refuse(uuid, uuid)"]) {
      expectSvcOnly(CLEANUP_DOWN, sig, "revoke execute");
    }
  });
  it("the cleanup migration sets a short lock_timeout (live-safe)", () => expect(CLEANUP_UP).toContain("set local lock_timeout = '3s'"));
});
