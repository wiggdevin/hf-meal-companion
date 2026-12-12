import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const up = (f: string) => readFileSync(path.join(root, "supabase/migrations", f), "utf8");
const down = (f: string) => readFileSync(path.join(root, "supabase/migrations/down", f), "utf8");

describe("20270114090000_jadas_social_private.sql", () => {
  const UP = up("20270114090000_jadas_social_private.sql");
  const DOWN = down("20270114090000_jadas_social_private.down.sql");

  it("adds health_workouts.request_id index and owner-scoped private social tables with minor check", () => {
    expect(UP).toContain("set local lock_timeout = '3s';");
    expect(UP).toContain("set local statement_timeout = '30s';");
    expect(UP).toContain("create unique index if not exists health_workouts_request");
    expect(UP).toContain("create table if not exists public.social_accounts");
    expect(UP).toContain("adult_birth_date <= (current_date - interval '18 years')::date");
    expect(UP).toContain("create table if not exists public.social_metric_consents");
    expect(UP).toContain("grant select, insert, update on table public.social_accounts to authenticated;");
    expect(UP).toContain("grant select, insert, update on table public.social_metric_consents to authenticated;");
  });

  it("down drops the private tables and request_id column/index cleanly", () => {
    expect(DOWN).toContain("drop table if exists public.social_metric_consents;");
    expect(DOWN).toContain("drop table if exists public.social_accounts;");
    expect(DOWN).toContain("drop index if exists public.health_workouts_request;");
    expect(DOWN).toContain("drop column if exists request_id;");
  });
});

describe("20270114090100_jadas_social_schema.sql", () => {
  const UP = up("20270114090100_jadas_social_schema.sql");
  const DOWN = down("20270114090100_jadas_social_schema.down.sql");

  it("isolates the social schema to service_role and seeds the 6 default circles", () => {
    expect(UP).toContain("revoke all on schema social from public, anon, authenticated;");
    expect(UP).toContain("grant usage on schema social to service_role;");
    expect(UP).toContain("grant select, insert, update, delete on all tables in schema social to service_role;");
    expect(UP).not.toMatch(/grant [^;]* on all tables in schema social to (?:anon|authenticated)/i);
    for (const slug of ["sugar", "salt", "la-lunches", "under-8-meals", "fitness-routines", "high-protein-recipes"]) {
      expect(UP).toContain(`'${slug}'`);
    }
    for (const tbl of [
      "social.profiles", "social.circles", "social.circle_members", "social.profile_badges",
      "social.posts", "social.follows", "social.post_reactions", "social.comments",
      "social.blocks", "social.conversations", "social.conversation_members", "social.messages",
      "social.feed_events", "social.moderation_audit",
    ]) {
      expect(UP).toContain(`create table if not exists ${tbl}`);
    }
  });

  it("down drops the social schema", () => {
    expect(DOWN).toContain("drop schema if exists social cascade;");
  });
});

describe("20270114090200_jadas_social_storage.sql", () => {
  const UP = up("20270114090200_jadas_social_storage.sql");
  const DOWN = down("20270114090200_jadas_social_storage.down.sql");

  it("creates the private social-media bucket with 50 MB limit and no public policies", () => {
    expect(UP).toContain("'social-media'");
    expect(UP).toContain("52428800");
    expect(UP).toContain("false");
    expect(UP).not.toContain("create policy");
  });

  it("down never issues a direct SQL delete on storage tables", () => {
    expect(DOWN).not.toMatch(/delete from storage\./i);
  });
});
