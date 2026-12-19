/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  upload: vi.fn(async () => "media/pantry-1.jpg"), draft: vi.fn(async () => ["Carrots", "Greek yogurt"]), confirm: vi.fn(),
}));
vi.mock("@/lib/shopping/pantry-photo-client", () => ({
  uploadPantryPhoto: mocked.upload, draftPantryPhoto: mocked.draft, confirmPantryPhoto: mocked.confirm,
  PantryPhotoError: class PantryPhotoError extends Error {},
}));
vi.mock("@/lib/device/account", () => ({ accountHandle: () => ({ userId: "user-1", epoch: 1 }) }));
vi.mock("@/components/PhotoCapture", () => ({
  default: ({ label, onReady }: { label: string; onReady: (photo: Blob) => void }) =>
    <button type="button" onClick={() => onReady(new Blob(["x"], { type: "image/jpeg" }))}>{label}</button>,
}));

import PantryPhotoCapture from "@/components/PantryPhotoCapture";
import { PantryPhotoError } from "@/lib/shopping/pantry-photo-client";
import { btn, fill, tap } from "@/tests/helpers/coloc/components/_helpers-a";

const open = (onConfirmed = vi.fn()) => {
  render(<PantryPhotoCapture onConfirmed={onConfirmed} />); tap("Add from a photo"); return onConfirmed;
};
async function openDraft(expected = "Carrots", count = 1) {
  const onConfirmed = open(); tap("Photograph your pantry");
  await waitFor(() => expect(screen.getAllByDisplayValue(expected)).toHaveLength(count));
  return onConfirmed;
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("PantryPhotoCapture", () => {
  it("shows privacy notice on every open, drafts without writing, edits items, and parses weights safely", async () => {
    open();
    expect(screen.getByText(/keep medicines, prescriptions and labels/i)).toBeTruthy();
    expect([Boolean(btn("Photograph your pantry")), mocked.upload.mock.calls.length]).toEqual([true, 0]);
    tap("Cancel"); tap("Add from a photo");
    expect(screen.getByText(/keep medicines, prescriptions and labels/i)).toBeTruthy();

    cleanup(); await openDraft();
    expect(mocked.upload).toHaveBeenCalledTimes(1);
    expect(mocked.draft).toHaveBeenCalledWith(expect.anything(), "media/pantry-1.jpg");
    expect(mocked.confirm).not.toHaveBeenCalled();
    fill(screen.getByDisplayValue("Carrots"), "Baby carrots");
    tap("Remove item 2, Greek yogurt"); fill(screen.getByLabelText("Add an item"), "Butter"); tap("Add");
    mocked.confirm.mockResolvedValue({ items: [], failed: [] }); tap("Confirm");
    await waitFor(() => expect(mocked.confirm).toHaveBeenCalledTimes(1));
    expect(mocked.confirm.mock.calls[0][2]).toEqual([{ name: "Baby carrots", grams: null }, { name: "Butter", grams: null }]);

    cleanup(); mocked.confirm.mockReset().mockResolvedValue({ items: [], failed: [] });
    await openDraft();
    fill(screen.getByLabelText("Item 1 weight in grams, optional"), "150");
    fill(screen.getByLabelText("Item 2 weight in grams, optional"), "abc"); tap("Confirm");
    await waitFor(() => expect(mocked.confirm).toHaveBeenCalledTimes(1));
    expect(mocked.confirm.mock.calls[0][2]).toEqual([{ name: "Carrots", grams: 150 }, { name: "Greek yogurt", grams: null }]);
  });

  it("shows blocked rule marks and failed items by name and reason", async () => {
    mocked.confirm.mockResolvedValue({
      items: [{ id: "p1", userId: "u", name: "Carrots", identity: { foodRefId: null, foodDbId: null,
        catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "carrots" },
        confirmedGrams: null, confirmedAt: "2026-10-07T00:00:00Z", revision: 1, source: "photo",
        ruleMark: { verdict: "blocked", reason: "On your Avoid list" } }],
      failed: [{ name: "Milk", status: 409, code: "pantry_identity_exists", message: "Already in your pantry." }],
    });
    const onConfirmed = await openDraft(); tap("Confirm");
    await waitFor(() => expect(screen.getAllByText("Carrots").length).toBeGreaterThan(0));
    expect([screen.getByText("On your Avoid list"), screen.getByText(/didn.t save/),
      screen.getByText("Milk: Already in your pantry.")].every(Boolean)).toBe(true);
    expect(onConfirmed).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: "p1" })]));
  });

  it.each([false, true])("request id edit=%s", async (edit) => {
    mocked.confirm.mockRejectedValueOnce(new PantryPhotoError("Try again.")).mockResolvedValueOnce({ items: [], failed: [] });
    await openDraft(); tap("Confirm");
    await waitFor(() => expect(mocked.confirm).toHaveBeenCalledTimes(1));
    if (edit) fill(screen.getByDisplayValue("Carrots"), "Baby carrots");
    tap("Confirm"); await waitFor(() => expect(mocked.confirm).toHaveBeenCalledTimes(2));
    const [, firstId] = mocked.confirm.mock.calls[0], [, secondId] = mocked.confirm.mock.calls[1];
    if (edit) expect(secondId).not.toBe(firstId); else expect(secondId).toBe(firstId);
  });

  it("keeps worst-case 40×160 escaping draft under 48 KB body limit", async () => {
    const longName = "\u0001".repeat(160);
    mocked.draft.mockResolvedValueOnce(Array.from({ length: 40 }, () => longName));
    mocked.confirm.mockResolvedValueOnce({ items: [], failed: [] });
    await openDraft(longName, 40); tap("Confirm");
    await waitFor(() => expect(mocked.confirm).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/too many items, or some names are too long/)).toBeNull();
    const [, requestId, payload] = mocked.confirm.mock.calls[0] as [unknown, string, { name: string; grams: number | null }[]];
    expect([payload.length, payload.every((i) => i.name === longName)]).toEqual([40, true]);
    const bodySize = new TextEncoder().encode(JSON.stringify({ requestId, items: payload })).length;
    expect(bodySize < 48 * 1024 && bodySize > 32 * 1024).toBe(true);
  });
});
