// Static replay checks on `20270115090000_jados_pantry_freshness.sql` and its down file.
// Replays every migration that defines or patches `public.recipe_accept_preview(uuid,uuid,boolean)`
// in timestamp order, then verifies the down migration restores the prior body byte for byte.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const ORIGINAL = read("supabase/migrations/20261128090000_recipe_plan_accept.sql");
const KEEPS = read("supabase/migrations/20261209090300_recipe_accept_keeps_selection.sql");
const UNKNOWN_STOCK = read("supabase/migrations/20261231100000_recipe_accept_unknown_need_stock.sql");
const GLOBAL_CLOCK = read("supabase/migrations/20270105110100_recipe_catalog_global_clock.sql");
const UP = read("supabase/migrations/20270115090000_jados_pantry_freshness.sql");
const DOWN = read("supabase/migrations/down/20270115090000_jados_pantry_freshness.down.sql");

function literals(sql: string, name: string): string[] {
  const start = sql.indexOf(`${name} text[] := array[`);
  const end = sql.indexOf("];", start);
  return [...sql.slice(start, end).matchAll(/'((?:[^']|'')*)'/g)]
    .map((match) => match[1].replaceAll("''", "'"));
}

const occurrences = (text: string, part: string) => text.split(part).length - 1;

function patchArray(body: string, sql: string): string {
  const anchors = literals(sql, "anchors");
  const replacements = literals(sql, "replacements");
  anchors.forEach((anchor, index) => {
    expect(occurrences(body, anchor)).toBe(1);
    body = body.replace(anchor, replacements[index]);
  });
  return body;
}

function patchSingle(body: string, sql: string): string {
  const anchor = /anchor text := \$a\$([\s\S]*?)\$a\$;/.exec(sql)?.[1];
  const patched = /patched text := \$a\$([\s\S]*?)\$a\$;/.exec(sql)?.[1];
  expect(anchor).toBeTruthy();
  expect(patched).toBeTruthy();
  expect(occurrences(body, anchor!)).toBe(1);
  return body.replace(anchor!, patched!);
}

/** The body Postgres holds right before `20270115090000_jados_pantry_freshness.sql`. */
function priorBody(): string {
  const start = ORIGINAL.indexOf("create function public.recipe_accept_preview(");
  const open = ORIGINAL.indexOf("$$", start) + 2;
  let body = ORIGINAL.slice(open, ORIGINAL.indexOf("$$;", open));
  body = patchArray(body, KEEPS);
  body = patchArray(body, UNKNOWN_STOCK);
  body = patchSingle(body, GLOBAL_CLOCK);
  return body;
}

describe("20270115090000_jados_pantry_freshness.sql", () => {
  const anchors = literals(UP, "anchors");
  const replacements = literals(UP, "replacements");

  it("patches the current recipe_accept_preview body at exact anchors with idempotency and grants", () => {
    expect(anchors).toHaveLength(3);
    expect(replacements).toHaveLength(3);
    const body = priorBody();
    for (const anchor of anchors) expect(occurrences(body, anchor)).toBe(1);
    expect(body).not.toContain("JD-005 (JADOS 04)");
    expect(UP).toContain("if position('JD-005 (JADOS 04)' in definition) > 0 then");
    expect(UP).toContain("set local lock_timeout = '3s';");
    expect(UP).toContain("revoke all on function public.recipe_accept_preview(uuid,uuid,boolean) from public, anon;");
    expect(UP).toContain("grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;");
  });

  it("JD-005 excludes stale pantry (>14d) and JD-006 reopens checked lines & windows on buy growth", () => {
    const body = patchArray(priorBody(), UP);
    expect(body).toContain("and (confirmed_at at time zone v_period.timezone)::date >= (");
    expect(body).toContain("case when v_period.end_date < (now() at time zone v_period.timezone)::date");
    expect(body).toContain(") - 14;");
    // JD-006 line checked reopen on effective buy growth
    expect(body).toContain("or greatest(0, (v_expected_line->>'needGrams')::numeric");
    expect(body).toContain("> coalesce(buy_grams, greatest(0, need_grams - coalesce(confirmed_stock_grams, 0)))");
    // JD-006 purchase window preserve check on effective buy growth
    expect(body).toContain("and coalesce(v_window_buy, greatest(0, v_window_need - coalesce(v_window_stock, 0)))");
    expect(body).toContain("<= coalesce(v_window.buy_grams, greatest(0, v_window.need_grams - coalesce(v_window.confirmed_stock_grams, 0)));");
    // Prior migration markers remain intact.
    expect(body).toContain("W024 (audit A049)");
    expect(body).toContain("kept selection changed");
    expect(body).toContain("W072");
  });

  it("down restores the previous body byte for byte", () => {
    expect(literals(DOWN, "anchors")).toEqual(anchors);
    expect(literals(DOWN, "replacements")).toEqual(replacements);
    let body = patchArray(priorBody(), UP);
    replacements.forEach((replacement, index) => {
      expect(occurrences(body, replacement)).toBe(1);
      body = body.replace(replacement, anchors[index]);
    });
    expect(body).toBe(priorBody());
    expect(DOWN).toContain("if position('JD-005 (JADOS 04)' in definition) = 0 then return; end if;");
    expect(DOWN).toContain("grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;");
  });
});
