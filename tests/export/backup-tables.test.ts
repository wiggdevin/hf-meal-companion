/** Audit A083: every migration table is classified once, paged by real PK, and ordered after FK parents. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKUP_TABLES, NOT_BACKED_UP } from "@/lib/server/backup-tables";

const DIR = join(process.cwd(), "supabase", "migrations");
function balanced(text: string, start: number): string {
  let d = 1, i = start;
  while (d > 0 && i < text.length) { if (text[i] === "(") d++; else if (text[i] === ")") d--; i++; }
  return text.slice(start, i - 1);
}
function primaryKey(body: string): string[] | null {
  const tbl = /primary key\s*\(([^)]*)\)/i.exec(body);
  if (tbl) return tbl[1].split(",").map((c) => c.trim());
  const col = /^\s*([a-z_0-9]+)\s+[^,\n]*\bprimary key\b/im.exec(body);
  return col ? [col[1]] : null;
}
function parseSchema() {
  const tables = new Map<string, { key: string[] | null; userId: boolean }>(), fks = new Map<string, Set<string>>();
  const addFk = (c: string, p: string) => fks.set(c, new Set([...(fks.get(c) ?? []), p]));
  for (const file of readdirSync(DIR).filter((n) => n.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(DIR, file), "utf8").replace(/--[^\n]*/g, "");
    const ev: { at: number; apply: () => void }[] = [];
    for (const m of sql.matchAll(/create table (?:if not exists )?(?:public\.)?([a-z_0-9]+)\s*\(/gi)) {
      const body = balanced(sql, m.index + m[0].length);
      ev.push({ at: m.index, apply: () => tables.set(m[1], { key: primaryKey(body), userId: /^\s*user_id\b/im.test(body) }) });
      for (const r of body.matchAll(/references\s+(?:public\.)?([a-z_0-9]+)/gi)) addFk(m[1], r[1]);
    }
    for (const m of sql.matchAll(/drop table (?:if exists )?(?:public\.)?([a-z_0-9]+)/gi)) {
      ev.push({ at: m.index, apply: () => tables.delete(m[1]) });
    }
    for (const m of sql.matchAll(/alter table (?:if exists )?(?:public\.)?([a-z_0-9]+)\s+add column (?:if not exists )?user_id\b/gi)) {
      ev.push({ at: m.index, apply: () => { const k = tables.get(m[1]); if (k) tables.set(m[1], { ...k, userId: true }); } });
    }
    const altFk = /alter table (?:only )?(?:if exists )?(?:public\.)?([a-z_0-9]+)[^;]*?references\s+(?:public\.)?([a-z_0-9]+)/gi;
    for (const m of sql.matchAll(altFk)) addFk(m[1], m[2]);
    for (const e of ev.sort((a, b) => a.at - b.at)) e.apply();
  }
  return { tables, fks };
}
describe("backup table list (A083)", () => {
  const { tables: schema, fks } = parseSchema(), backedUp = BACKUP_TABLES.map((t) => t.name);
  it("reads the schema, classifies every live table once, and explains exclusions", () => {
    expect([schema.size > 80, schema.get("user_dietary_profiles")]).toEqual([true, { key: ["user_id", "profile_id"], userId: true }]);
    expect([...schema.keys()].filter((n) => !backedUp.includes(n) && !(n in NOT_BACKED_UP)),
      "add each to BACKUP_TABLES or NOT_BACKED_UP in lib/server/backup-tables.ts").toEqual([]);
    expect([backedUp.filter((n) => n in NOT_BACKED_UP), new Set(backedUp).size]).toEqual([[], backedUp.length]);
    expect([...backedUp, ...Object.keys(NOT_BACKED_UP)].filter((n) => !schema.has(n))).toEqual([]);
    for (const [n, r] of Object.entries(NOT_BACKED_UP)) expect(r.trim().length, n).toBeGreaterThan(10);
    for (const t of BACKUP_TABLES) expect(t.key, t.name).toEqual(schema.get(t.name)?.key);
  });
  it("backs up missed account tables and lists every table after FK/owner parents", () => {
    for (const n of ["user_dietary_profiles", "user_allergen_checks", "food_membership_revisions", "shopping_periods",
      "shopping_lines", "shopping_pantry", "shopping_purchase_windows", "recipe_plan_selections", "recipe_plan_state",
      "recipe_consumed_slot_state", "favorites_catalog_recipes", "coach_action_undos", "coach_action_receipts",
      "food_signal_events", "taste_chip_receipts", "taste_dislike_removals"]) expect(backedUp, n).toContain(n);
    expect(fks.get("log_items")).toContain("food_refs");
    const late = BACKUP_TABLES.flatMap(({ name }, i) => [...(fks.get(name) ?? [])]
      .filter((p) => p !== name && backedUp.includes(p) && backedUp.indexOf(p) > i).map((p) => `${name} -> ${p}`));
    expect(late, "move each parent ahead of the table that references it").toEqual([]);
    for (const [p, c] of [["food_refs", "log_items"], ["food_refs", "user_food_prefs"], ["log_entries", "log_items"],
      ["recipes", "recipe_revisions"], ["recipe_revisions", "recipe_items"], ["shopping_periods", "shopping_lines"],
      ["shopping_lines", "shopping_purchase_windows"], ["coach_threads", "coach_messages"]]) {
      expect(backedUp.indexOf(p), `${p} < ${c}`).toBeLessThan(backedUp.indexOf(c));
    }
  });
});
