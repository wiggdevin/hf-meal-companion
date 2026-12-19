// Refuses any non-local database before anything else runs (review r8).
import "./local-only";
import { describe, expect, it } from "vitest";
import { HAS_DB } from "../helpers/supabase";
import { ownedTables, rlsState, userTables } from "./catalog";
import manifest from "./table-ops.json";

const declared = manifest as Record<string, { owner: "user_id" | { parent: string; fk: string } }>;

describe.skipIf(!HAS_DB)("RLS lint (spec 3.1)", () => {
  it("every owned table has RLS on and no anon policy, and matches manifest keys and owners", () => {
    expect(rlsState(userTables()).filter((t) => !t.rlsEnabled || t.anonPolicies > 0)).toEqual([]);
    expect(userTables()).toEqual(Object.keys(declared).sort());
    const wrong = ownedTables().filter((t) => {
      const o = declared[t.table]?.owner;
      return t.parent === null ? o !== "user_id" : typeof o !== "object" || o.parent !== t.parent || o.fk !== t.fk;
    }).map((t) => t.table);
    expect(wrong).toEqual([]);
  });
});
