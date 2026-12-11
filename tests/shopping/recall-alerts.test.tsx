// @vitest-environment jsdom
/**
 * Phase 20 2a, S9 recall reports on list lines and pantry rows (spec D8, D9). Every negative comes
 * before the positive: a false "this is recalled" is the failure to avoid, so when unsure nothing
 * shows. Fixtures only, no network.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import ShoppingRow from "@/components/ShoppingRow";
import PantryPanel from "@/components/shopping/PantryPanel";
import { RECALL_INTRO, RECALL_TAG } from "@/components/shopping/RecallReport";
import { indexRecall, matchRecalls, type RecallRecord } from "@/lib/shopping/recall-match";
import { buildAlerts, catalogFoodOf, fdaRecordLink, identityKey, singleGtinFoods, type CatalogLookup,
  type RecallRowInput, type StoredRecall } from "@/lib/shopping/recall-alerts";
import { asRecallAlert, groupAlerts } from "@/lib/shopping/recall-client";
import { toRow } from "@/lib/server/food-recalls";
import type { IngredientIdentity, PantryItem, ShoppingLine } from "@/lib/shopping/types";
import sample from "../fixtures/recalls/synthetic-sample.json";

const NOW = new Date("2026-10-10T12:00:00Z");
const COPY = /\bRecalled\b|no recalls|recall-free/i;
const REF = "11111111-1111-4111-8111-111111111111";
const REF2 = "22222222-2222-4222-8222-222222222222";
const USER_REF = "33333333-3333-4333-8333-333333333333";
const YOGURT = "00036000291452"; // F-0002's code in the fixture
const FOOD = 7;

/** The fixture as the table stores it (the same parser the cron job runs). */
const stored = (sample.results as unknown[]).map((r) => {
  const row = toRow(r, NOW.toISOString())!;
  return { recall_number: row.recall_number, gtin14: row.gtin14, reason: row.reason,
    classification: row.classification, status: row.status, code_info: row.code_info,
    report_date: row.report_date } satisfies StoredRecall;
});
const lookup: CatalogLookup = {
  refs: new Map([[REF, { kind: "catalog", catalogFoodId: FOOD }], [REF2, { kind: "catalog", catalogFoodId: 8 }],
    [USER_REF, { kind: "user", catalogFoodId: null }]]),
  revisions: new Map([[100, FOOD], [200, 8]]),
};
const identity = (over: Partial<IngredientIdentity> = {}): IngredientIdentity => ({
  foodRefId: REF, foodDbId: null, catalogFoodRevisionId: 100, purchaseState: "raw", variantKey: "plain", ...over });
const rowOf = (over: Partial<IngredientIdentity> | null, id = "l1", kind: "line" | "pantry" = "line"): RecallRowInput =>
  ({ kind, id, identity: over === null ? null : identity(over) });
const oneGtin = new Map([[FOOD, YOGURT]]);
const run = (rows: RecallRowInput[], gtins = oneGtin, recalls = stored) => buildAlerts(rows, lookup, gtins, recalls, NOW);

describe("S9 negatives: nothing shows when unsure", () => {
  it("never alerts on a brand and name match alone", () => {
    const recalls = (sample.results as RecallRecord[]).map(indexRecall);
    const result = matchRecalls([{ id: "i1", brand: "Kindred", name: "Whole Milk Yogurt" }], recalls);
    expect(result.alerts).toEqual([]);
    expect(result.notes.length).toBeGreaterThan(0);
    // A catalog food with no barcode at all has no code to match.
    expect(run([rowOf({})], new Map())).toEqual([]);
  });
  it("shows nothing for a food with two GTINs, whichever one is in the report", () => {
    const two = singleGtinFoods([{ gtin14: YOGURT, catalog_food_id: FOOD }, { gtin14: "00012345678905", catalog_food_id: FOOD }]);
    expect(two.size).toBe(0);
    expect(run([rowOf({})], two)).toEqual([]);
    // The same code from two sources is still one product.
    expect(singleGtinFoods([{ gtin14: YOGURT, catalog_food_id: FOOD }, { gtin14: YOGURT, catalog_food_id: FOOD }]).get(FOOD)).toBe(YOGURT);
  });
  it("shows nothing for a bundled food, alone or beside a ref", () => {
    expect(run([rowOf({ foodRefId: null, catalogFoodRevisionId: null, foodDbId: "oats" })])).toEqual([]);
    expect(run([rowOf({ foodDbId: "oats" })])).toEqual([]);
  });
  it("shows nothing for a user food", () => {
    expect(run([rowOf({ foodRefId: USER_REF, catalogFoodRevisionId: null })])).toEqual([]);
    expect(run([rowOf({ foodRefId: USER_REF })])).toEqual([]);
  });
  it("shows nothing when the ref and the revision name different catalog foods", () => {
    expect(catalogFoodOf(identity({ foodRefId: REF, catalogFoodRevisionId: 200 }), lookup)).toBeNull();
    expect(run([rowOf({ foodRefId: REF2, catalogFoodRevisionId: 100 })])).toEqual([]);
    // One side the read did not find is also unsure.
    expect(run([rowOf({ foodRefId: "44444444-4444-4444-8444-444444444444" })])).toEqual([]);
    expect(run([rowOf({ catalogFoodRevisionId: 999 })])).toEqual([]);
    expect(run([rowOf(null)])).toEqual([]);
  });
  it("reads no GTIN from an unlabelled digit run", () => {
    const bare = indexRecall({ recall_number: "B-1", product_description: "Yogurt tub 036000291452 and 1103", code_info: "036000291452" });
    expect(bare.gtin14).toEqual([]);
    expect(run([rowOf({})], oneGtin, [{ ...stored[1], gtin14: bare.gtin14 }])).toEqual([]);
  });
  it("reads no code from 'UPC 036000291452 2701' (a joined run, never cut to a prefix)", () => {
    const joined = stored.find((r) => r.recall_number === "F-0004-2026")!;
    expect(joined.gtin14).toEqual([]);
    expect(run([rowOf({})], oneGtin, [joined])).toEqual([]);
  });
  it("shows nothing for a report older than 365 days", () => {
    const old = { ...stored[1], report_date: "2025-10-09" };
    expect(run([rowOf({})], oneGtin, [old])).toEqual([]);
    expect(run([rowOf({})], oneGtin, [{ ...stored[1], report_date: null }])).toEqual([]);
    expect(run([rowOf({})], oneGtin, [{ ...stored[1], report_date: "2025-10-10" }])).toHaveLength(1);
  });
});

describe("S9 positive: one exact match", () => {
  it("raises one alert with the reason, class, scope text and FDA link, for a line and a pantry row", () => {
    const alerts = run([rowOf({}, "l1"), rowOf({ catalogFoodRevisionId: null }, "p1", "pantry")]);
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toEqual({ kind: "line", id: "l1", identityKey: `${REF}|100|`, recallNumber: "F-0002-2026",
      reason: "Packaging seal may be incomplete", classification: "Class II", status: "Ongoing",
      codeInfo: "UPC 036000291452; lots 1103 through 1110", reportDate: "2026-10-02",
      link: "https://api.fda.gov/food/enforcement.json?search=recall_number:%22F-0002-2026%22" });
    expect(alerts[1]).toMatchObject({ kind: "pantry", id: "p1", recallNumber: "F-0002-2026" });
    expect(fdaRecordLink('A"B')).toContain("%22A%22B%22");
  });
  it("matches an uppercase ref as the same food and keys it in lowercase", () => {
    const alerts = run([rowOf({ foodRefId: REF.toUpperCase() })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].identityKey).toBe(`${REF}|100|`);
    expect(identityKey(identity({ foodRefId: REF.toUpperCase() }))).toBe(identityKey(identity()));
  });
  it("shows nothing for a report dated after today (UTC)", () => {
    expect(run([rowOf({})], oneGtin, [{ ...stored[1], report_date: "2026-10-11" }])).toEqual([]);
    expect(run([rowOf({})], oneGtin, [{ ...stored[1], report_date: "2026-10-10" }])).toHaveLength(1);
  });
  it("treats a malformed or empty ref as a conflict, not as an absent ref", () => {
    expect(catalogFoodOf(identity({ foodRefId: "" }), lookup)).toBeNull();
    expect(catalogFoodOf(identity({ foodRefId: "nope" }), lookup)).toBeNull();
    expect(run([rowOf({ foodRefId: "" })])).toEqual([]);
    expect(run([rowOf({ foodRefId: null })])).toHaveLength(1);
  });
  it("drops an alert whose link is not an FDA link, or whose fields are malformed", () => {
    const ok = run([rowOf({})])[0];
    expect(asRecallAlert(ok)).toEqual(ok);
    expect(asRecallAlert({ ...ok, link: "https://evil.test/x" })).toBeNull();
    expect(asRecallAlert({ ...ok, reason: 4 })).toBeNull();
    expect(asRecallAlert({ ...ok, kind: "other" })).toBeNull();
    expect(asRecallAlert({ ...ok, identityKey: undefined })).toBeNull();
  });
});

const alertFor = (id: string, kind: "line" | "pantry") => ({ ...run([rowOf({}, id, kind)])[0] });
const baseLine = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({ id: "l1", periodId: "p1", origin: "manual",
  name: "Yogurt", identity: null, category: "core", needGrams: null, confirmedStockGrams: null, buyGrams: null,
  packageGrams: null, purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null,
  revision: 1, ...over });
const pantryItem: PantryItem = { id: "p1", userId: "u1", name: "Yogurt", identity: identity(), confirmedGrams: 500,
  confirmedAt: "2026-10-01T00:00:00Z", revision: 1, source: "manual" };
const text = (root: HTMLElement) => [root.textContent ?? "", ...[...root.querySelectorAll("[aria-label],[title]")]
  .flatMap((el) => [el.getAttribute("aria-label") ?? "", el.getAttribute("title") ?? ""])].join("\n");

afterEach(() => { cleanup(); unbindAccount(); vi.restoreAllMocks(); });

describe("S9 on a list line", () => {
  it("shows no tag for a line with no report", () => {
    const { container } = render(<ul><ShoppingRow line={baseLine()} checked={false} onToggle={() => undefined} /></ul>);
    expect(container.textContent).not.toContain(RECALL_TAG);
    expect(text(container)).not.toMatch(COPY);
  });
  it("shows a 'Recall report' tag and, in the details, FDA's scope, reason, class, date and link", () => {
    const { container } = render(<ul><ShoppingRow line={baseLine()} checked={false} onToggle={() => undefined}
      recalls={[alertFor("l1", "line")]} /></ul>);
    expect(screen.getByText(RECALL_TAG)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Details for Yogurt" }));
    expect(screen.getByText(RECALL_INTRO)).toBeTruthy();
    expect(screen.getByText(/UPC 036000291452; lots 1103 through 1110/)).toBeTruthy();
    expect(screen.getByText(/Packaging seal may be incomplete/)).toBeTruthy();
    expect(screen.getByText(/Class II · Ongoing · 2026-10-02/)).toBeTruthy();
    const link = screen.getByRole("link", { name: /FDA record F-0002-2026/ }) as HTMLAnchorElement;
    expect(link.href).toContain("https://api.fda.gov/food/enforcement.json");
    expect(link.rel).toContain("noreferrer");
    expect(text(container)).toContain("Recall report");
    expect(text(container)).not.toMatch(COPY);
  });
});

describe("S9 on a pantry row", () => {
  const panel = (recalls?: Map<string, readonly ReturnType<typeof alertFor>[]>) => render(<PantryPanel pantry={[pantryItem]}
    removing={new Set()} error={null} recalls={recalls} />);
  it("shows no tag without a report", () => {
    const { container } = panel();
    expect(container.textContent).not.toContain(RECALL_TAG);
    expect(text(container)).not.toMatch(COPY);
  });
  it("shows the tag, opens the details, and says nothing absolute", () => {
    const { container } = panel(new Map([["p1", [alertFor("p1", "pantry")]]]));
    fireEvent.click(screen.getByRole("button", { name: `${RECALL_TAG} for Yogurt` }));
    expect(screen.getByText(RECALL_INTRO)).toBeTruthy();
    expect(screen.getByRole("link", { name: /FDA record/ })).toBeTruthy();
    expect(text(container)).toContain("Recall report");
    expect(text(container)).not.toMatch(COPY);
  });
});

describe("the recall words", () => {
  it("never say 'Recalled', 'no recalls' or 'recall-free' in any rendered text, label or title", () => {
    const { container } = render(<><ul><ShoppingRow line={baseLine()} checked={false} onToggle={() => undefined}
      recalls={[alertFor("l1", "line")]} /></ul>
      <PantryPanel pantry={[pantryItem]} removing={new Set()} error={null}
        recalls={new Map([["p1", [alertFor("p1", "pantry")]]])} /></>);
    fireEvent.click(screen.getByRole("button", { name: "Details for Yogurt" }));
    fireEvent.click(screen.getByRole("button", { name: `${RECALL_TAG} for Yogurt` }));
    expect(text(container)).not.toMatch(COPY);
    expect(RECALL_TAG + RECALL_INTRO).not.toMatch(COPY);
  });
});

describe("an alert shows only on a row with the identity it was matched for", () => {
  it("drops an alert when the rendered row's identity changed or the row is gone", () => {
    const alert = alertFor("l1", "line");
    const same = [{ id: "l1", identity: identity() }];
    expect(groupAlerts([alert], "line", same).get("l1")).toHaveLength(1);
    expect(groupAlerts([alert], "line", [{ id: "l1", identity: identity({ foodRefId: REF2 }) }]).size).toBe(0);
    expect(groupAlerts([alert], "line", [{ id: "l1", identity: null }]).size).toBe(0);
    expect(groupAlerts([alert], "line", [{ id: "other", identity: identity() }]).size).toBe(0);
    expect(groupAlerts([alert], "pantry", same).size).toBe(0);
  });
});

describe("useRecallAlerts", () => {
  const loadRecallAlerts = vi.fn();
  vi.doMock("@/lib/shopping/recall-client", async (original) => ({ ...(await original() as object), loadRecallAlerts }));

  async function hook(periodId: string | null, lines: { id: string; identity: IngredientIdentity | null }[], rebuild = "1") {
    const { useRecallAlerts } = await import("@/components/shopping/useRecallAlerts");
    return renderHook((props: { periodId: string | null; lines: typeof lines; rebuild: string }) =>
      useRecallAlerts(props.periodId, props.lines, [], props.rebuild), { initialProps: { periodId, lines, rebuild } });
  }

  it("reads once for the rows, shows the answer, and reads again when an identity changes", async () => {
    bindAccount("u1");
    loadRecallAlerts.mockReset().mockResolvedValue([alertFor("l1", "line")]);
    const view = await hook("p1", [{ id: "l1", identity: identity() }]);
    await waitFor(() => expect(view.result.current.lines.get("l1")).toHaveLength(1));
    expect(loadRecallAlerts).toHaveBeenCalledTimes(1);
    loadRecallAlerts.mockResolvedValue([]);
    view.rerender({ rebuild: "1", periodId: "p1", lines: [{ id: "l1", identity: identity({ foodRefId: REF2 }) }] });
    // The old answer is hidden at once: it belonged to the old identity.
    expect(view.result.current.lines.get("l1")).toBeUndefined();
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledTimes(2));
  });
  it("drops an answer that arrives after the list changed, and shows nothing for a failed read", async () => {
    bindAccount("u1");
    let release: (value: unknown) => void = () => undefined;
    loadRecallAlerts.mockReset().mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const view = await hook("p1", [{ id: "l1", identity: identity() }]);
    loadRecallAlerts.mockResolvedValueOnce(null);
    view.rerender({ rebuild: "1", periodId: "p2", lines: [{ id: "l1", identity: identity() }] });
    await act(async () => { release([alertFor("l1", "line")]); });
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledTimes(2));
    expect(view.result.current.lines.size).toBe(0);
  });
  it("reads nothing without an account or any row", async () => {
    loadRecallAlerts.mockReset();
    await hook("p1", [{ id: "l1", identity: identity() }]);
    bindAccount("u1");
    await hook("p1", []);
    expect(loadRecallAlerts).not.toHaveBeenCalled();
  });
  it("reads the pantry alone when no list is open", async () => {
    bindAccount("u1");
    loadRecallAlerts.mockReset().mockResolvedValue([]);
    await hook(null, [{ id: "l1", identity: identity() }]);
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledWith(expect.anything(), null));
  });
  it("reads again, and hides the old answer, when the plan revision changes under the same rows", async () => {
    bindAccount("u1");
    loadRecallAlerts.mockReset().mockResolvedValue([alertFor("l1", "line")]);
    const view = await hook("p1", [{ id: "l1", identity: identity() }], "1");
    await waitFor(() => expect(view.result.current.lines.get("l1")).toHaveLength(1));
    const rows = [{ id: "l1", identity: identity() }];
    loadRecallAlerts.mockResolvedValue([]);
    view.rerender({ periodId: "p1", lines: rows, rebuild: "2" });
    expect(view.result.current.lines.get("l1")).toBeUndefined();
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledTimes(2));
  });
  it("never shows an answer on a row whose identity differs from the one matched", async () => {
    bindAccount("u1");
    loadRecallAlerts.mockReset().mockResolvedValue([alertFor("l1", "line")]);
    const view = await hook("p1", [{ id: "l1", identity: identity({ foodRefId: REF2, catalogFoodRevisionId: 200 }) }]);
    await waitFor(() => expect(loadRecallAlerts).toHaveBeenCalledTimes(1));
    expect(view.result.current.lines.size).toBe(0);
  });
});
