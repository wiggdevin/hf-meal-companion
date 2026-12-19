import { expect, it } from "vitest";
import { makeExecutors } from "@/lib/coach/executors";
import { lookupTool } from "@/lib/coach/registry";
import { defaultPorts, skipPreview } from "@/lib/server/coach-ports";
import { seeded } from "../coach/context-fixtures";
const TUESDAY = "2026-09-15";
it("previews a skip on the named date from its own plan and logs", async () => {
  const preview = await skipPreview(seeded(), "u1", TUESDAY, "meal-3");
  if (!preview.ok) throw new Error(preview.reason);
  expect(preview.freedKcal).toBeGreaterThan(0);
  expect(preview.rows.find((row) => row.slot === "meal-1")?.state).toBe("eaten");
  expect(preview.absorbedBy.length).toBeGreaterThan(0);
  expect(await skipPreview(seeded(), "u1", TUESDAY, "meal-1")).toMatchObject({ ok: false });
});
it("wires preview_skip as a meal-slot read tool and handles missing port", async () => {
  const tool = lookupTool("preview_skip")!;
  expect([tool.effect, tool.input.safeParse({ date: TUESDAY, slot: "meal-2" }).success,
    tool.input.safeParse({ date: TUESDAY, slot: "coffee" }).success]).toEqual(["read", true, false]);
  const executors = makeExecutors(defaultPorts(seeded(), seeded(), () => "id", { tz: "America/Denver", date: TUESDAY }));
  expect(await executors.preview_skip("u1", { date: TUESDAY, slot: "meal-3" })).toMatchObject({ ok: true, slot: "meal-3" });
  expect(await makeExecutors({} as never).preview_skip("u1", { date: TUESDAY, slot: "meal-3" })).toMatchObject({ ok: false });
});
