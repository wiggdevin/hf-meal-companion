import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensureUser, HAS_BRANCH, HAS_DB, runSql } from "../helpers/supabase";

const NAME = "20261025090200_log_entries_title";
const UP = readFileSync(`supabase/migrations/${NAME}.sql`, "utf8");
const DOWN = readFileSync(`supabase/migrations/down/${NAME}.down.sql`, "utf8");

it(`${NAME}.sql adds nullable <=80-char title wired through sync and rolls back cleanly`, () => {
  for (const s of ["add column title text", "char_length(title) <= 80", "p_payload->>'title'",
    "create or replace function _sync_upsert("]) expect(UP).toContain(s);
  for (const s of ["title text not null", "pg_get_functiondef", "_sync_upsert_without_log_title"]) {
    expect(UP).not.toContain(s);
    if (s !== "title text not null") expect(DOWN).not.toContain(s);
  }
  expect(DOWN.indexOf("create or replace function _sync_upsert(")).toBeLessThan(DOWN.indexOf("drop column title"));
});

describe.skipIf(!(HAS_BRANCH && HAS_DB))("log entry titles on the local database", () => {
  it("persists, keeps, clears title through _sync_upsert and rolls back cleanly", async () => {
    const user = await ensureUser("b"), entry = "81511111-1111-4111-8111-111111111111";
    const base = { note: null, media_ref: null, eaten_at: "2026-09-20T12:00:00.000Z", tz: "UTC",
      local_date: "2026-09-20", slot: "snack", method: "text", title: "Spaghetti bolognese", items: [] };
    const up = (p: object, rev: number) =>
      `select _sync_upsert('${user.id}', 'log_entries', '${entry}', '${JSON.stringify(p)}'::jsonb, ${rev});`;
    const cnt = (tag: string) => `select '${tag}:' || count(*) from information_schema.columns ` +
      "where table_name = 'log_entries' and column_name = 'title';";
    const out = runSql([
      "begin;", DOWN, cnt("title_pre"), UP,
      up(base, 1), `select 'title_value:' || title from log_entries where id = '${entry}';`,
      up({ ...base, title: undefined, note: "kept" }, 2), `select 'title_kept:' || title from log_entries where id = '${entry}';`,
      up({ ...base, title: null, note: "cleared" }, 3),
      `select 'title_cleared:' || coalesce(title, '<null>') from log_entries where id = '${entry}';`,
      DOWN, cnt("title_post"), "rollback;",
    ].join("\n"));
    for (const s of ["title_pre:0", "title_value:Spaghetti bolognese", "title_kept:Spaghetti bolognese",
      "title_cleared:<null>", "title_post:0"]) expect(out).toContain(s);
  });
});
