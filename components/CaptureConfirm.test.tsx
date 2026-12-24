// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyEdits, type DraftEdits } from "@/lib/capture-client";
import { labelItemSeq } from "@/lib/capture/label-food";
import type { ProposeResponse } from "@/lib/capture/types";
import CaptureConfirm from "./CaptureConfirm";
import CaptureDraftEditor, { type CaptureDraftEdits } from "./coach/editors/CaptureDraftEditor";
import { fill, stubVibrate, tap } from "@/tests/helpers/coloc/components/_helpers-a";

const DRAFT: ProposeResponse = {
  draftId: "3b1f0c62-3d2c-4a52-9a1e-0c2f5d8a7b10", method: "text", notes: [], spend: { usedToday: 4, softCap: 30 },
  items: [{ seq: 1, label: "Banana, raw", foodRefId: "11111111-1111-4111-8111-111111111111", catalogFoodRevisionId: 910,
    grams: 120, qty: 1, unit: "each", portionId: null, confidence: 0.9, policy: { verdict: "allowed" },
    alternatives: [], autoResolved: true }],
};
const SPEC = { defaultClock: "08:15", clockSource: "photo" as const };
let vibrate: ReturnType<typeof stubVibrate>;
const saveBtn = (re = /^Save/) => screen.getAllByRole("button").find((b) => re.test(b.textContent ?? "")) as HTMLButtonElement;
beforeEach(() => { vibrate = stubVibrate(); });
afterEach(cleanup);

it("CaptureConfirm handles kept/refused save feedback and haptic", async () => {
  const ok = vi.fn(async () => ({ ok: true as const }));
  render(<CaptureConfirm draft={DRAFT} saving={false} onSave={ok} onDismiss={() => {}} />);
  await act(async () => { fireEvent.click(saveBtn()); });
  expect([ok.mock.calls.length, vibrate.mock.calls.length, screen.queryByRole("alert")]).toEqual([1, 1, null]);

  cleanup(); vibrate.mockClear();
  const fail = vi.fn(async () => ({ ok: false as const, message: "That did not log. Try again." }));
  render(<CaptureConfirm draft={DRAFT} saving={false} onSave={fail} onDismiss={() => {}} />);
  await act(async () => { fireEvent.click(saveBtn()); });
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("That did not log. Try again.");
  expect(alert.querySelector('button[aria-label="Dismiss notification"]')).toBeTruthy();
  expect(screen.getByText(/Banana/)).toBeTruthy();
  expect(vibrate).not.toHaveBeenCalled();
});

it("CaptureConfirm hands edited meal details or null clock when untouched", async () => {
  const onSave = vi.fn(async () => ({ ok: true as const }));
  render(<CaptureConfirm draft={DRAFT} saving={false} details={SPEC} onSave={onSave} onDismiss={() => {}} />);
  expect(screen.getByText("Eaten at · From the photo")).toBeTruthy();
  const time = screen.getByLabelText("Eaten at") as HTMLInputElement;
  expect(time.value).toBe("08:15");
  fill(screen.getByLabelText("Meal name"), "Banana break"); fill(time, "09:40"); tap("Save as recipe");
  await act(async () => { fireEvent.click(saveBtn(/^Save \d/)); });
  expect(onSave).toHaveBeenLastCalledWith({}, false, undefined, { title: "Banana break", clock: "09:40", saveAsRecipe: true });
  cleanup(); onSave.mockClear();
  render(<CaptureConfirm draft={DRAFT} saving={false} details={SPEC} onSave={onSave} onDismiss={() => {}} />);
  await act(async () => { fireEvent.click(saveBtn(/^Save \d/)); });
  expect(onSave).toHaveBeenCalledWith({}, false, undefined, { title: "", clock: null, saveAsRecipe: false });
});

const LABEL: ProposeResponse = { ...DRAFT, method: "label", labelFood: { name: "Oat bar", per100g: { energy_kcal: 400 }, allergenTags: [] },
  items: [{ ...DRAFT.items[0], label: "Oat bar", foodRefId: null, catalogFoodRevisionId: null, grams: 40, unit: "whole", autoResolved: false,
    alternatives: [{ foodRefId: "22222222-2222-4222-8222-222222222222", label: "Granola bar", score: 0.7, catalogFoodRevisionId: 5, grams: 40 }] }] };
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };

it("a scanned label says whether it is saved: off while another match is picked, and one tap takes it back", async () => {
  const onSave = vi.fn(async (_edits: DraftEdits, _saveLabel: boolean) => ({ ok: true as const }));
  const saved = () => onSave.mock.calls.map(([edits, saveLabel]) => [labelItemSeq(LABEL, edits, saveLabel), applyEdits(LABEL.items, edits)[0]]);
  const toggle = () => { const b = screen.getByRole("button", { name: /as my food$/ }); return [b.textContent, b.getAttribute("aria-pressed")]; };
  render(<CaptureConfirm draft={LABEL} saving={false} onSave={onSave} onDismiss={() => {}} />);
  expect([toggle(), screen.queryByText(/No match yet/)]).toEqual([["Saving as my food", "true"], null]);
  await press("Granola bar");
  expect(toggle()).toEqual(["Save as my food", "false"]);
  await press("Save 1 item");
  await press("Save as my food");
  expect([toggle(), screen.queryByText(/No match yet/)]).toEqual([["Saving as my food", "true"], null]);
  await press("Save 1 item");
  expect(saved()).toMatchObject([[null, { label: "Granola bar", catalogFoodRevisionId: 5 }],
    [1, { label: "Oat bar", foodRefId: null, catalogFoodRevisionId: null, grams: 40, unit: "whole" }]]);
  await press("Saving as my food"); // Neither saved nor matched, so now it does need a match.
  expect([toggle(), screen.queryByText(/No match yet/) !== null]).toEqual([["Save as my food", "false"], true]);
});

it("takes the label back with its own grams, not the other food's portion, and after it was removed", async () => {
  const onCommit = vi.fn((_edits: CaptureDraftEdits) => {});
  const granola = { revision_id: 5, per_100g: {}, portions: [{ id: 8, description: "1 bar", gramWeight: 55, isDefault: true }] } as never;
  render(<CaptureDraftEditor onCommit={onCommit} onSearchManually={() => {}} onDismiss={() => {}}
    draft={{ proposal: LABEL, portions: {}, revisions: {}, alternativeRevisions: { [LABEL.items[0].alternatives[0].foodRefId]: granola } }} />);
  const committed = async () => {
    await press("Log it");
    const { items, saveLabelAsFood } = onCommit.mock.lastCall![0];
    return [labelItemSeq(LABEL, items, saveLabelAsFood), applyEdits(LABEL.items, items)[0].grams];
  };
  await press("Granola bar");
  await press("1 bar · 55 g");
  await press("Save as my food");
  expect(await committed()).toEqual([1, 40]);
  await press("Remove");
  await press("Save as my food");
  expect(await committed()).toEqual([1, 40]);
});
