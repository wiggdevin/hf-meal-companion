import { readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  anonClient,
  createTestUsers,
  HAS_BRANCH,
} from "../helpers/supabase";

const ROOT = process.cwd();
const UP_FILE = "supabase/migrations/20270125090000_jados_community_clubs_and_moderation.sql";
const DOWN_FILE = "supabase/migrations/down/20270125090000_jados_community_clubs_and_moderation.down.sql";

const TABLES = [
  "social.clubs",
  "social.club_members",
  "social.challenges",
  "social.challenge_participants",
  "social.dm_preferences",
  "social.moderation_reports",
] as const;

describe("20270125090000_jados_community_clubs_and_moderation.sql (static contract)", () => {
  const UP = readFileSync(path.join(ROOT, UP_FILE), "utf8");
  const DOWN = readFileSync(path.join(ROOT, DOWN_FILE), "utf8");

  it("sets lock_timeout and statement_timeout and locks down schema & all 6 tables to service_role only", () => {
    expect(UP).toContain("set local lock_timeout = '3s';");
    expect(UP).toContain("set local statement_timeout = '30s';");
    expect(UP).toContain("revoke all on schema social from public, anon, authenticated;");
    expect(UP).toContain("grant usage on schema social to service_role;");
    expect(UP).not.toMatch(/create\s+policy/i);
    expect(UP).not.toMatch(/grant\s+[^;]*\bto\s+(?:public|anon|authenticated)\b/i);

    for (const table of TABLES) {
      expect(UP, table).toContain(`create table if not exists ${table}`);
      expect(UP, table).toContain(`alter table ${table} enable row level security;`);
      expect(UP, table).toContain(`alter table ${table} force row level security;`);
    }
  });

  it("references social.profiles(public_profile_id) on delete cascade and enforces key constraints", () => {
    expect(UP).not.toContain("references social.profiles(id)");
    expect(UP).toContain("references social.profiles(public_profile_id) on delete cascade");
    expect(UP).toContain("focus in ('running', 'strength', 'nutrition', 'hybrid', 'recovery')");
    expect(UP).toContain("metric_kind in ('sessions', 'consistency_learning', 'distance_km')");
    expect(UP).toContain("allow_dms_from in ('none', 'mutuals', 'members')");
    expect(UP).toContain("daily_cap between 1 and 100");
    expect(UP).toContain("cooldown_seconds between 5 and 3600");
    expect(UP).toContain("target_kind in ('post', 'comment', 'message', 'club', 'profile')");
    expect(UP).toContain("social_moderation_reports_open_dedupe_uidx");
  });

  it("down migration drops every table in reverse dependency order with timeouts", () => {
    expect(DOWN).toContain("set local lock_timeout = '3s';");
    expect(DOWN).toContain("set local statement_timeout = '30s';");
    const dropOrder = [
      "drop table if exists social.moderation_reports;",
      "drop table if exists social.dm_preferences;",
      "drop table if exists social.challenge_participants;",
      "drop table if exists social.challenges;",
      "drop table if exists social.club_members;",
      "drop table if exists social.clubs;",
    ];
    let lastPos = -1;
    for (const stmt of dropOrder) {
      const pos = DOWN.indexOf(stmt);
      expect(pos, stmt).toBeGreaterThan(lastPos);
      lastPos = pos;
    }
  });
});

describe.skipIf(!HAS_BRANCH)("social clubs & moderation DB integration (live local branch)", () => {
  let admin: SupabaseClient;
  let userAId: string;
  let userBId: string;
  let authA: SupabaseClient;
  let profA: string;
  let profB: string;

  beforeAll(async () => {
    const setup = await createTestUsers();
    admin = setup.admin;
    userAId = setup.a.userId;
    userBId = setup.b.userId;
    authA = setup.a.client;
  });

  beforeEach(async () => {
    await admin.rpc("test_reset_user", { p_user_id: userAId });
    await admin.rpc("test_reset_user", { p_user_id: userBId });
    profA = randomUUID();
    profB = randomUUID();
    await admin.schema("social").from("profiles").insert([
      {
        public_profile_id: profA,
        user_id: userAId,
        handle: `db_club_a_${profA.slice(0, 6)}`,
        display_name: "DB Club A",
        tribe: "sweet",
        is_adult: true,
        is_active: true,
      },
      {
        public_profile_id: profB,
        user_id: userBId,
        handle: `db_club_b_${profB.slice(0, 6)}`,
        display_name: "DB Club B",
        tribe: "salty",
        is_adult: true,
        is_active: true,
      },
    ]);
  });

  afterAll(async () => {
    if (!admin) return;
    await admin.rpc("test_reset_user", { p_user_id: userAId });
    await admin.rpc("test_reset_user", { p_user_id: userBId });
  });

  it("denies anon and authenticated clients direct access to all 6 social tables", async () => {
    const anon = anonClient();
    for (const table of ["clubs", "club_members", "challenges", "challenge_participants", "dm_preferences", "moderation_reports"]) {
      const anonRes = await anon.schema("social").from(table).select("*").limit(1);
      expect(anonRes.error, `anon ${table}`).not.toBeNull();
      const authRes = await authA.schema("social").from(table).select("*").limit(1);
      expect(authRes.error, `auth ${table}`).not.toBeNull();
    }
  });

  it("enforces constraints, open-report deduplication, and cascading cleanup via test_reset_user", async () => {
    const clubId = randomUUID();
    const { error: clubErr } = await admin.schema("social").from("clubs").insert({
      id: clubId,
      slug: `tempo-${clubId.slice(0, 8)}`,
      name: "Tempo Crew",
      description: "Steady miles",
      focus: "running",
      creator_profile_id: profA,
    });
    expect(clubErr).toBeNull();

    const { error: prefErr } = await admin.schema("social").from("dm_preferences").insert({
      profile_id: profA,
      allow_dms_from: "mutuals",
      daily_cap: 10,
      cooldown_seconds: 60,
    });
    expect(prefErr).toBeNull();

    const firstRep = await admin.schema("social").from("moderation_reports").insert({
      reporter_profile_id: profB,
      target_kind: "club",
      target_id: clubId,
      reason: "spam",
    });
    expect(firstRep.error).toBeNull();

    const dupRep = await admin.schema("social").from("moderation_reports").insert({
      reporter_profile_id: profB,
      target_kind: "club",
      target_id: clubId,
      reason: "other",
    });
    expect(dupRep.error?.code).toBe("23505");

    await admin.rpc("test_reset_user", { p_user_id: userAId });
    const { data: leftoverClubs } = await admin.schema("social").from("clubs").select("id").eq("id", clubId);
    expect(leftoverClubs).toEqual([]);
  });
});
