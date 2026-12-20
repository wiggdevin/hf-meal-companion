/** W075: `test_reset_user` must delete every user-owned table from table-ops.json. */
import { expect, it } from "vitest";
import manifest from "../tenancy/table-ops.json";
import { readRepo } from "./_sql-read";

const helpers = readRepo("supabase/seed/test_helpers.sql");
const start = helpers.indexOf("create or replace function test_reset_user");
const end = helpers.indexOf("revoke execute on function test_reset_user");

it("test_reset_user covers every table owned by user_id", () => {
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const body = helpers.slice(start, end);
  const owned = Object.entries(manifest as Record<string, { owner: unknown }>)
    .filter(([, v]) => v.owner === "user_id").map(([t]) => t);
  expect(owned.filter((t) => !new RegExp(`\\b${t}\\b`).test(body))).toEqual([]);
});
