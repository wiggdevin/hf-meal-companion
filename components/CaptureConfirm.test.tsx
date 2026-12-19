// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProposeResponse } from "@/lib/capture/types";
import CaptureConfirm from "./CaptureConfirm";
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
