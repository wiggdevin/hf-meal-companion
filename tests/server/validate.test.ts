import { expect, it } from "vitest";
import { dailyQuerySchema } from "@/lib/health/contract";
import { isCalendarDate, parseLimit, parseUuid } from "@/lib/server/validate";
it("accepts only real calendar dates", () => {
  expect([isCalendarDate("2026-02-28"), isCalendarDate("2028-02-29")]).toEqual([true, true]);
  for (const bad of ["2026-13-45", "2026-02-31", "2026-2-1", "abc", ""]) expect(isCalendarDate(bad)).toBe(false);
  expect(dailyQuerySchema.safeParse({ from: "2026-13-45", to: "2026-01-01" }).success).toBe(false);
});
it("parses uuids and whole-number limits, answering 400 otherwise", () => {
  const id = "5f1b1a2c-0000-4000-8000-0000000000a1";
  const o = { max: 50, fallback: 50 };
  expect([parseUuid(id), parseLimit(null, o), parseLimit("7", o)]).toEqual([id, 50, 7]);
  expect(() => parseUuid("pr1")).toThrowError(expect.objectContaining({ status: 400 }));
  for (const bad of ["abc", "2.5", "0", "51", "-1", ""]) {
    expect(() => parseLimit(bad, o)).toThrowError(expect.objectContaining({ status: 400 }));
  }
});
