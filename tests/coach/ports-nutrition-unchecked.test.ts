// Round 8: coach get_plan / get_entries carry nutrition_unchecked when partial check failed.
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/day-context", async (o) => ({
  ...(await o<typeof import("@/lib/server/day-context")>()),
  buildDayContext: vi.fn(async (_a: unknown, _u: string, date: string) => ({
    date, dayType: "rest", targets: null, slots: [], consumed: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
    remaining: null, stillToEat: "Targets are not set.", consumedPartial: false, nutritionUnchecked: true,
    entries: [{ entryId: "e1", at: "12:00", slot: "snack", name: "Item", items: [], macros: "0 kcal" }] })),
}));
const { defaultPorts } = await import("@/lib/server/coach-ports");
it("flags nutrition_unchecked on get_plan and every get_entries row", async () => {
  const ports = defaultPorts({} as never, {} as never, () => "id", { tz: "UTC", date: "2026-10-01" });
  expect(await ports.dayPlan("u1", "2026-09-30")).toMatchObject({ nutrition_unchecked: true });
  expect(await ports.dayEntries("u1", "2026-09-30")).toEqual([expect.objectContaining({ entryId: "e1", nutrition_unchecked: true })]);
});
