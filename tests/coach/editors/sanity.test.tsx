// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import CoachActionCard from "@/components/CoachActionCard";
import LogDraftBlock from "@/components/coach/blocks/log_draft";
import BarcodeDraftEditor from "@/components/coach/editors/BarcodeDraftEditor";
import CaptureDraftEditor from "@/components/coach/editors/CaptureDraftEditor";
import type { BarcodeResponse } from "@/lib/barcode/client";
import type { CoachAction } from "@/lib/coach/actions";
import { btn, click, draftBlock, hasText, noop, noText } from "@/tests/coach/_w4c1_b3_helpers";
import { barcodeResponse, captureProposal } from "@/tests/coach/editors/fixtures";

const UNV = "We could not verify this food for your preferences.";
const SMALL = "Looks like a small portion for one serving.";
const soy = { facet: "contains_soy", source: "jev" as const, outcome: "unknown" as const };
const base = { name: "rice", grams: 100, foodRefId: "33333333-3333-4333-8333-333333333333",
  catalogFoodRevisionId: 77, kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 };
const tinyWarn = (itemId: string) => ({ status: "warn" as const,
  warnings: [{ itemId, kind: "portion" as const, level: "tiny" as const, message: "This serving is under 2 g." }] });
const cap = (patch: Record<string, unknown>) => render(<CaptureDraftEditor
  draft={{ proposal: { ...captureProposal, items: [{ ...captureProposal.items[0], ...patch }] },
    portions: {}, slot: "meal-1" }} onCommit={noop} onSearchManually={noop} onDismiss={noop} />);
const card = (action: CoachAction) => render(<CoachActionCard
  action={action} status="pending" canUndo={false} onRetry={noop} onUndo={noop} />);
const bar = (patch: Record<string, unknown>, onCommit = vi.fn()) => {
  const response = { ...barcodeResponse, match: { ...barcodeResponse.match, ...patch } } as BarcodeResponse;
  render(<BarcodeDraftEditor draft={{ response, slot: "meal-1" }} onCommit={onCommit} onSearchManually={noop} onDismiss={noop} />);
  return onCommit;
};
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("applies typical grams through log_draft and handles preference-unknown sanity", async () => {
  const commitCapture = vi.fn().mockResolvedValue({ entryIds: ["entry-1"], summary: "Roast chicken" });
  const draft = { ...captureProposal, items: [{ ...captureProposal.items[0], grams: 1, qty: 1,
    sanity: tinyWarn("1"), typicalServing: { grams: 100, label: "one palm" } }] };
  render(<LogDraftBlock block={draftBlock("block-1", draft, { localDate: "2026-09-20", slot: "meal-1" })}
    ctx={{ tz: "America/Denver", onBlockStatus: vi.fn(), onSearchManually: noop, rerunAsLabel: noop, commitCapture }} />);
  hasText(SMALL);
  expect(Number.parseFloat(getComputedStyle(btn("Use typical serving")).minHeight)).toBeGreaterThanOrEqual(44);
  expect(btn("Log it").disabled).toBe(false);
  click("Use typical serving"); click("Log it");
  await waitFor(() => expect(commitCapture).toHaveBeenCalledOnce());
  expect(commitCapture.mock.calls[0][1].items).toMatchObject({ 1: { grams: 100, qty: 100, unit: "g", portionId: null } });
  cleanup();
  cap({ policy: { verdict: "unverified", marks: [soy] }, sanity: { status: "unknown", warnings: [] } });
  hasText(UNV); expect(btn("Log it").disabled).toBe(false); cleanup();
  cap({ policy: { verdict: "unverified" }, sanity: { status: "unknown", warnings: [] } }); noText(UNV);
});

it("commits barcode typical/100g fallback and scopes sanity/verification to grounded log_meal cards", () => {
  const onTypical = bar({ portions: [{ id: 12, description: "6 crackers", gramWeight: 30, isDefault: false }],
    sanity: { status: "warn", warnings: [{ itemId: barcodeResponse.match.foodRefId,
      kind: "portion", level: "small", message: "Small serving." }] },
    typicalServing: { grams: 37.4, label: "one packet" } });
  click("Use typical serving"); click("Log it");
  expect(onTypical).toHaveBeenCalledWith(expect.objectContaining({ portionId: null, qty: 1, grams: 37.4 })); cleanup();
  const onFallback = bar({ portions: [] }); btn("100 g"); click("Log it");
  expect(onFallback).toHaveBeenCalledWith(expect.objectContaining({ portionId: null, qty: 1, grams: 100 })); cleanup();
  const unv = { ...base, verdict: "unverified" as const, sanity: { status: "unknown" as const, warnings: [] } };
  const marked: CoachAction = { actionId: "marked", kind: "log_meal", date: "2026-09-20", slot: "meal-1",
    items: [{ ...unv, marks: [soy] }], flagged: [] };
  card(marked); hasText(UNV); cleanup();
  card({ ...marked, actionId: "ungrounded", items: [unv] }); noText(UNV); cleanup();
  const tiny = { ...base, grams: 1, verdict: "allowed" as const, sanity: tinyWarn("a:0") };
  card({ actionId: "a", kind: "log_meal", date: "2026-09-20", slot: "meal-1", items: [tiny], flagged: [] });
  hasText(SMALL); cleanup();
  card({ actionId: "b", kind: "add_slot_item", date: "2026-09-20", slot: "meal-1", item: tiny, flagged: [] });
  noText(SMALL);
});
