// @vitest-environment jsdom
/**
 * Track 2 Pantry level chips & partial remaining amounts (Blueprint §3.4, §8):
 * - Pure arithmetic & account-scoped `pantry-full-grams` storage isolation.
 * - Photo draft row with "Half" + pack 400 g confirms 200 g and stores baseline 400 g.
 * - Inline "¼" tap on a saved PantryPanel row PUTs 100 g with expectedRevision & handles 409.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import {
  formatLevelSummary, getFullGrams, gramsForLevel, nearestLevel, setFullGrams,
} from "@/lib/shopping/pantry-levels";
import PantryLevelChips from "@/components/shopping/PantryLevelChips";
import PantryPanel from "@/components/shopping/PantryPanel";
import PantryPhotoCapture from "@/components/PantryPhotoCapture";
import { ShoppingStaleRevision } from "@/lib/shopping-client";
import type { PantryItem } from "@/lib/shopping/types";
import { identity } from "./fixture";

const mocked = vi.hoisted(() => ({
  upload: vi.fn(async () => "media/pantry-levels.jpg"),
  draft: vi.fn(async () => ["Greek yogurt"]),
  confirm: vi.fn(),
}));
vi.mock("@/lib/shopping/pantry-photo-client", () => ({
  uploadPantryPhoto: mocked.upload,
  draftPantryPhoto: mocked.draft,
  confirmPantryPhoto: mocked.confirm,
  PantryPhotoError: class PantryPhotoError extends Error {},
}));
vi.mock("@/components/PhotoCapture", () => ({
  default: ({ label, onReady }: { label: string; onReady: (photo: Blob) => void }) => (
    <button type="button" onClick={() => onReady(new Blob(["x"], { type: "image/jpeg" }))}>{label}</button>
  ),
}));

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  window.localStorage.clear();
  unbindAccount();
  markAccountReady(bindAccount(USER_A));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  unbindAccount();
});

describe("pantry-levels math and account-scoped storage", () => {
  it("computes rounded grams per level chip and snaps back idempotently", () => {
    expect(gramsForLevel(400, "full")).toBe(400);
    expect(gramsForLevel(400, "three_quarters")).toBe(300);
    expect(gramsForLevel(400, "half")).toBe(200);
    expect(gramsForLevel(400, "quarter")).toBe(100);
    expect(gramsForLevel(400, "almost_out")).toBe(32);

    expect(nearestLevel(200, 400)).toBe("half");
    // Tapping Half twice produces the same grams and level (idempotent).
    const first = gramsForLevel(400, "half");
    const second = gramsForLevel(400, nearestLevel(first, 400)!);
    expect(second).toBe(200);

    expect(formatLevelSummary(200, 400)).toBe("Half · 200 g");
    expect(formatLevelSummary(500, null)).toBe("500 g");
    expect(formatLevelSummary(null, null)).toBe("quantity not confirmed");
  });

  it("isolates pantry-full-grams by account handle", () => {
    const hA = bindAccount(USER_A);
    setFullGrams(hA, "item-1", 400);
    expect(getFullGrams(hA, "item-1")).toBe(400);

    unbindAccount();
    const hB = bindAccount(USER_B);
    expect(getFullGrams(hB, "item-1")).toBeNull();
  });
});

describe("PantryLevelChips", () => {
  it("renders 44px level chips with --fill glyph and asks for Full pack size? (g) when unknown", () => {
    const onSelectLevel = vi.fn();
    render(
      <PantryLevelChips
        itemName="Yogurt"
        grams={null}
        fullGrams={null}
        onSelectLevel={onSelectLevel}
      />,
    );
    const group = screen.getByRole("group", { name: "Yogurt amount left" });
    const halfBtn = within(group).getByRole("button", { name: "Half" });
    expect(halfBtn.className).toContain("min-h-11");

    fireEvent.click(halfBtn);
    const packInput = screen.getByLabelText("Full pack size? (g)");
    fireEvent.change(packInput, { target: { value: "400" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onSelectLevel).toHaveBeenLastCalledWith("half", 200, 400);
  });
});

describe("PantryPhotoCapture partial levels (Blueprint §8)", () => {
  it("saves 200 g on Confirm when Half + pack 400 g is selected on a draft row", async () => {
    mocked.confirm.mockResolvedValue({
      items: [{
        id: "pi-yogurt",
        userId: USER_A,
        name: "Greek yogurt",
        identity: identity("greek-yogurt"),
        confirmedGrams: 200,
        confirmedAt: "2026-12-16T00:00:00Z",
        revision: 1,
        source: "photo",
        ruleMark: null,
      }],
      failed: [],
    });

    const onConfirmed = vi.fn();
    render(<PantryPhotoCapture onConfirmed={onConfirmed} />);
    fireEvent.click(screen.getByRole("button", { name: "Add from a photo" }));
    fireEvent.click(screen.getByRole("button", { name: "Photograph your pantry" }));
    await screen.findByText("Is this right?");

    const group = screen.getByRole("group", { name: "Greek yogurt amount left" });
    fireEvent.click(within(group).getByRole("button", { name: "Half" }));
    fireEvent.change(screen.getByLabelText("Full pack size? (g)"), { target: { value: "400" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(mocked.confirm).toHaveBeenCalledTimes(1));
    const [, , payload] = mocked.confirm.mock.calls[0];
    expect(payload).toEqual([{ name: "Greek yogurt", grams: 200 }]);
    expect(getFullGrams({ userId: USER_A, epoch: 1 }, "pi-yogurt")).toBe(400);
  });
});

describe("PantryPanel inline level editing (Blueprint §8)", () => {
  const rice: PantryItem = {
    id: "pi-rice",
    userId: USER_A,
    name: "Rice",
    identity: identity("rice"),
    confirmedGrams: 200,
    confirmedAt: "2026-12-16T00:00:00Z",
    revision: 4,
    source: "manual",
  };

  it("expands chips on tap and saves ¼ of 400 g as 100 g via onUpdateGrams", async () => {
    setFullGrams(bindAccount(USER_A), "pi-rice", 400);
    const onUpdateGrams = vi.fn(async () => {});
    render(
      <PantryPanel
        pantry={[rice]}
        removing={new Set()}
        error={null}
        onUpdateGrams={onUpdateGrams}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Rice · Half · 200 g/ }));
    const group = screen.getByRole("group", { name: "Rice amount left" });
    await act(async () => {
      fireEvent.click(within(group).getByRole("button", { name: "¼" }));
    });
    expect(onUpdateGrams).toHaveBeenCalledWith(rice, 100);
  });

  it("shows Changed on another device when a 409 stale revision is returned", async () => {
    setFullGrams(bindAccount(USER_A), "pi-rice", 400);
    const onUpdateGrams = vi.fn(async () => { throw new ShoppingStaleRevision(); });
    render(
      <PantryPanel
        pantry={[rice]}
        removing={new Set()}
        error={null}
        onUpdateGrams={onUpdateGrams}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Rice · Half · 200 g/ }));
    const group = screen.getByRole("group", { name: "Rice amount left" });
    await act(async () => {
      fireEvent.click(within(group).getByRole("button", { name: "¼" }));
    });
    expect(await screen.findByText(/Changed on another device/)).toBeTruthy();
  });
});
