import { describe, expect, it } from "vitest";
import { readTasteHistory } from "@/lib/server/taste-history";
import { A, LIST_A, REF, TODAY, tasteDb, tasteTables } from "@/tests/helpers/taste-fixture";
const choiceDates = async (zone: string | null, updatedAt: string) => (await readTasteHistory(tasteDb({
  ...tasteTables(), user_settings: zone ? [{ user_id: A, time_zone: zone }] : [],
  shopping_lines: [{ user_id: A, period_id: LIST_A, origin: "manual", name: "Bananas",
    identity: { foodRefId: REF.c902 }, deleted_at: null, rev: 1, updated_at: updatedAt }],
}).client, A, TODAY)).choices.filter((c) => c.kind === "shopping_manual").map((c) => c.localDate);
describe("taste history: manual shopping lines by the account's day", () => {
  it.each([["America/Los_Angeles", "2026-10-07T04:00:00.000Z", [TODAY]],
    ["Pacific/Auckland", "2026-10-05T19:00:00.000Z", [TODAY]], ["Pacific/Auckland", "2026-10-06T19:00:00.000Z", []],
    [null, "2026-10-06T10:00:00.000Z", [TODAY]], [null, "2026-10-07T04:00:00.000Z", []]])(
    "zone=%s updatedAt=%s -> %j", async (z, ts, exp) => { expect(await choiceDates(z, ts)).toEqual(exp); }); });
