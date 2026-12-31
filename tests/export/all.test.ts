/** "Download all my data": what the file holds, whose rows it reads, and that a part which fails is named. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountFile } from "@/lib/server/export-all";
import { EXPORT_TABLES, EXPORTED_WITHIN, LEFT_OUT, type ExportTable } from "@/lib/server/export-tables";
import manifest from "../tenancy/table-ops.json";
import { makeExportDb, type DbRow } from "./_helpers";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const [PROFILE_A, PROFILE_B] = ["aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa", "bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb"];
const mocks = vi.hoisted(() => ({ admin: null as unknown, client: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => mocks.admin }));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => mocks.client }));
const { GET } = await import("@/app/api/export/route");

const full = (t: { schema?: string; table: string }) => (t.schema === "social" ? `social.${t.table}` : t.table);
/** Every table that the migrations leave behind, with all the text that defines it. */
function schema() {
  const dir = path.join(process.cwd(), "supabase/migrations"), tables = new Map<string, string>();
  for (const file of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    const sql = readFileSync(path.join(dir, file), "utf8").replace(/--[^\n]*/g, "");
    const re = /\b(create table(?: if not exists)?|alter table(?: if exists)?(?: only)?|drop table(?: if exists)?|create (?:or replace )?view)\s+(?:(public|social)\.)?([a-z_0-9]+)([^;]*)/gi;
    for (const [, verb, where, table, body] of sql.matchAll(re)) {
      const name = where?.toLowerCase() === "social" ? `social.${table}` : table;
      if (/^drop/i.test(verb)) tables.delete(name); else tables.set(name, (tables.get(name) ?? "") + body);
    }
  }
  return tables;
}
/** The older kinds read these two as well and need whole rows: tests/tenancy/admin-export.test.ts fills them on the real schema. */
const EMPTY = new Set(["log_entries", "health_samples"]);
/** Rows of A and of B in each other table that the file reads. The words of B must never be in the file of A. */
const countOf = (t: ExportTable, n: number) => (EMPTY.has(t.table) ? 0 : t.key === t.owner ? 1 : n);
const rowsFor = (n = 1) => {
  const tables: Record<string, DbRow[]> = { profiles: [] };
  for (const t of EXPORT_TABLES) {
    const owners = t.member ? [PROFILE_A, PROFILE_B] : [A, B], cols = t.key.split(",");
    tables[t.table] = owners.flatMap((owner) => Array.from({ length: countOf(t, n) }, (_, i) => {
      // Many rows share the first column of a longer key, so that a page has to go on from the exact row.
      const key = Object.fromEntries(cols.map((col, k) => [col, k === cols.length - 1 ? `id-${String(i).padStart(5, "0")}` : `2026-12-${10 + (i % 7)}`]));
      return { ...key, [t.owner]: owner, words: `${owner === A || owner === PROFILE_A ? "mine" : "theirs"} ${t.table} ${i}` };
    }));
  }
  tables.profiles = [{ user_id: A, public_profile_id: PROFILE_A, words: "mine" }, { user_id: B, public_profile_id: PROFILE_B, words: "theirs" }];
  return tables;
};
const setup = (tables: Record<string, DbRow[]>, onQuery?: NonNullable<Parameters<typeof makeExportDb>[1]>["onQuery"]) => {
  const db = makeExportDb(tables, { onQuery });
  Object.assign(db.client.auth, { getClaims: async () => ({ data: { claims: { sub: A, email: "a@example.test" } }, error: null }) });
  mocks.admin = mocks.client = db.client;
  return db;
};
type File = { data: Record<string, DbRow[] | string>; complete: boolean; missing: string[]; not_in_this_file: string[] };
const read = async (opts?: Parameters<typeof accountFile>[2]) => {
  let text = "";
  for await (const piece of accountFile(mocks.client as never, A, opts)) text += piece;
  return { text, file: JSON.parse(text) as File };
};
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("the lists behind the file", () => {
  const tables = schema(), exported = [...EXPORT_TABLES.map(full), ...EXPORTED_WITHIN];
  it("has every table with account data in the file or left out with a reason", () => {
    const owned = [...tables].filter(([name, text]) => name.startsWith("social.") || /\buser_id\b|\bauth\.users\b/i.test(text)).map(([name]) => name)
      .filter((name) => !["weigh_ins", "daily_totals", "daily_energy", "daily_health", "health_source_status"].includes(name));
    const known = new Set([...exported, ...Object.keys(LEFT_OUT)]), wanted = new Set([...owned, ...Object.keys(manifest)]);
    expect(wanted.size).toBeGreaterThan(110);
    expect([...wanted].filter((name) => !known.has(name)), "add each to EXPORT_TABLES or LEFT_OUT in lib/server/export-tables.ts").toEqual([]);
    expect([...known].filter((name) => !tables.has(name)), "no such table").toEqual([]);
    expect(exported.filter((name) => name in LEFT_OUT)).toEqual([]);
    for (const [name, why] of Object.entries(LEFT_OUT)) expect(why.length, name).toBeGreaterThan(20);
  });
  it("names real columns only, and none that holds a secret, an address of a phone or another person", () => {
    for (const t of EXPORT_TABLES) {
      const cols = [...t.cols.replace(/\w+:(\w+)(?:!inner)?\([^)]*\)/g, "$1").split(", "), ...t.key.split(","), t.owner];
      const text = `${tables.get(full(t))} ${[...tables.keys()].join(" ")}`;
      expect(cols.filter((col) => !new RegExp(`\\b${col}\\b`, "i").test(text)), t.table).toEqual([]);
      expect(t.cols, t.table).not.toMatch(/hash|secret|cipher|oauth|token|endpoint|p256dh|user_id|_profile_id|client_label|coach_name|checked_by|closed_by|decided_by/);
    }
  });
});

describe("the file", () => {
  it("holds A's rows from every part over many pages, and each read names A", async () => {
    const db = setup(rowsFor(1_050)), { text, file } = await read();
    expect([file.complete, file.missing, text.includes("theirs"), text.includes(B), text.includes(PROFILE_B)]).toEqual([true, [], false, false, false]);
    for (const t of EXPORT_TABLES) expect(file.data[t.name], t.name).toHaveLength(countOf(t, 1_050));
    expect(file.data["Sign-in"]).toEqual([{ email: "a@example.test" }]);
    const mine = new Set([A, PROFILE_A]), shared = new Set(["food_refs", "catalog_foods", "catalog_food_revisions"]);
    expect(db.calls.filter((c) => !shared.has(c.table)
      && !c.filters.some((f) => f.op === "eq" && mine.has(f.val as string))).map((c) => c.table)).toEqual([]);
  });
  it("says foods by name and favored as the app does", async () => {
    const [ref, own] = ["cccccccc-cccc-4ccc-8ccc-cccccccccccc", { name: "Synthetic oats", brand: null }];
    setup({ profiles: [], food_refs: [{ id: ref, catalog_food_id: null, user_foods: own }],
      user_food_prefs: [{ user_id: A, food_ref_id: ref, status: "eats" }],
      constraint_profiles: [{ user_id: A, avoid_food_ref_ids: [ref] }],
      favorites_meals: [{ user_id: A, id: "m1", name: "Breakfast", foods: [{ seq: 1, food_ref_id: ref, grams: 50 }] }] });
    const { file } = await read();
    expect(file.data["Favored and avoided foods"]).toEqual([{ user_id: A, status: "favored", food: "Synthetic oats" }]);
    expect(file.data["Food rules"]).toEqual([{ avoid_foods: ["Synthetic oats"] }]);
    expect(file.data["Saved meals"]).toMatchObject([{ foods: [{ seq: 1, grams: 50, food: "Synthetic oats" }] }]);
  });
  it("names a part that fails, at its place and in the last line, and keeps the rest", async () => {
    const boom = { data: null, error: { message: "boom" } };
    setup(rowsFor(1_050), (s) => (s.table === "health_workouts" || s.table === "log_entries" || (s.table === "reminders" && s.orExprs.length) ? boom : undefined));
    const { text, file } = await read(), missing = ["Logged meals", "Daily totals", "Workouts", "Names of logged meals", "Reminders"];
    expect([file.complete, file.missing]).toEqual([false, missing]);
    expect(JSON.parse(`{${text.slice(text.lastIndexOf("\n") + 1)}`)).toEqual({ complete: false, missing });
    expect(file.data.Workouts).toMatch(/^This part is missing/);
    expect([file.data.Reminders.length, file.data.Reminders.at(-1)]).toEqual([1_001, file.data.Workouts]);
    expect(file.data.Routines).toHaveLength(1_050);
  });
  it("closes the file when time runs out, and names every part that it did not reach", async () => {
    setup(rowsFor());
    let calls = 0;
    const { text, file } = await read({ now: () => (calls += 1) * 1_000, budgetMs: 40_000 });
    expect([file.complete, file.missing.slice(-2), file.missing.includes("Sign-in")]).toEqual([false, ["Health readings", "Daily body data"], false]);
    setup(rowsFor());
    const none = await read({ budgetMs: 0 });
    expect(none.file.missing).toHaveLength(Object.keys(none.file.data).length);
    // The phone reads only this much of the end (LAST_LINE_BYTES in lib/export-client.ts).
    expect(Buffer.byteLength(none.text.slice(none.text.lastIndexOf("\n")))).toBeLessThan(6_000);
    expect(text.length).toBeGreaterThan(0);
  });
  it("gives up a part that does not answer in time, and still ends the file", async () => {
    setup(rowsFor(), (s) => (s.table === "health_samples" ? new Promise<never>(() => {}) : undefined));
    const { file } = await read({ budgetMs: 1_500 });
    // The two parts that read every reading of a phone or a ring come last, so nothing else waits for them.
    expect([file.complete, file.missing]).toEqual([false, ["Health readings", "Daily body data"]]);
    expect([file.data["Health readings"], file.data["Coach chats"].length]).toEqual([expect.stringMatching(/^This part is missing/), 1]);
  });
});

describe("GET /api/export?kind=all", () => {
  it("streams the file to the signed-in account only", async () => {
    const db = setup(rowsFor());
    const ask = (account: string | null) => GET(new Request("https://app.test/api/export?kind=all", { headers: account ? { "x-smc-account": account } : {} }));
    expect([(await ask(null)).status, (await ask(B)).status, db.calls.length]).toEqual([401, 409, 0]);
    const res = await ask(A);
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual([200, "application/json; charset=utf-8", "private, no-store"]);
    expect((JSON.parse(await res.text()) as File).complete).toBe(true);
  });
});
