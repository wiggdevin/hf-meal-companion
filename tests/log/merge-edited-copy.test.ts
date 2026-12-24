/** Merging duplicates deletes a copy only as the person saw it: one that another phone changed since stays. */
import { beforeEach, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { mergeGroup } from "@/lib/duplicates/actions";
import { fingerprintOfRow, readOpenDuplicateGroups } from "@/lib/duplicates/read";
import { finishPendingDeletes } from "@/lib/log/delete-entry";
import { deletedFor } from "@/lib/log/pending";
import { getDay, updateDay, upsertExtra } from "@/lib/store";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { DATE, E1, E2, GROUP_ID, resetDupAccount } from "@/tests/helpers/coloc-duplicates-helpers";
import { TEST_USER } from "@/tests/helpers/account";

type Row = Record<string, unknown>;
const net = vi.hoisted(() => ({ online: true, rows: {} as Record<string, Record<string, unknown>> }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: "11111111-1111-4111-8111-111111111111" } } }) },
  from: () => ({ select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () =>
    net.online ? { data: net.rows[id] ?? null, error: null } : { data: null, error: { message: "offline" } } }) }) }),
}) }));

const REF = "f1111111-1111-4111-8111-111111111111", [AT1, AT2] = [`${DATE}T12:31:00Z`, `${DATE}T12:33:00Z`];
const entry = (id: string, eaten_at: string, change: Row = {}) => ({ id, local_date: DATE, slot: "meal-2", eaten_at, tz: "UTC", title: "Rice", note: null,
  method: "text", rev: 1, deleted_at: null, created_at: eaten_at, updated_at: eaten_at,
  items: [{ id: id.replace(/^../, "aa"), seq: 0, food_ref_id: REF, label: "Rice", grams: 150, qty: 150, unit: "g", snapshot: { energy_kcal: 200 } }], ...change });
const deletes = async () => (await allOps(h)).filter((op) => op.entity === "log_entries").map((op) => [op.entity_id, op.kind, op.base_rev, op.exact_rev]);
const group = async () => (await getRow(h, "duplicate_groups", GROUP_ID))?.state;
const shown = () => getDay(DATE)?.extras?.map((e) => e.id).sort();
const open = async () => (await readOpenDuplicateGroups(h, DATE, getDay(DATE)?.extras ?? []))[0];

let h: AccountHandle;
beforeEach(async () => {
  h = await resetDupAccount(); updateDay(DATE, { extras: [] }); net.online = true;
  for (const row of [entry(E1, AT1), entry(E2, AT2)]) {
    net.rows[row.id] = row; await putRow(h, "log_entries", row.id, row);
    upsertExtra(DATE, { id: row.id, foodId: REF, name: "Rice", slot: "meal-2", portionLabel: "150 g", qty: 1, grams: 150,
      macros: { kcal: 300, protein: 6, carbs: 60, fat: 1 }, at: row.eaten_at, rev: 1 });
  }
  await putRow(h, "duplicate_groups", GROUP_ID, { id: GROUP_ID, user_id: TEST_USER, local_date: DATE, fingerprint: await fingerprintOfRow(entry(E1, AT1)),
    slot: "meal-2", state: "open", merged_into_entry_id: null, decided_at: null, rev: 1, created_at: AT2 });
});

it("deletes the newer copy at the revision the person saw", async () => {
  expect(await mergeGroup(h, await open())).toBe("queued");
  expect([await deletes(), await group(), shown()]).toEqual([[[E2, "delete", 1, true]], "merged", [E1]]);
});

it("keeps a copy that another phone changed, and the group stays open", async () => {
  net.rows[E2] = entry(E2, AT2, { rev: 2, note: "from the other phone" });
  expect(await mergeGroup(h, await open())).toBe("missing");
  expect([await deletes(), await group(), shown()]).toEqual([[], "open", [E1, E2]]);
  expect(await getRow(h, "log_entries", E2)).toMatchObject({ rev: 2, note: "from the other phone" });
});

it("brings the changed copy back when the merge was tapped without signal", async () => {
  net.online = false;
  expect(await mergeGroup(h, await open())).toBe("queued");
  expect([await deletes(), shown()]).toEqual([[], [E1]]);
  net.online = true;
  net.rows[E2] = entry(E2, AT2, { rev: 2, note: "from the other phone" });
  await finishPendingDeletes(h, await deletedFor(h, TEST_USER));
  expect([await deletes(), shown(), await group()]).toEqual([[], [E1, E2], "open"]);
});

it("keeps a copy whose change was pulled between the tap and the delete", async () => {
  const tapped = await open(), row = entry(E2, AT2, { rev: 2, note: "from the other phone" });
  net.rows[E2] = row; await putRow(h, "log_entries", E2, row);
  expect(await mergeGroup(h, tapped)).toBe("missing");
  expect([await deletes(), await group(), shown()]).toEqual([[], "open", [E1, E2]]);
});
