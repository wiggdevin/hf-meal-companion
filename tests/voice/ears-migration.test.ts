/** Historical migration guard for 20261117090000_voice_ears.sql (dropped by 20270102090000_voice_ears_cleanup.sql). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const NAME = "20261117090000_voice_ears";
const UP = readFileSync(`supabase/migrations/${NAME}.sql`, "utf8");
const DOWN = readFileSync(`supabase/migrations/down/${NAME}.down.sql`, "utf8");
const FUNCS = ["voice_ears_open(uuid, integer, integer)", "voice_ears_close(uuid, uuid)", "voice_ears_refuse(uuid, uuid)"];

describe(`${NAME}.sql (text)`, () => {
  it("forces service-role-only RLS and function grants", () => {
    for (const s of ["alter table voice_ears enable row level security", "alter table voice_ears force row level security",
      "revoke all on table voice_ears from anon, authenticated", "grant all on table voice_ears to service_role"]) {
      expect(UP).toContain(s);
    }
    for (const sig of FUNCS) {
      expect(UP).toContain(`revoke execute on function ${sig} from public, anon, authenticated`);
      expect(UP).toContain(`grant execute on function ${sig} to service_role`);
    }
  });

  it("prevents duration-based charge lowering, locks before checks, and drops cleanly on down", () => {
    expect(UP).not.toMatch(/used_seconds\s+integer\s*,\s*p_floor/);
    expect(UP).not.toContain("charged_seconds");
    expect(UP).toContain("sum(v.reserved_seconds)");
    const lock = UP.indexOf("pg_advisory_xact_lock");
    expect(lock).toBeGreaterThan(0);
    expect(lock).toBeLessThan(UP.indexOf("'busy'"));
    expect(lock).toBeLessThan(UP.indexOf("'exhausted'"));
    for (const sig of FUNCS) expect(DOWN).toContain(`drop function if exists ${sig}`);
    expect(DOWN).toContain("drop table if exists voice_ears");
  });
});
