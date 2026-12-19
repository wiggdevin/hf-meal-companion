import { readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { anonClient, createTestUsers, HAS_BRANCH } from "../helpers/supabase";

const ROOT = process.cwd();
const UP_FILE = "supabase/migrations/20270125090000_jados_community_clubs_and_moderation.sql";
const DOWN_FILE = "supabase/migrations/down/20270125090000_jados_community_clubs_and_moderation.down.sql";
const TABLE_NAMES = ["clubs", "club_members", "challenges", "challenge_participants", "dm_preferences", "moderation_reports"] as const;
const TABLES = TABLE_NAMES.map((t) => `social.${t}`);
const TIMEOUTS = ["set local lock_timeout = '3s';", "set local statement_timeout = '30s';"];
describe("20270125090000_jados_community_clubs_and_moderation.sql (static contract)", () => {
  const UP = readFileSync(path.join(ROOT, UP_FILE), "utf8");
  const DOWN = readFileSync(path.join(ROOT, DOWN_FILE), "utf8");
  it("sets lock_timeout and statement_timeout and locks down schema & all 6 tables to service_role only", () => {
    for (const s of [...TIMEOUTS, "revoke all on schema social from public, anon, authenticated;",
      "grant usage on schema social to service_role;"]) expect(UP).toContain(s);
    expect(UP).not.toMatch(/create\s+policy/i);
    expect(UP).not.toMatch(/grant\s+[^;]*\bto\s+(?:public|anon|authenticated)\b/i);
    for (const t of TABLES) {
      for (const s of [`create table if not exists ${t}`, `alter table ${t} enable row level security;`,
        `alter table ${t} force row level security;`]) expect(UP, t).toContain(s);
    }
  });
  it("references social.profiles(public_profile_id) on delete cascade and enforces key constraints", () => {
    expect(UP).not.toContain("references social.profiles(id)");
    for (const s of [
      "references social.profiles(public_profile_id) on delete cascade",
      "focus in ('running', 'strength', 'nutrition', 'hybrid', 'recovery')",
      "metric_kind in ('sessions', 'consistency_learning', 'distance_km')",
      "allow_dms_from in ('none', 'mutuals', 'members')", "daily_cap between 1 and 100", "cooldown_seconds between 5 and 3600",
      "target_kind in ('post', 'comment', 'message', 'club', 'profile')", "social_moderation_reports_open_dedupe_uidx",
    ]) expect(UP).toContain(s);
  });
  it("down migration drops every table in reverse dependency order with timeouts", () => {
    for (const s of TIMEOUTS) expect(DOWN).toContain(s);
    let lastPos = -1;
    for (const table of [...TABLES].reverse()) {
      const stmt = `drop table if exists ${table};`;
      const pos = DOWN.indexOf(stmt);
      expect(pos, stmt).toBeGreaterThan(lastPos);
      lastPos = pos;
    }
  });
});
describe.skipIf(!HAS_BRANCH)("social clubs & moderation DB integration (live local branch)", () => {
  let admin: SupabaseClient, authA: SupabaseClient, userAId: string, userBId: string, profA: string, profB: string;
  const resetBoth = async () => {
    await admin.rpc("test_reset_user", { p_user_id: userAId });
    await admin.rpc("test_reset_user", { p_user_id: userBId });
  };
  const ins = (t: string, row: Record<string, unknown> | Record<string, unknown>[]) => admin.schema("social").from(t).insert(row);
  beforeAll(async () => {
    const setup = await createTestUsers();
    ({ admin } = setup); userAId = setup.a.userId; userBId = setup.b.userId; authA = setup.a.client;
  });
  beforeEach(async () => {
    await resetBoth(); profA = randomUUID(); profB = randomUUID();
    await ins("profiles", [
      { public_profile_id: profA, user_id: userAId, handle: `db_club_a_${profA.slice(0, 6)}`, display_name: "DB Club A",
        tribe: "sweet", is_adult: true, is_active: true },
      { public_profile_id: profB, user_id: userBId, handle: `db_club_b_${profB.slice(0, 6)}`, display_name: "DB Club B",
        tribe: "salty", is_adult: true, is_active: true },
    ]);
  });
  afterAll(async () => { if (admin) await resetBoth(); });
  it("denies anon and authenticated clients direct access to all 6 social tables", async () => {
    const anon = anonClient();
    for (const table of TABLE_NAMES) {
      expect((await anon.schema("social").from(table).select("*").limit(1)).error, `anon ${table}`).not.toBeNull();
      expect((await authA.schema("social").from(table).select("*").limit(1)).error, `auth ${table}`).not.toBeNull();
    }
  });
  it("enforces constraints, open-report deduplication, and cascading cleanup via test_reset_user", async () => {
    const clubId = randomUUID();
    expect((await ins("clubs", {
      id: clubId, slug: `tempo-${clubId.slice(0, 8)}`, name: "Tempo Crew", description: "Steady miles",
      focus: "running", creator_profile_id: profA,
    })).error).toBeNull();
    expect((await ins("dm_preferences", {
      profile_id: profA, allow_dms_from: "mutuals", daily_cap: 10, cooldown_seconds: 60,
    })).error).toBeNull();
    const report = { reporter_profile_id: profB, target_kind: "club", target_id: clubId };
    expect((await ins("moderation_reports", { ...report, reason: "spam" })).error).toBeNull();
    expect((await ins("moderation_reports", { ...report, reason: "other" })).error?.code).toBe("23505");
    await admin.rpc("test_reset_user", { p_user_id: userAId });
    expect((await admin.schema("social").from("clubs").select("id").eq("id", clubId)).data).toEqual([]);
  });
});
