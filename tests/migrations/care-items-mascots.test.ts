// W145: 20270105120000 widens care_items.mascots; expected lists frozen as of 2026-10-17.
import { describe, expect, it } from "vitest";
import { migPair } from "./_sql-read";

const [UP, DOWN] = migPair("20270105120000_care_items_mascots_widen.sql");
const rows = new Map([...UP.matchAll(/\('([a-z-]+)', array\[([^\]]+)\]\)/g)]
  .map(([, id, list]) => [id, [...list.matchAll(/'([a-z]+)'/g)].map(([, m]) => m)] as const));
const ALL = ["sprout", "blueberry", "mushroom", "peapod"];
const NO_POD = ["sprout", "blueberry", "mushroom"];
const EXPECTED = { "leaf-pin": ALL, mittens: ALL, "bucket-hat": NO_POD, "knitted-hat": NO_POD,
  glasses: ALL, sunglasses: ALL, shorts: ALL };

describe("20270105120000_care_items_mascots_widen.sql", () => {
  it("widens the seven wearables, keeps Pod out of hats, and restores Sprout-only on down", () => {
    expect(Object.fromEntries(rows)).toEqual(EXPECTED);
    expect(rows.get("bucket-hat")).not.toContain("peapod");
    expect(rows.get("knitted-hat")).not.toContain("peapod");
    expect(UP).toContain("where m <> all(c.mascots)");
    expect(UP).toContain("not (c.mascots @> w.wearers)");
    expect(UP).not.toMatch(/\bdelete\b|\balter\b|\bdrop\b/i);
    expect(DOWN).toContain("set mascots = array['sprout']");
    for (const id of Object.keys(EXPECTED)) expect(DOWN).toContain(`'${id}'`);
    expect(DOWN).not.toContain("'massage'");
  });
});
