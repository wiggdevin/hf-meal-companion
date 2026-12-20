// W107: snapshot v3 size by section and privacy-safe build log line (lengths and counts only).
import { describe, expect, it, vi } from "vitest";
import { SNAPSHOT_V3_MAX_BYTES, SNAPSHOT_V3_SECTIONS, snapshotV3Size } from "@/lib/meals/snapshot-v3";
import { checkByteBudget } from "@/lib/server/meal-snapshot-v3";
import { ITEMS, OPEN_ACCOUNT, openSnapshot } from "@/tests/helpers/open-snapshot";
import { CHICKEN } from "./_fixtures";
describe("snapshotV3Size and checkByteBudget log", () => {
  it("measures sections in UTF-8 bytes, logs privacy-safe metrics, skips untimed, and redacts overage", () => {
    const body = openSnapshot({ favored: [CHICKEN] }), size = snapshotV3Size(body);
    const universe = Object.values(body.foods).filter((e) => e.source === "universe").length;
    expect([size.bytes, SNAPSHOT_V3_SECTIONS.every((s) => size.sections[s] === Buffer.byteLength(JSON.stringify(body[s]), "utf8")),
      size.counts]).toEqual([Buffer.byteLength(JSON.stringify(body), "utf8"), true,
      { favored: 1, universe, foods: 1 + universe, excluded: body.excluded.length }]);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect([checkByteBudget(body, SNAPSHOT_V3_MAX_BYTES, 123.4) === body, info.mock.calls.length]).toEqual([true, 1]);
    expect(info.mock.calls[0][1]).toMatchObject({ metric: "snapshot_v3_build", buildMs: 123, over: false });
    const line = JSON.stringify(info.mock.calls[0]);
    expect([[OPEN_ACCOUNT, "Chicken", CHICKEN.userRefId].some((s) => line.includes(s)),
      ITEMS.some((it) => line.includes(it.food.name))]).toEqual([false, false]);
    info.mockClear(); checkByteBudget(openSnapshot()); expect(info).not.toHaveBeenCalled(); info.mockRestore();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    checkByteBudget(body, 1); const errLine = JSON.stringify(error.mock.calls[0]);
    expect([errLine.includes("snapshot_v3_overage"), errLine.includes(OPEN_ACCOUNT)]).toEqual([true, false]);
    error.mockRestore();
  });
});
