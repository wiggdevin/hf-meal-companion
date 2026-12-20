import { describe, expect, it } from "vitest";
import { guardLocalOnly } from "./local-only";
import { assertLocalTargets, localTargets } from "./target-guard";

const LOCAL = {
  SUPABASE_TEST_URL: "http://127.0.0.1:54321", SUPABASE_TEST_DB_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres", };
const HOSTED = "https://abcdefghijklmnop.supabase.co";
const HOSTED_DB = "postgresql://u:p@db.abcdefghijklmnop.supabase.co:5432/postgres";

describe("local-only target guard", () => {
  it("allows loopback API and DB (127.0.0.1, localhost, ::1)", () => {
    for (const env of [LOCAL, { ...LOCAL, SUPABASE_URL: LOCAL.SUPABASE_TEST_URL },
      { SUPABASE_TEST_URL: "http://localhost:54321", SUPABASE_TEST_DB_URL: "postgresql://u:p@localhost:54322/postgres" },
      { SUPABASE_TEST_URL: "http://[::1]:54321", SUPABASE_TEST_DB_URL: "postgresql://u:p@[::1]:54322/postgres" },
    ]) expect(localTargets(env)).toBe(true);
  });
  it.each([["hosted test API", { ...LOCAL, SUPABASE_TEST_URL: HOSTED }],
    ["equal hosted URLs", { ...LOCAL, SUPABASE_TEST_URL: HOSTED, SUPABASE_URL: HOSTED }],
    ["hosted app URL next to local test URL", { ...LOCAL, SUPABASE_URL: HOSTED }],
    ["hosted database URL", { ...LOCAL, SUPABASE_TEST_DB_URL: HOSTED_DB }],
    ["missing database URL", { SUPABASE_TEST_URL: LOCAL.SUPABASE_TEST_URL }],
    ["look-alike 127.0.0.1 host", { ...LOCAL, SUPABASE_TEST_URL: "http://127.0.0.1.example.com" }],
    ["look-alike localhost host", { ...LOCAL, SUPABASE_TEST_URL: "http://localhost.supabase.co" }],
    ["malformed URL", { ...LOCAL, SUPABASE_TEST_URL: "not a url" }],
  ])("refuses %s", (_label, env) => { expect(localTargets(env)).toBe(false); });
  it("guardLocalOnly and assertLocalTargets enforce loopback", () => {
    expect(() => guardLocalOnly({})).not.toThrow();
    expect(() => guardLocalOnly(LOCAL)).not.toThrow();
    expect(() => guardLocalOnly({ SUPABASE_TEST_URL: HOSTED })).toThrow(/local/);
    expect(() => guardLocalOnly({ SUPABASE_TEST_DB_URL: HOSTED_DB })).toThrow(/local/);
    expect(() => assertLocalTargets({ ...LOCAL, SUPABASE_TEST_URL: HOSTED, SUPABASE_URL: HOSTED })).toThrow(/local/);
    expect(() => assertLocalTargets(LOCAL)).not.toThrow();
  });
});
