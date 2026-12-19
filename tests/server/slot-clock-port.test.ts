import { expect, it, vi } from "vitest";
const captured = vi.hoisted(() => ({ ports: null as null | Record<string, unknown> }));
vi.mock("@/lib/coach/suggest", () => ({
  suggestOptions: vi.fn(async (_input: unknown, ports: Record<string, unknown>) => { captured.ports = ports; return []; }),
}));
import { defaultPorts } from "@/lib/server/coach-ports";
import { buildDayContext } from "@/lib/server/day-context";
import { seeded } from "../coach/context-fixtures";
it("slotClock reads the named slot's planned time on the viewed date", async () => {
  const admin = seeded();
  const profile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] } as never;
  const ports = defaultPorts(admin, admin, () => "id",
    { tz: "America/Denver", date: "2026-09-15", now: "2026-09-15T18:00:00.000Z" }, { profile });
  await ports.suggest("u1", { kind: "meal", count: 3, slot: "meal-1" });
  const slotClock = captured.ports!.slotClock as (slot: string) => Promise<string | null>;
  const meal1 = (await buildDayContext(admin, "u1", "2026-09-15", "America/Denver")).slots.find((r) => r.slot === "meal-1")!.time;
  expect([await slotClock("meal-1"), await slotClock("meal-6")]).toEqual([meal1, null]);
});
