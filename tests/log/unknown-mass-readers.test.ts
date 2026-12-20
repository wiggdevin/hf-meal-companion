/** t17 gap 1 & round 4: unknown mass (`grams: null`) across contract, writer, readers, rounding, re-pin, reconcile. */
import { describe, expect, it, vi } from "vitest";
import { ENTRY_ID, fakeClient, ITEM_ID, REF_A, req } from "@/tests/helpers/log-fake-client";
import type { AccountHandle } from "@/lib/device/account";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import { logCommitRequestSchema, unknownMassRefIssues, type LogCommitResponse } from "@/lib/log/contract";
import { mergedItems } from "@/lib/log/card-items";
import { catalogCard } from "@/lib/log/catalog-card";
import { refreshCatalogPicks } from "@/lib/log/deferred-refresh";
import { isCompleteEntryRow } from "@/lib/log/entry-row";
import { amountLabel, entryMass, massOf } from "@/lib/log/mass";
import { mealCard } from "@/lib/log/meal-card";
import type { LogPick } from "@/lib/log/picked-commit";
import { reconcileEntry, reconcileFromEntity } from "@/lib/log-commit-settle";
import { computeUnitSnapshot } from "@/lib/nutrients/snapshot";
import { buildCommitRequest } from "@/lib/log-client";
import { fingerprintSource } from "@/lib/sync/fingerprint";
import { flattenMeals } from "@/lib/server/export-meals";
import type { LoggedFood, LoggedItem } from "@/lib/types";

vi.mock("server-only", () => ({}));
const { applyLogEntry } = await import("@/lib/server/log");
const { loggedEntries, toDayContext } = await import("@/lib/server/day-context");

const PER_UNIT = { energy_kcal: 78, protein: 2, carbohydrate: 14, fat_total: 1 };
const META = { source: "user", source_version: "per_unit", revision_id: null };
const AT = "2026-09-11T16:00:00.000Z", ZERO = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const unit = (over: Record<string, unknown> = {}) =>
  ({ id: ITEM_ID, seq: 1, food_ref_id: REF_A, qty: 2, unit: "pouch", grams: null, per_unit: PER_UNIT, ...over });
const ok = (over: Record<string, unknown> = {}) => logCommitRequestSchema.safeParse(req([unit(over)])).success;
const ctx = async (log_items: Record<string, unknown>[], filter = false) => {
  const tables: Record<string, Record<string, unknown>[]> = {
    log_entries: [{ id: ENTRY_ID, user_id: "u1", local_date: "2026-09-11", eaten_at: AT,
      tz: "UTC", slot: "snack", note: null, deleted_at: null, log_items }],
    food_refs: [{ id: REF_A, catalog_food_id: null, user_food_id: "f1", user_foods: { name: "Pouch" } }],
  };
  const from = (table: string) => {
    const keep: ((r: Record<string, unknown>) => boolean)[] = [];
    const on = (c: string, fn: (v: unknown) => boolean) => { if (filter) keep.push((r) => !(c in r) || fn(r[c])); return b; };
    const b: Record<string, unknown> = {
      select: () => b, order: () => b, eq: (c: string, v: unknown) => on(c, (x) => x === v),
      is: (c: string, v: unknown) => on(c, (x) => x === v), in: (c: string, vs: unknown[]) => on(c, (x) => vs.includes(x)),
      then: (res: (v: unknown) => unknown) => Promise.resolve({
        data: (tables[table] ?? []).filter((r) => keep.every((k) => k(r))), error: null }).then(res),
    };
    return b;
  };
  const [{ entry }] = await loggedEntries({ from } as never, "u1", "2026-09-11");
  const out = toDayContext({ date: "2026-09-11", dayType: "rest", targets: null, slots: [], extras: [entry],
    consumed: ZERO } as never, "UTC", [{ entry, slot: "snack" }]);
  return { entry, line: out.entries[0] };
};

describe("contract, server writer & readers", () => {
  it("validates null-mass contract, restricts to own food, and returns stored null", async () => {
    expect([ok(), ok({ per_unit: undefined }), ok({ grams: 50 })]).toEqual([true, true, false]);
    for (const o of [{ food_revision_id: 10 }, { portion_id: 3 }, { unit: "g" }, { qty: 0 },
      { per_unit: { protein: -1 } }, { per_unit: { protein: "2" } }]) expect(ok(o), JSON.stringify(o)).toBe(false);
    const built = buildCommitRequest({ entryId: ENTRY_ID, eatenAt: new Date(0), tz: "UTC", slot: "meal-1", items: [
      { id: ITEM_ID, foodRefId: REF_A, revision: { revision_id: null }, grams: null, qty: 2, unit: "pouch", perUnit: PER_UNIT },
      { id: ITEM_ID, foodRefId: REF_A, revision: { revision_id: null }, grams: 40, qty: 1, unit: "g", perUnit: PER_UNIT },
    ] });
    expect([built.items[0], "per_unit" in built.items[1]]).toEqual([expect.objectContaining({ grams: null, per_unit: PER_UNIT }), false]);
    expect(unknownMassRefIssues([unit()] as never, (id) => ({ [REF_A]: "catalog" })[id]))
      .toEqual([{ path: "items.0.grams", message: expect.stringContaining("own food") }]);
    expect([unknownMassRefIssues([unit()] as never, () => undefined).length, unknownMassRefIssues([unit()] as never, () => "user"),
      unknownMassRefIssues([unit({ grams: 40, per_unit: undefined })] as never, () => "catalog")]).toEqual([1, [], []]);
    const catDb = fakeClient({ tables: { food_refs: [{ id: REF_A, kind: "catalog", user_food_id: null, catalog_food_id: 7 }] },
      rpc: { apply_sync_op: { status: "applied", rev: 1 } } });
    expect(await applyLogEntry(catDb.client, "u1", req([unit({ per_unit: { energy_kcal: 9999 } })])))
      .toMatchObject({ status: "invalid", issues: [{ path: "items.0.grams", message: expect.stringContaining("own food") }] });
    expect(catDb.rpc.mock.calls.some((c) => c[0] === "apply_sync_op")).toBe(false);

    const db = fakeClient({ tables: {
      food_refs: [{ id: REF_A, kind: "user", user_food_id: "f1", catalog_food_id: null }],
      log_items: [{ id: ITEM_ID, entry_id: ENTRY_ID, seq: 1, food_ref_id: REF_A, qty: 2, unit: "pouch",
        grams: null, portion_id: null, food_revision_id: null, was_edited: false, confidence: null, snapshot: {} }],
    }, rpc: { apply_sync_op: { status: "applied", rev: 1 } } });
    const out = await applyLogEntry(db.client, "u1", req([unit()]));
    const call = db.rpc.mock.calls.find((c) => c[0] === "apply_sync_op");
    expect((call?.[1] as { p_op: { payload: { items: Record<string, unknown>[] } } }).p_op.payload.items[0])
      .toMatchObject({ grams: null, per_unit: PER_UNIT, qty: 2, unit: "pouch" });
    expect((out as { items: { grams: number | null }[] }).items[0].grams).toBeNull();
  });

  it("keeps unknown mass across snapshot, merge, card, fingerprint, export & coach context", async () => {
    const s = computeUnitSnapshot({ ...PER_UNIT, nope: 3, fiber_total: Number.NaN }, 2, META);
    expect([Object.keys(s).sort(), s.energy_kcal]).toEqual([["carbohydrate", "energy_kcal", "fat_total", "protein"],
      expect.objectContaining({ amount: 156, basis: "per_unit", unit: "kcal" })]);
    expect(computeUnitSnapshot(PER_UNIT, 1 / 3, { ...META, source_version: "x" }).protein.amount).toBe(0.6667);
    const base = { id: ENTRY_ID, foodId: "meal", name: "x", portionLabel: "1", qty: 1, grams: 0, macros: ZERO, at: AT };
    const row = { id: ITEM_ID, seq: 1, food_ref_id: REF_A, qty: 2, unit: "pouch", grams: null, snapshot: {} };
    expect(mergedItems(base, [row])[0]).toMatchObject({ grams: null, portionLabel: "2 pouch" });
    expect([isCompleteEntryRow({ rev: 1, items: [row] }), isCompleteEntryRow({ rev: 1, items: [{ ...row, qty: null }] })])
      .toEqual([true, false]);
    expect([entryMass([{ grams: 40 }, { grams: null }]), entryMass([{ grams: 40 }]), massOf(null), massOf("12.5"), massOf("abc"),
      amountLabel({ grams: null, qty: 2, unit: "pouch" })])
      .toEqual([{ grams: 40, massUnknown: true }, { grams: 40, massUnknown: false }, null, 12.5, null, "2 pouch"]);
    const m = { kcal: 156, protein: 4, carbs: 28, fat: 2 };
    const pouch: LoggedFood = { id: "p", foodId: "pouch", name: "Pouch", portionLabel: "2 pouch", qty: 2, grams: 0,
      massUnknown: true, macros: m, at: AT, items: [{ id: "pi", seq: 1, food_ref_id: "local:pouch", grams: null,
        qty: 2, unit: "pouch", snapshot: {}, foodId: "pouch", name: "Pouch", portionLabel: "2 pouch", macros: m }] };
    const oats: LoggedFood = { id: "o", foodId: "oats", name: "Oats", portionLabel: "40 g", qty: 1, grams: 40,
      macros: { kcal: 150, protein: 5, carbs: 27, fat: 3 }, at: AT };
    expect(mealCard({ entryId: ENTRY_ID, at: new Date(AT), items: [oats, pouch], catalogItems: [], name: "", note: "" }))
      .toMatchObject({ grams: 40, massUnknown: true, items: [{ grams: 40 }, { grams: null }] });
    const fp = { localDate: "2026-09-11", slot: "meal-1", eatenAt: AT };
    expect(fingerprintSource({ ...fp, items: [{ canonicalFoodId: "r", grams: 102 }] })).toMatch(/\|r:100$/);
    expect(fingerprintSource({ ...fp, items: [{ canonicalFoodId: "r", grams: null, qty: 2, unit: "pouch" }] })).toMatch(/\|r:u2pouch$/);
    const [exp] = flattenMeals([{ id: ENTRY_ID, tz: "UTC", log_items: [{ seq: 1, qty: 2, unit: "pouch", grams: null,
      food_ref_id: REF_A, snapshot: {} }] }]);
    expect([exp.grams, exp.energy_kcal]).toEqual([null, null]);

    const empty = await ctx([{ seq: 1, qty: 2, unit: "pouch", grams: null, food_ref_id: REF_A,
      food_revision_id: null, snapshot: {} }], true);
    expect(empty.entry.items?.[0]).toMatchObject({ grams: null, qty: 2, unit: "pouch", portionLabel: "2 pouch" });
    expect([empty.entry.grams, empty.entry.massUnknown, empty.line.items[0], empty.line.macros])
      .toEqual([0, true, "2 pouch Pouch - nutrition unknown", "nutrition unknown"]);
    expect(JSON.stringify(empty.line)).not.toMatch(/\b0 kcal|\b0 g\b|NaN/);
    const partial = { seq: 1, qty: 2, unit: "pouch", grams: null, food_ref_id: REF_A,
      snapshot: { protein: { amount: 10, unit: "g", basis: "per_unit", source: "user", source_version: "per_unit", revision_id: null } } };
    const one = (await ctx([partial])).line;
    const kcal = { amount: 100, unit: "kcal", basis: "per_100g", source: "usda", source_version: "v", revision_id: 1 };
    const mixed = (await ctx([{ ...partial, seq: 2 }, { seq: 1, qty: 50, unit: "g", grams: 50, food_ref_id: REF_A,
      snapshot: { energy_kcal: kcal } }])).line;
    expect([one.items[0], one.macros, mixed.macros])
      .toEqual(["2 pouch Pouch - ? kcal 10P 0C 0F", "? kcal 10P 0C 0F", "100 kcal 10P 0C 0F + 1 unknown"]);
    expect(JSON.stringify([one, mixed])).not.toMatch(/\b0 kcal/);
  });
});

describe("round 4: rounding, portion re-pin & reconcile", () => {
  it("rounds once from exact per_unit, re-pins matching portions only, and reconciles mass/label", async () => {
    const q = computeUnitSnapshot({ protein: 1.0001 }, 0.25, META).protein;
    expect(q).toMatchObject({ amount: 0.25, per_unit: 1.0001, basis: "per_unit" });
    expect(computeUnitSnapshot({ protein: q.per_unit as number }, 0.5, META).protein).toMatchObject({ amount: 0.5001, per_unit: 1.0001 });
    expect(computeUnitSnapshot({ protein: 1.0001 }, 3, META).protein.amount).toBe(3.0003);
    const rev = (id: number, g: number) => ({ revision_id: id, catalog_food_id: 7, description: "Rice", brand: null, source: "fdc",
      version_label: "v", per_100g: { energy_kcal: 130 }, portions: [{ id: id * 10, description: "1 cup", gramWeight: g, isDefault: true }],
      cached_at: "2026-11-02T00:00:00.000Z" }) as unknown as CachedRevision;
    const cup: LogPick = { source: "catalog", itemId: "i", foodRefId: "ref", revision: rev(910, 100), grams: 100, qty: 1,
      unit: "portion", portionId: 9100, card: catalogCard({ revision: rev(910, 100), entryId: "e", itemId: "i", foodRefId: "ref",
        grams: 100, qty: 1, portion: rev(910, 100).portions[0], at: new Date("2026-11-02T12:00:00Z") }) };
    const h = { userId: "u" } as AccountHandle;
    const ch = await refreshCatalogPicks([cup], h, async () => rev(911, 120));
    const sm = await refreshCatalogPicks([cup], h, async () => rev(911, 100));
    if (ch.status !== "ok" || sm.status !== "ok") throw new Error("not ok");
    expect(ch.picks[0]).toMatchObject({ grams: 100, qty: 100, unit: "g", portionId: null, card: { portionLabel: "100 g", grams: 100 } });
    expect((ch.picks[0] as Extract<LogPick, { source: "catalog" }>).revision.revision_id).toBe(911);
    expect(sm.picks[0]).toMatchObject({ grams: 100, qty: 1, unit: "portion", portionId: 9110 });

    const itm = (o: Partial<LoggedItem> = {}): LoggedItem => ({ id: "i1", seq: 1, food_ref_id: "r1", grams: 100, qty: 1,
      unit: "portion", snapshot: {}, foodId: "f", name: "Pouch", portionLabel: "100 g", macros: ZERO, ...o });
    const card = (o: Partial<LoggedFood> = {}): LoggedFood => ({ id: "e1", foodId: "f", name: "Pouch", portionLabel: "100 g",
      qty: 1, grams: 100, macros: ZERO, at: "2026-11-02T12:00:00Z", items: [itm()], ...o });
    const rep = (items: Partial<LogCommitResponse["items"][number]>[]) => ({ status: "ok", entry_id: "e1", rev: 2,
      totals: { local_date: "2026-11-02", nutrients: [], micro_coverage_pct: 0 },
      items: items.map((i) => ({ id: "i1", entry_id: "e1", seq: 1, food_ref_id: "r1", qty: 2, unit: "pouch", grams: null,
        portion_id: null, food_revision_id: null, was_edited: false, confidence: null, snapshot: {}, ...i })),
    }) as unknown as LogCommitResponse;
    expect(reconcileEntry(card(), rep([{}]))).toMatchObject({ grams: 0, massUnknown: true, portionLabel: "2 pouch",
      items: [expect.objectContaining({ grams: null, portionLabel: "2 pouch" })] });
    const lost = reconcileFromEntity(card(), { rev: 2, items: [{ id: "i1", seq: 1, food_ref_id: "r1",
      qty: 2, unit: "pouch", grams: null, snapshot: {} }] });
    const back = reconcileFromEntity({ ...card(), ...lost } as LoggedFood, { rev: 3, items: [{ id: "i1", seq: 1,
      food_ref_id: "r1", qty: 1, unit: "portion", grams: 140, snapshot: {} }] });
    expect([lost, back]).toEqual([expect.objectContaining({ grams: 0, massUnknown: true, portionLabel: "2 pouch" }),
      expect.objectContaining({ grams: 140, portionLabel: "140 g" })]);
    expect("massUnknown" in back && back.massUnknown).toBeFalsy();
    const mp = reconcileFromEntity(card({ foodId: "meal", portionLabel: "2 items", grams: 140,
      items: [itm(), itm({ id: "i2", seq: 2, grams: 40, portionLabel: "40 g" })] }), { rev: 2, items: [
      { id: "i1", seq: 1, food_ref_id: "r1", qty: 2, unit: "pouch", grams: null, snapshot: {} },
      { id: "i2", seq: 2, food_ref_id: "r1", qty: 40, unit: "g", grams: 40, snapshot: {} }] });
    expect([mp, mp.portionLabel]).toEqual([expect.objectContaining({ grams: 40, massUnknown: true }), undefined]);
    const cp = reconcileEntry(card({ grams: 0, massUnknown: true, portionLabel: "1 pouch", qty: 2,
      items: [itm({ grams: null, qty: 2, unit: "pouch", portionLabel: "1 pouch" })] }), rep([{}]));
    expect([cp, "portionLabel" in cp, cp.items?.[0].portionLabel])
      .toEqual([expect.objectContaining({ grams: 0, massUnknown: true }), false, "1 pouch"]);
    const kp = reconcileEntry(card(), rep([{ grams: 100, qty: 1, unit: "portion" }]));
    expect(["grams" in kp, "massUnknown" in kp, "portionLabel" in kp]).toEqual([false, false, false]);
  });
});
