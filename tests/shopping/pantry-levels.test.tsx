// @vitest-environment jsdom
/** Track 2 Pantry level chips & partial amounts (Blueprint §3.4, §8) plus ShoppingIngredientPicker UI. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { bindAccount, currentAccountOrNull, markAccountReady, unbindAccount } from "@/lib/device/account";
import { formatLevelSummary, getFullGrams, gramsForLevel, nearestLevel, setFullGrams } from "@/lib/shopping/pantry-levels";
import { shoppingPreviewBody } from "@/lib/shopping/preview-contract";
import { ShoppingStaleRevision } from "@/lib/shopping-client";
import PantryLevelChips from "@/components/shopping/PantryLevelChips";
import PantryPanel from "@/components/shopping/PantryPanel";
import PantryPhotoCapture from "@/components/PantryPhotoCapture";
import ShoppingIngredientPicker from "@/components/ShoppingIngredientPicker";
import { pantryRow, previewDraft } from "./_s2_plan";
import { identity } from "./fixture";
const mocked = vi.hoisted(() => ({ upload: vi.fn(async () => "media/pantry-levels.jpg"),
  draft: vi.fn(async () => ["Greek yogurt"]), confirm: vi.fn() }));
vi.mock("@/lib/favorites-client", () => ({ listFavorites: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/shopping/pantry-photo-client", () => ({
  uploadPantryPhoto: mocked.upload, draftPantryPhoto: mocked.draft, confirmPantryPhoto: mocked.confirm,
  PantryPhotoError: class PantryPhotoError extends Error {},
}));
vi.mock("@/components/PhotoCapture", () => ({
  default: ({ label, onReady }: { label: string; onReady: (photo: Blob) => void }) => (
    <button type="button" onClick={() => onReady(new Blob(["x"], { type: "image/jpeg" }))}>{label}</button>
  ),
}));

const [USER_A, USER_B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const rice = pantryRow("Rice", { id: "pi-rice", userId: USER_A, confirmedGrams: 200,
  confirmedAt: "2026-12-16T00:00:00Z", revision: 4 });
const pickHalf = (item: string) => {
  const btn = within(screen.getByRole("group", { name: `${item} amount left` })).getByRole("button", { name: "Half" });
  fireEvent.click(btn);
  fireEvent.change(screen.getByLabelText("Full pack size? (g)"), { target: { value: "400" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  return btn;
};
const pickCooked = (query: string) => {
  fireEvent.change(screen.getByLabelText("Search foods"), { target: { value: query } });
  const select = screen.getByRole("combobox", { name: "Purchase state" });
  expect(select.textContent).toContain("Raw");
  fireEvent.click(select); fireEvent.click(screen.getByRole("option", { name: "Cooked" }));
  expect(select.textContent).toContain("Cooked");
};
const tapQuarter = async (onUpdateGrams: () => Promise<void>) => {
  setFullGrams(bindAccount(USER_A), "pi-rice", 400);
  render(<PantryPanel pantry={[rice]} removing={new Set()} error={null} onUpdateGrams={onUpdateGrams} />);
  fireEvent.click(screen.getByRole("button", { name: /Rice · Half · 200 g/ }));
  const btn = within(screen.getByRole("group", { name: "Rice amount left" })).getByRole("button", { name: "¼" });
  await act(async () => { fireEvent.click(btn); });
};

beforeEach(() => { window.localStorage.clear(); unbindAccount(); markAccountReady(bindAccount(USER_A)); });
afterEach(() => { cleanup(); vi.clearAllMocks(); unbindAccount(); });
describe("pantry levels and ShoppingIngredientPicker UI", () => {
  it("computes level grams idempotently, isolates per account, prompts pack size, saves photo/inline levels, and handles 409", async () => {
    const half = gramsForLevel(400, "half");
    const hA = bindAccount(USER_A); setFullGrams(hA, "item-1", 400);
    const aFull = getFullGrams(hA, "item-1"); unbindAccount();
    expect([["full", 400], ["three_quarters", 300], ["half", 200], ["quarter", 100], ["almost_out", 32]]
      .map(([l, g]) => [gramsForLevel(400, l as never), g])).toEqual([[400, 400], [300, 300], [200, 200], [100, 100], [32, 32]]);
    expect([nearestLevel(200, 400), gramsForLevel(400, nearestLevel(half, 400)!), formatLevelSummary(200, 400),
      formatLevelSummary(500, null), formatLevelSummary(null, null), aFull, getFullGrams(bindAccount(USER_B), "item-1")])
      .toEqual(["half", 200, "Half · 200 g", "500 g", "quantity not confirmed", 400, null]);
    unbindAccount(); const activeA = bindAccount(USER_A); markAccountReady(activeA);
    const onSelectLevel = vi.fn();
    render(<PantryLevelChips itemName="Yogurt" grams={null} fullGrams={null} onSelectLevel={onSelectLevel} />);
    expect(pickHalf("Yogurt").className).toContain("min-h-11");
    expect(onSelectLevel).toHaveBeenLastCalledWith("half", 200, 400);
    cleanup();
    mocked.confirm.mockResolvedValue({ items: [{ id: "pi-yogurt", userId: USER_A, name: "Greek yogurt",
      identity: identity("greek-yogurt"), confirmedGrams: 200, confirmedAt: "2026-12-16T00:00:00Z",
      revision: 1, source: "photo", ruleMark: null }], failed: [] });
    render(<PantryPhotoCapture onConfirmed={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Add from a photo" }));
    fireEvent.click(screen.getByRole("button", { name: "Photograph your pantry" }));
    await screen.findByText("Is this right?");
    pickHalf("Greek yogurt");
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(mocked.confirm).toHaveBeenCalledTimes(1));
    expect([mocked.confirm.mock.calls[0][2], getFullGrams(activeA, "pi-yogurt")])
      .toEqual([[{ name: "Greek yogurt", grams: 200 }], 400]);
    cleanup();
    const onUpdateGrams = vi.fn(async () => {});
    await tapQuarter(onUpdateGrams);
    expect(onUpdateGrams).toHaveBeenCalledWith(rice, 100);
    cleanup();
    await tapQuarter(vi.fn(async () => { throw new ShoppingStaleRevision(); }));
    expect(await screen.findByText(/Changed on another device/)).toBeTruthy();
  });
  it("saves a typed pack size once, on Apply, never digit by digit", async () => {
    const onUpdateGrams = vi.fn(async () => {});
    render(<PantryPanel pantry={[rice]} removing={new Set()} error={null} onUpdateGrams={onUpdateGrams} />);
    fireEvent.click(screen.getByRole("button", { name: /Rice · 200 g/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "Rice amount left" })).getByRole("button", { name: "Half" }));
    const pack = screen.getByLabelText("Full pack size? (g)") as HTMLInputElement;
    for (const value of ["", "4", "40", "400"]) await act(async () => { fireEvent.change(pack, { target: { value } }); });
    expect([onUpdateGrams.mock.calls, pack.disabled, getFullGrams(currentAccountOrNull(), "pi-rice")]).toEqual([[], false, null]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Apply" })); });
    expect(onUpdateGrams.mock.calls).toEqual([[rice, 200]]);
    expect(getFullGrams(currentAccountOrNull(), "pi-rice")).toBe(400);
  });
  it("keeps a typed pack size when another level is tapped, and saves it on Enter", async () => {
    const onUpdateGrams = vi.fn(async () => {});
    render(<PantryPanel pantry={[rice]} removing={new Set()} error={null} onUpdateGrams={onUpdateGrams} />);
    fireEvent.click(screen.getByRole("button", { name: /Rice · 200 g/ }));
    const level = (name: string) => fireEvent.click(
      within(screen.getByRole("group", { name: "Rice amount left" })).getByRole("button", { name }));
    level("Half");
    fireEvent.change(screen.getByLabelText("Full pack size? (g)"), { target: { value: "400" } });
    level("Full"); level("¼");
    const pack = screen.getByLabelText("Full pack size? (g)") as HTMLInputElement;
    expect([pack.value, onUpdateGrams.mock.calls]).toEqual(["400", []]);
    await act(async () => { fireEvent.keyDown(pack, { key: "Enter" }); });
    expect(onUpdateGrams.mock.calls).toEqual([[rice, 100]]);
  });
  it("does not cut the stock to an older, smaller pack size", async () => {
    setFullGrams(currentAccountOrNull()!, "pi-rice", 400);
    const onUpdateGrams = vi.fn(async () => {}), stock = { ...rice, confirmedGrams: 1000 };
    render(<PantryPanel pantry={[stock]} removing={new Set()} error={null} onUpdateGrams={onUpdateGrams} />);
    fireEvent.click(screen.getByRole("button", { name: "Rice · 1000 g. Change amount left" }));
    const level = (name: string) => within(screen.getByRole("group", { name: "Rice amount left" })).getByRole("button", { name });
    expect(level("Full").getAttribute("aria-pressed")).toBe("false");
    await act(async () => { fireEvent.click(level("Full")); });
    expect([onUpdateGrams.mock.calls, getFullGrams(currentAccountOrNull(), "pi-rice")]).toEqual([[[stock, 1000]], 1000]);
    await act(async () => { fireEvent.click(level("Half")); });
    expect(onUpdateGrams).toHaveBeenLastCalledWith(stock, 500);
  });
  it("keeps purchase state in basket identity and resets search/state on account switch", () => {
    unbindAccount();
    const change = vi.fn();
    render(<ShoppingIngredientPicker lines={[]} pantry={[]} selected={[]} onChange={change} />);
    pickCooked("Chicken breast, roasted");
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(change).toHaveBeenCalledWith([expect.objectContaining({
      foodDbId: "chicken-breast-roasted", purchaseState: "cooked", variantKey: "cooked" })]);
    cleanup();
    markAccountReady(bindAccount(USER_A));
    render(<ShoppingIngredientPicker lines={[]} pantry={[]} selected={[]} onChange={vi.fn()} />);
    pickCooked("chicken");
    act(() => { unbindAccount(); markAccountReady(bindAccount(USER_B)); });
    expect((screen.getByLabelText("Search foods") as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Search foods"), { target: { value: "chicken" } });
    expect(screen.getByRole("combobox", { name: "Purchase state" }).textContent).toContain("Raw");
  });
  it("does not offer a photo item with no food id, because the preview refuses the whole basket with it", () => {
    markAccountReady(bindAccount(USER_A));
    const change = vi.fn();
    const photo = pantryRow("Greek yogurt", { confirmedGrams: 200, identity: { foodRefId: null, foodDbId: null,
      catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "greek yogurt" } });
    const known = pantryRow("Chicken breast", { confirmedGrams: 500, identity: { foodRefId: null, foodDbId: "chicken-breast-raw",
      catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "raw" } });
    render(<ShoppingIngredientPicker lines={[]} pantry={[photo, known]} selected={[]} onChange={change} />);
    screen.getAllByRole("checkbox").forEach((box) => fireEvent.click(box));
    const basket = change.mock.calls.flatMap(([next]) => next);
    expect(basket).toEqual([known.identity]);
    const draft = previewDraft();
    expect(shoppingPreviewBody.safeParse({ draft, basket }).success).toBe(true);
    expect(shoppingPreviewBody.safeParse({ draft, basket: [photo.identity] }).success).toBe(false);
  });
});
