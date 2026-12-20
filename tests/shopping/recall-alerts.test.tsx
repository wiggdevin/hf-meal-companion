// @vitest-environment jsdom
/** Recall reports on list lines and pantry rows; negatives first (Phase 20 2a, S9, D8/D9). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import ShoppingRow from "@/components/ShoppingRow";
import PantryPanel from "@/components/shopping/PantryPanel";
import { RECALL_INTRO, RECALL_TAG } from "@/components/shopping/RecallReport";
import { indexRecall, matchRecalls, type RecallRecord } from "@/lib/shopping/recall-match";
import {
  buildAlerts, catalogFoodOf, fdaRecordLink, identityKey, singleGtinFoods,
  type CatalogLookup, type RecallRowInput, type StoredRecall,
} from "@/lib/shopping/recall-alerts";
import { asRecallAlert, groupAlerts } from "@/lib/shopping/recall-client";
import { toRow } from "@/lib/server/food-recalls";
import type { IngredientIdentity } from "@/lib/shopping/types";
import sample from "../fixtures/recalls/synthetic-sample.json";
import { clickBtn, held, mkLine, mkPantry } from "./_s3_ui";

const NOW = new Date("2026-10-10T12:00:00Z");
const COPY = /\bRecalled\b|no recalls|recall-free/i;
const [REF, REF2, USER_REF] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333"];
const [YOGURT, FOOD] = ["00036000291452", 7] as const;
const stored: StoredRecall[] = (sample.results as unknown[]).map((r) => {
  const row = toRow(r, NOW.toISOString())!;
  return { recall_number: row.recall_number, gtin14: row.gtin14, reason: row.reason, classification: row.classification,
    status: row.status, code_info: row.code_info, report_date: row.report_date };
});
const lookup: CatalogLookup = {
  refs: new Map([[REF, { kind: "catalog", catalogFoodId: FOOD }],
    [REF2, { kind: "catalog", catalogFoodId: 8 }], [USER_REF, { kind: "user", catalogFoodId: null }]]),
  revisions: new Map([[100, FOOD], [200, 8]]),
};
const id = (over: Partial<IngredientIdentity> = {}): IngredientIdentity =>
  ({ foodRefId: REF, foodDbId: null, catalogFoodRevisionId: 100, purchaseState: "raw", variantKey: "plain", ...over });
const rowOf = (over: Partial<IngredientIdentity> | null, rowId = "l1", kind: "line" | "pantry" = "line"): RecallRowInput =>
  ({ kind, id: rowId, identity: over === null ? null : id(over) });
const oneGtin = new Map<number, string>([[FOOD, YOGURT]]);
const run = (rows: RecallRowInput[], gtins = oneGtin, recalls = stored) => buildAlerts(rows, lookup, gtins, recalls, NOW);
const alertFor = (rowId: string, kind: "line" | "pantry") => ({ ...run([rowOf({}, rowId, kind)])[0] });
const fullText = (root: HTMLElement) => [root.textContent ?? "", ...[...root.querySelectorAll("[aria-label],[title]")]
  .flatMap((el) => [el.getAttribute("aria-label") ?? "", el.getAttribute("title") ?? ""])].join("\n");
afterEach(() => { cleanup(); unbindAccount(); vi.restoreAllMocks(); });

describe("S9 recall alerts", () => {
  it("shows nothing when unsure, raises one exact alert on a clean match, renders safely, and checks identity", () => {
    const brand = matchRecalls([{ id: "i1", brand: "Kindred", name: "Whole Milk Yogurt" }],
      (sample.results as RecallRecord[]).map(indexRecall));
    const two = singleGtinFoods([{ gtin14: YOGURT, catalog_food_id: FOOD }, { gtin14: "00012345678905", catalog_food_id: FOOD }]);
    expect([brand.alerts, brand.notes.length > 0, run([rowOf({})], new Map<number, string>()), two.size, run([rowOf({})], two),
      singleGtinFoods([{ gtin14: YOGURT, catalog_food_id: FOOD }, { gtin14: YOGURT, catalog_food_id: FOOD }]).get(FOOD)])
      .toEqual([[], true, [], 0, [], YOGURT]);
    for (const bad of [{ foodRefId: null, catalogFoodRevisionId: null, foodDbId: "oats" }, { foodDbId: "oats" },
      { foodRefId: USER_REF, catalogFoodRevisionId: null }, { foodRefId: USER_REF },
      { foodRefId: REF2, catalogFoodRevisionId: 100 }, { foodRefId: "44444444-4444-4444-8444-444444444444" },
      { catalogFoodRevisionId: 999 }, null, { foodRefId: "" }, { foodRefId: "nope" }]) expect(run([rowOf(bad)])).toEqual([]);
    const bare = indexRecall({ recall_number: "B-1", product_description: "Yogurt tub 036000291452 and 1103", code_info: "036000291452" });
    const joined = stored.find((r) => r.recall_number === "F-0004-2026")!;
    expect([{ catalogFoodRevisionId: 200 }, { foodRefId: "" }, { foodRefId: "nope" }].map((o) => catalogFoodOf(id(o), lookup)))
      .toEqual([null, null, null]);
    expect([run([rowOf({ foodRefId: null })]).length, bare.gtin14,
      run([rowOf({})], oneGtin, [{ ...stored[1], gtin14: bare.gtin14 }]), joined.gtin14, run([rowOf({})], oneGtin, [joined])])
      .toEqual([1, [], [], [], []]);
    for (const d of ["2025-10-09", null, "2026-10-11"]) expect(run([rowOf({})], oneGtin, [{ ...stored[1], report_date: d }])).toEqual([]);
    for (const d of ["2025-10-10", "2026-10-10"]) expect(run([rowOf({})], oneGtin, [{ ...stored[1], report_date: d }])).toHaveLength(1);
    const alerts = run([rowOf({}, "l1"), rowOf({ catalogFoodRevisionId: null }, "p1", "pantry")]);
    expect(alerts).toEqual([
      { kind: "line", id: "l1", identityKey: `${REF}|100|`, recallNumber: "F-0002-2026",
        reason: "Packaging seal may be incomplete", classification: "Class II", status: "Ongoing",
        codeInfo: "UPC 036000291452; lots 1103 through 1110", reportDate: "2026-10-02",
        link: "https://api.fda.gov/food/enforcement.json?search=recall_number:%22F-0002-2026%22" },
      expect.objectContaining({ kind: "pantry", id: "p1", recallNumber: "F-0002-2026" }),
    ]);
    const ok = alerts[0];
    expect([fdaRecordLink('A"B'), run([rowOf({ foodRefId: REF.toUpperCase() })])[0].identityKey,
      identityKey(id({ foodRefId: REF.toUpperCase() })), asRecallAlert(ok)])
      .toEqual([expect.stringContaining("%22A%22B%22"), `${REF}|100|`, identityKey(id()), ok]);
    for (const bad of [{ ...ok, link: "https://evil.test/x" }, { ...ok, reason: 4 },
      { ...ok, kind: "other" }, { ...ok, identityKey: undefined }]) expect(asRecallAlert(bad)).toBeNull();
    const yl = mkLine({ name: "Yogurt", category: "core" });
    const yp = mkPantry({ id: "p1", name: "Yogurt", identity: id(), confirmedGrams: 500, source: "manual" });
    const plain = render(<><ul><ShoppingRow line={yl} checked={false} onToggle={() => undefined} /></ul>
      <PantryPanel pantry={[yp]} removing={new Set()} error={null} /></>);
    expect([plain.container.textContent?.includes(RECALL_TAG), COPY.test(fullText(plain.container))]).toEqual([false, false]); cleanup();
    const { container } = render(<><ul><ShoppingRow line={yl} checked={false} onToggle={() => undefined}
      recalls={[alertFor("l1", "line")]} /></ul><PantryPanel pantry={[yp]} removing={new Set()} error={null}
      recalls={new Map([["p1", [alertFor("p1", "pantry")]]])} /></>);
    clickBtn("Details for Yogurt"); clickBtn(`${RECALL_TAG} for Yogurt`);
    expect([screen.getAllByText(RECALL_INTRO).length, screen.getAllByText(/UPC 036000291452; lots 1103 through 1110/).length,
      screen.getAllByText(/Packaging seal may be incomplete/).length,
      screen.getAllByText(/Class II · Ongoing · 2026-10-02/).length]).toEqual([2, 2, 2, 2]);
    const link = screen.getAllByRole("link", { name: /FDA record F-0002-2026/ })[0] as HTMLAnchorElement;
    expect([link.href, link.rel]).toEqual([expect.stringContaining("https://api.fda.gov/food/enforcement.json"),
      expect.stringContaining("noreferrer")]);
    expect([fullText(container).includes("Recall report"), COPY.test(fullText(container)),
      COPY.test(RECALL_TAG + RECALL_INTRO)]).toEqual([true, false, false]);
    const a = alertFor("l1", "line"); const same = [{ id: "l1", identity: id() }];
    expect([groupAlerts([a], "line", same).get("l1")?.length,
      groupAlerts([a], "line", [{ id: "l1", identity: id({ foodRefId: REF2 }) }]).size,
      groupAlerts([a], "line", [{ id: "l1", identity: null }]).size,
      groupAlerts([a], "line", [{ id: "other", identity: id() }]).size,
      groupAlerts([a], "pantry", same).size]).toEqual([1, 0, 0, 0, 0]);
  });
});

describe("useRecallAlerts", () => {
  const loadRecallAlerts = vi.fn();
  vi.doMock("@/lib/shopping/recall-client", async (orig) => ({ ...(await orig() as object), loadRecallAlerts }));
  const hook = async (periodId: string | null, lines: { id: string; identity: IngredientIdentity | null }[], rebuild = "1") => {
    const { useRecallAlerts } = await import("@/components/shopping/useRecallAlerts");
    return renderHook((p: { periodId: string | null; lines: typeof lines; rebuild: string }) =>
      useRecallAlerts(p.periodId, p.lines, [], p.rebuild), { initialProps: { periodId, lines, rebuild } });
  };
  it("handles auth/empty skips, identity/rebuild refetches, pantry-only read, stale/failed drops, and mismatch guard", async () => {
    loadRecallAlerts.mockReset(); await hook("p1", [{ id: "l1", identity: id() }]); bindAccount("u1"); await hook("p1", []);
    expect(loadRecallAlerts).not.toHaveBeenCalled();
    loadRecallAlerts.mockResolvedValue([alertFor("l1", "line")]);
    const v1 = await hook("p1", [{ id: "l1", identity: id() }]);
    await waitFor(() => expect(v1.result.current.lines.get("l1")).toHaveLength(1));
    loadRecallAlerts.mockResolvedValue([]);
    v1.rerender({ periodId: "p1", lines: [{ id: "l1", identity: id({ foodRefId: REF2 }) }], rebuild: "1" });
    expect(v1.result.current.lines.get("l1")).toBeUndefined();
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledTimes(2));
    loadRecallAlerts.mockReset().mockResolvedValue([alertFor("l1", "line")]);
    const v2 = await hook("p1", [{ id: "l1", identity: id() }], "1");
    await waitFor(() => expect(v2.result.current.lines.get("l1")).toHaveLength(1));
    loadRecallAlerts.mockResolvedValue([]); v2.rerender({ periodId: "p1", lines: [{ id: "l1", identity: id() }], rebuild: "2" });
    expect(v2.result.current.lines.get("l1")).toBeUndefined();
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledTimes(2));
    loadRecallAlerts.mockReset().mockResolvedValue([]); await hook(null, [{ id: "l1", identity: id() }]);
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledWith(expect.anything(), null));
    const stale = held<unknown>(); loadRecallAlerts.mockReset().mockReturnValueOnce(stale.promise).mockResolvedValueOnce(null);
    const v3 = await hook("p1", [{ id: "l1", identity: id() }]);
    v3.rerender({ rebuild: "1", periodId: "p2", lines: [{ id: "l1", identity: id() }] });
    await act(async () => { stale.resolve([alertFor("l1", "line")]); });
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledTimes(2));
    expect(v3.result.current.lines.size).toBe(0);
    loadRecallAlerts.mockReset().mockResolvedValue([alertFor("l1", "line")]);
    const v4 = await hook("p1", [{ id: "l1", identity: id({ foodRefId: REF2, catalogFoodRevisionId: 200 }) }]);
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledTimes(1));
    expect(v4.result.current.lines.size).toBe(0);
  });
});
