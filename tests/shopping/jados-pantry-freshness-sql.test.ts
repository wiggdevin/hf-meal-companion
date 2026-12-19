import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const ORIGINAL = read("supabase/migrations/20261128090000_recipe_plan_accept.sql");
const KEEPS = read("supabase/migrations/20261209090300_recipe_accept_keeps_selection.sql");
const UNKNOWN_STOCK = read("supabase/migrations/20261231100000_recipe_accept_unknown_need_stock.sql");
const GLOBAL_CLOCK = read("supabase/migrations/20270105110100_recipe_catalog_global_clock.sql");
const UP = read("supabase/migrations/20270115090000_jados_pantry_freshness.sql");
const DOWN = read("supabase/migrations/down/20270115090000_jados_pantry_freshness.down.sql");

const literals = (sql: string, name: string) => {
  const start = sql.indexOf(`${name} text[] := array[`);
  return [...sql.slice(start, sql.indexOf("];", start)).matchAll(/'((?:[^']|'')*)'/g)]
    .map((m) => m[1].replaceAll("''", "'"));
};
const count = (text: string, part: string) => text.split(part).length - 1;
const patchArray = (body: string, sql: string) => {
  const [anchors, replacements] = [literals(sql, "anchors"), literals(sql, "replacements")];
  return anchors.reduce((acc, anchor, i) => {
    expect(count(acc, anchor)).toBe(1);
    return acc.replace(anchor, replacements[i]);
  }, body);
};
const patchSingle = (body: string, sql: string) => {
  const anchor = /anchor text := \$a\$([\s\S]*?)\$a\$;/.exec(sql)?.[1];
  const patched = /patched text := \$a\$([\s\S]*?)\$a\$;/.exec(sql)?.[1];
  expect(anchor && patched).toBeTruthy();
  expect(count(body, anchor!)).toBe(1);
  return body.replace(anchor!, patched!);
};
const priorBody = () => {
  const open = ORIGINAL.indexOf("$$", ORIGINAL.indexOf("create function public.recipe_accept_preview(")) + 2;
  const raw = ORIGINAL.slice(open, ORIGINAL.indexOf("$$;", open));
  return patchSingle(patchArray(patchArray(raw, KEEPS), UNKNOWN_STOCK), GLOBAL_CLOCK);
};

describe("20270115090000_jados_pantry_freshness.sql", () => {
  const [anchors, replacements] = [literals(UP, "anchors"), literals(UP, "replacements")];

  it("patches recipe_accept_preview at exact anchors, satisfies JD-005/JD-006, and reverts byte-for-byte", () => {
    const prev = priorBody();
    expect([anchors.length, replacements.length]).toEqual([3, 3]);
    for (const anchor of anchors) expect(count(prev, anchor)).toBe(1);
    expect(prev).not.toContain("JD-005 (JADOS 04)");
    for (const snippet of [
      "if position('JD-005 (JADOS 04)' in definition) > 0 then",
      "set local lock_timeout = '3s';",
      "revoke all on function public.recipe_accept_preview(uuid,uuid,boolean) from public, anon;",
      "grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;",
    ]) expect(UP).toContain(snippet);

    const body = patchArray(prev, UP);
    for (const snippet of [
      "and (confirmed_at at time zone v_period.timezone)::date >= (",
      "case when v_period.end_date < (now() at time zone v_period.timezone)::date",
      ") - 14;",
      "or greatest(0, (v_expected_line->>'needGrams')::numeric",
      "> coalesce(buy_grams, greatest(0, need_grams - coalesce(confirmed_stock_grams, 0)))",
      "and coalesce(v_window_buy, greatest(0, v_window_need - coalesce(v_window_stock, 0)))",
      "<= coalesce(v_window.buy_grams, greatest(0, v_window.need_grams - coalesce(v_window.confirmed_stock_grams, 0)));",
      "W024 (audit A049)", "kept selection changed", "W072",
    ]) expect(body).toContain(snippet);

    expect([literals(DOWN, "anchors"), literals(DOWN, "replacements")]).toEqual([anchors, replacements]);
    const reverted = replacements.reduce((acc, rep, i) => {
      expect(count(acc, rep)).toBe(1);
      return acc.replace(rep, anchors[i]);
    }, body);
    expect(reverted).toBe(prev);
    expect(DOWN).toContain("if position('JD-005 (JADOS 04)' in definition) = 0 then return; end if;");
    expect(DOWN).toContain("grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;");
  });
});
