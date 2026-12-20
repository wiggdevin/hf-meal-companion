import { beforeEach, describe, expect, it } from "vitest";
import { putRow } from "@/lib/sync/idb";
import { entryFingerprint } from "@/lib/sync/fingerprint";
import { bindAccount, type AccountHandle } from "@/lib/device/account";
import type { LoggedFood, LoggedItem } from "@/lib/types";
import { DATE, E1, E2, GROUP_ID, OTHER_USER, resetDupAccount } from "@/tests/helpers/coloc-duplicates-helpers";
import { openGroupsFor, parseGroupRow, readOpenDuplicateGroups } from "./read";

const [E3, REF, T1, T2] = ["e3333333-3333-4333-8333-333333333333", "f0000000-0000-4000-8000-000000000001",
  "2026-10-08T12:31:00Z", "2026-10-08T12:33:00Z"];
const entry = (id: string, eaten_at: string, over: Record<string, unknown> = {}) => ({
  id, user_id: "u", local_date: DATE, slot: "meal-2", eaten_at, tz: "UTC", rev: 1, deleted_at: null,
  items: [{ id: `${id.slice(0, 8)}-item`, seq: 1, food_ref_id: REF, grams: 142, qty: 1, unit: "g",
    snapshot: { energy_kcal: { amount: 300, unit: "kcal" } } }], ...over,
});
const card = (id: string, at: string, kcal = 300): LoggedFood => ({
  id, foodId: "f", name: "Chicken thigh", portionLabel: "g", qty: 1, grams: 142, at,
  macros: { kcal, protein: 30, carbs: 0, fat: 10 },
  items: [{ id: "i", seq: 1, food_ref_id: REF, grams: 142, qty: 1, unit: "g",
    snapshot: { energy_kcal: { amount: kcal, unit: "kcal" } } as LoggedItem["snapshot"],
    foodId: "f", name: "Chicken thigh", portionLabel: "g", macros: { kcal, protein: 30, carbs: 0, fat: 10 } }],
});
const group = async (over: Record<string, unknown> = {}) => ({
  id: GROUP_ID, user_id: "u", local_date: DATE, slot: "meal-2", state: "open", rev: 1, merged_into_entry_id: null,
  fingerprint: await entryFingerprint({ localDate: DATE, slot: "meal-2", eatenAt: "2026-10-08T12:30:00Z",
    items: [{ canonicalFoodId: REF, grams: 142, qty: 1, unit: "g" }] }), ...over,
});
const ROWS = [entry(E1, T1), entry(E2, T2)];
const CARDS = [card(E1, T1), card(E2, T2)];
let h: AccountHandle;
beforeEach(async () => { h = await resetDupAccount(); });
describe("duplicates/read", () => {
  it.each([
    ["parseGroupRow valid and malformed", async () => {
      expect(parseGroupRow(await group())).toMatchObject({ id: GROUP_ID, state: "open", rev: 1 });
      for (const bad of [{ fingerprint: "\\x00" }, { state: "weird" }, { rev: "1" }]) expect(parseGroupRow(await group(bad))).toBeNull();
    }],
    ["openGroupsFor finds members oldest first", async () => {
      const out = await openGroupsFor(DATE, [await group()], [entry(E2, "2026-10-08T12:40:00Z"), ROWS[0]],
        [CARDS[0], card(E2, "2026-10-08T12:40:00Z", 310)]);
      expect([out.length, out[0].members.map((m) => m.entryId)]).toEqual([1, [E1, E2]]);
      expect(out[0].members[0]).toMatchObject({ itemNames: ["Chicken thigh"], kcal: 300 });
    }],
    ["openGroupsFor excludes other bucket/slot/day", async () => {
      const rows = [ROWS[0], entry(E2, "2026-10-08T12:50:00Z"), entry(E3, "2026-10-08T12:32:00Z", { slot: "meal-3" })];
      const cards = [CARDS[0], card(E2, "2026-10-08T12:50:00Z"), card(E3, "2026-10-08T12:32:00Z")];
      expect(await openGroupsFor(DATE, [await group()], rows, cards)).toEqual([]);
    }],
    ["openGroupsFor skips closed/other-day/deleted/single", async () => {
      const del = [ROWS[0], { ...ROWS[1], deleted_at: "2026-10-08T13:00:00Z" }];
      for (const [d, g, r, c] of [[DATE, { state: "dismissed" }, ROWS, CARDS], [DATE, { state: "merged" }, ROWS, CARDS],
        ["2026-10-09", {}, ROWS, CARDS], [DATE, {}, del, CARDS], [DATE, {}, ROWS, [CARDS[0]]]] as const) {
        expect(await openGroupsFor(d, [await group(g)], [...r], [...c])).toEqual([]);
      }
    }],
    ["openGroupsFor reports null kcal without snapshot", async () => {
      const pending = { ...CARDS[1], items: CARDS[1].items!.map((i) => ({ ...i, snapshot: {} })) };
      expect((await openGroupsFor(DATE, [await group()], ROWS, [CARDS[0], pending]))[0].members[1].kcal).toBeNull();
    }],
    ["readOpenDuplicateGroups isolates accounts", async () => {
      await putRow(h, "duplicate_groups", GROUP_ID, await group());
      await putRow(h, "log_entries", E1, ROWS[0]); await putRow(h, "log_entries", E2, ROWS[1]);
      expect(await readOpenDuplicateGroups(h, DATE, CARDS)).toHaveLength(1);
      expect(await readOpenDuplicateGroups(bindAccount(OTHER_USER), DATE, CARDS)).toEqual([]);
    }],
  ])("%s", (_n, fn) => fn());
});
