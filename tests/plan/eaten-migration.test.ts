import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const NAME = "20261026090000_plan_days_eaten_slots";
const upPath = `supabase/migrations/${NAME}.sql`, downPath = `supabase/migrations/down/${NAME}.down.sql`;
describe(NAME, () => {
  it("adds validated eaten-slot tombstones, preserves omitted fields and reverses cleanly", () => {
    expect([existsSync(upPath), existsSync(downPath)]).toEqual([true, true]);
    const up = readFileSync(upPath, "utf8"), down = readFileSync(downPath, "utf8");
    for (const needle of ["eaten_slots jsonb not null default '{}'::jsonb", "plan_days_eaten_slots_shape",
      "when p_payload ? 'eaten_slots'", ...["day_type_override", "floor_day", "swaps", "slot_notes", "item_overrides"]
        .map((f) => `when p_payload ? '${f}'`)]) expect(up).toContain(needle);
    expect(down).toContain("drop column if exists eaten_slots");
    expect(down).toContain("item_overrides = excluded.item_overrides");
  });
});
