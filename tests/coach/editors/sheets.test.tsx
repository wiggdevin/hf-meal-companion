// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import CaptureConfirm from "@/components/CaptureConfirm";
import CaptureDraftEditor from "@/components/coach/editors/CaptureDraftEditor";
import ScanConfirmSheet from "@/components/ScanConfirmSheet";
import type { BarcodeResponse } from "@/lib/barcode/client";
import { putRevision } from "@/lib/db/catalog-cache";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { commitLogEntry } from "@/lib/log-commit-client";
import { btn, checkHtml, click, hasText, noop, noRole, noText } from "@/tests/coach/_w4c1_b3_helpers";
import { barcodeResponse, captureProposal } from "@/tests/coach/editors/fixtures";
import { resetTestAccount } from "@/tests/helpers/account";

vi.mock("@/lib/log-commit-client", () => ({ commitLogEntry: vi.fn() }));
const proj = { consumed: { kcal: 1200, protein: 80, carbs: 130, fat: 69 },
  targets: { kcal: 2000, protein: 150, carbs: 200, fat: 70 } };
const notFound: BarcodeResponse = { status: "not_found", gtin14: "00012345678905", searchHint: { name: "Rice crackers" } };
const bananaRef = "77777777-7777-4777-8777-777777777777";
const rev = (id: number, desc: string, src: "fdc_sr_legacy" | "fdc_branded", kcal: number, p: number, c: number, f: number) => ({
  revision_id: id, catalog_food_id: 8, description: desc, brand: null, source: src, portions: [],
  version_label: src === "fdc_branded" ? "test-1" : "test",
  per_100g: { energy_kcal: kcal, protein: p, carbohydrate: c, fat_total: f }, cached_at: "2026-09-26T00:00:00.000Z",
});
const chickenRev = (id: number) => rev(id, captureProposal.items[0].label, "fdc_sr_legacy", 200, 25, 0, 10);
const bananaProp = () => ({ ...captureProposal, items: [{ ...captureProposal.items[0],
  foodRefId: null, catalogFoodRevisionId: null,
  alternatives: [{ foodRefId: bananaRef, catalogFoodRevisionId: 70, label: "Banana, raw", score: 0.8 }] }] });
const scan = (response: BarcodeResponse, extra = {}) =>
  <ScanConfirmSheet response={response} slot="meal-2" onLogged={noop} onClose={noop} {...extra} />;
const capSheet = (draft = captureProposal, extra = {}) =>
  <CaptureConfirm draft={draft} saving={false} onSave={noop} onDismiss={noop} {...extra} />;
const capEd = (draft: Parameters<typeof CaptureDraftEditor>[0]["draft"]) =>
  <CaptureDraftEditor draft={draft} projection={proj} onCommit={noop} onSearchManually={noop} onDismiss={noop} />;
const noTotals = () => {
  expect(screen.queryByLabelText("Projected day totals")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("Resolve each food and portion");
};
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("updates scan and capture projections on edits and warns when capture cannot project", () => {
  render(scan(barcodeResponse, { projection: proj })); hasText("Fat 69 → 70 / 70 g");
  for (let i = 0; i < 4; i += 1) click("Increase How many");
  hasText("Fat 69 → 71 / 70 g");
  expect(screen.getByLabelText("Fat 69 to 71 of 70 g, 1 g over").getAttribute("data-over-goal")).toBe("fat"); cleanup();
  const item = captureProposal.items[0];
  render(capEd({ proposal: captureProposal, portions: {}, revisions: { [item.seq]: chickenRev(item.catalogFoodRevisionId!) } }));
  hasText("Fat 69 → 81 / 70 g"); click("Increase Grams"); hasText("Fat 69 → 82 / 70 g");
  expect(screen.getByLabelText("Fat 69 to 82 of 70 g, 12 g over").getAttribute("data-over-goal")).toBe("fat"); cleanup();
  render(capEd({ proposal: captureProposal, portions: {} }));
  expect(screen.getByRole("status").textContent).toContain("Resolve each food and portion to preview day totals.");
  expect(screen.queryByLabelText("Projected day totals")).toBeNull();
});

it("previews a chosen Banana revision, clears on account exit, and rejects mismatched pins", async () => {
  await resetTestAccount(); await putRevision(rev(70, "Banana, raw", "fdc_branded", 89, 1.1, 22.8, 0.3));
  const typed = { ...bananaProp(), method: "text" as const,
    items: [{ ...bananaProp().items[0], label: "banana", grams: 100, qty: 100, unit: "g", portionId: null }] };
  render(capSheet(typed, { projection: proj }));
  hasText("Resolve each food and portion to preview day totals."); click("Banana, raw");
  await screen.findByText((_, n) => n?.tagName === "P" && n.textContent === "Calories 1,200 → 1,289 / 2,000 kcal");
  expect(btn("Save 1 item").disabled).toBe(false); cleanup();
  await resetTestAccount(); await putRevision(chickenRev(captureProposal.items[0].catalogFoodRevisionId!));
  render(capSheet(captureProposal, { projection: proj })); await screen.findByText("Fat 69 → 81 / 70 g");
  act(() => { unbindAccount(); }); noTotals();
  act(() => { markAccountReady(bindAccount("22222222-2222-4222-8222-222222222222")); }); noTotals(); cleanup();
  render(capEd({ proposal: bananaProp(), portions: {},
    alternativeRevisions: { [bananaRef]: rev(71, "Wrong revision", "fdc_branded", 890, 1, 0, 0) } }));
  click("Banana, raw"); noTotals();
});

it("keeps scan/capture sheet chrome and separates commit, search, close, and slot", async () => {
  checkHtml(renderToStaticMarkup(scan(barcodeResponse, { onSearch: noop })),
    ['role="dialog"', "Plain rice crackers", "Log it"], [">Slot<", "Search manually", ">Dismiss<"]);
  checkHtml(renderToStaticMarkup(scan(notFound, { onSearch: noop })),
    ["Search for it instead"], [">Slot<", ">Dismiss<"]);
  checkHtml(renderToStaticMarkup(capSheet(captureProposal, { onSearchManually: noop })),
    ['role="dialog"', "Check this", "Roast chicken", "Save 1 item",
      'class="min-w-0 shrink-0"><div class="flex flex-col gap-2 pt-1"><button'], ["Search manually", ">Dismiss<"]);
  vi.mocked(commitLogEntry).mockResolvedValue({ status: "queued" });
  const onLogged = vi.fn(); render(scan(barcodeResponse, { onLogged })); click("Log it");
  await waitFor(() => expect(commitLogEntry).toHaveBeenCalledOnce());
  expect(vi.mocked(commitLogEntry).mock.calls[0][0]).toMatchObject({ slot: "meal-2" });
  await waitFor(() => expect(onLogged).toHaveBeenCalledOnce()); cleanup();
  const onSearch = vi.fn(); const onClose = vi.fn();
  render(scan(notFound, { onClose, onSearch })); click("Search for it instead");
  expect(onSearch).toHaveBeenCalledWith("Rice crackers"); expect(onClose).not.toHaveBeenCalled(); cleanup();
  const onSave = vi.fn(); const onDismiss = vi.fn(); const onManual = vi.fn();
  render(capSheet(captureProposal, { onSave, onDismiss, onSearchManually: onManual }));
  noRole("button", "Search manually"); noRole("button", "Dismiss"); noText("Dismiss"); click("Save 1 item");
  expect([onSave.mock.calls, onDismiss.mock.calls.length, onManual.mock.calls.length]).toEqual([[[{}, false]], 0, 0]);
  fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
  expect([onDismiss.mock.calls.length, onManual.mock.calls.length]).toEqual([1, 0]); cleanup();
  const withSlot = vi.fn(); render(capSheet(captureProposal, { slot: "meal-3", onSave: withSlot }));
  click("Save 1 item"); expect(withSlot).toHaveBeenCalledWith({}, false, "meal-3");
});
