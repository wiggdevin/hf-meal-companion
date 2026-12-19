// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FoodSheet, { LabelCheck } from "@/components/FoodSheet";
import { getFoodDetail } from "@/lib/catalog-client";
import { loadConstraints } from "@/lib/constraints-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { currentRevisionAndIdentityFor } from "@/lib/foods/food-revision-client";
import { markFoodLabelChecked } from "@/lib/foods/label-check-client";
import { deferred, makeFood, NOOP, profileWith, seedPrefRefs, USER_ID } from "./_ui_fixtures";
import { btn, clickBtn, draw, typeIn } from "./_ui_helpers";

vi.mock("@/lib/constraints-client", () => ({ loadConstraints: vi.fn() }));
vi.mock("@/lib/foods/label-check-client", () => ({ markFoodLabelChecked: vi.fn() }));
vi.mock("@/lib/foods/food-revision-client", () => ({ currentRevisionAndIdentityFor: vi.fn() }));
vi.mock("@/lib/catalog-client", () => ({ getFoodDetail: vi.fn() }));
vi.mock("@/lib/foods/prefs-client", async (orig) => ({
  ...await orig<typeof import("@/lib/foods/prefs-client")>(),
  canEditFoodNutrients: () => true, verifyFoodNutrientsEditable: async () => true,
}));
const hummus = makeFood({ id: "hummus", name: "Hummus", unit: "oz", perUnit: { protein: 4, carbs: 6, fat: 5 }, status: "neutral" });
const trailMix = makeFood({ id: "trail-mix", name: "Trail mix", role: "fat", unit: "oz",
  perUnit: { protein: 4, carbs: 6, fat: 9 }, status: "neutral", catalogFoodId: 7 });
const rev = (description: string, brand: string | null = null) => ({ revisionId: 410, identity: { description, brand } });
const checkBtn = () => screen.findByText("I checked the label") as Promise<HTMLButtonElement>;
const bindAndSeed = (foodId: string, catalogRefId = "ref-catalog-1") => {
  bindAccount(USER_ID); seedPrefRefs(USER_ID, foodId, { catalogRefId });
};
beforeEach(() => {
  vi.mocked(loadConstraints).mockResolvedValue(profileWith(["sesame"]));
  vi.mocked(markFoodLabelChecked).mockResolvedValue(["sesame"]);
  vi.mocked(currentRevisionAndIdentityFor).mockResolvedValue(rev("Hummus, classic"));
  vi.mocked(getFoodDetail).mockResolvedValue({ kind: "ok", detail: {} } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); unbindAccount(); localStorage.clear(); });

describe("LabelCheck and FoodSheet save", () => {
  it("keeps prompt copy accurate, shows product identity, and blocks failed lookups", async () => {
    vi.mocked(loadConstraints).mockResolvedValueOnce(profileWith(["dairy"]));
    draw(<LabelCheck food={makeFood({ id: "yogurt", name: "Yogurt", status: "neutral" })} />);
    expect((await screen.findByText(/Read this product's ingredient list for dairy/)).textContent)
      .not.toMatch(/suggestions can use it/i);
    expect([screen.getByText("I checked the label") !== null, vi.mocked(currentRevisionAndIdentityFor).mock.calls.length])
      .toEqual([true, 0]);
    vi.mocked(currentRevisionAndIdentityFor).mockResolvedValueOnce(rev("Deluxe trail mix", "Acme"));
    bindAndSeed("trail-mix"); draw(<LabelCheck food={{ ...trailMix, catalogFoodId: undefined }} />);
    expect(await screen.findByText("Deluxe trail mix · Acme")).toBeTruthy();
    const okBtn = await checkBtn(); await waitFor(() => expect(okBtn.disabled).toBe(false));
    expect(currentRevisionAndIdentityFor).toHaveBeenCalledWith("ref-catalog-1");
    vi.mocked(currentRevisionAndIdentityFor).mockResolvedValueOnce(null);
    bindAndSeed("trail-mix"); draw(<LabelCheck food={{ ...trailMix, catalogFoodId: undefined }} />);
    const failBtn = await checkBtn(); await waitFor(() => expect(currentRevisionAndIdentityFor).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 0));
    expect([failBtn.disabled, screen.queryByText(/·/)]).toEqual([true, null]);
    fireEvent.click(failBtn); expect(markFoodLabelChecked).not.toHaveBeenCalled();
  });
  it("binds checks to the open-time ref/revision and leaves unbound sessions unbound", async () => {
    const pending = deferred<ReturnType<typeof rev>>();
    vi.mocked(currentRevisionAndIdentityFor).mockReturnValueOnce(pending.promise);
    bindAndSeed("hummus"); draw(<LabelCheck food={hummus} />);
    const button = await checkBtn(); expect(button.disabled).toBe(true);
    fireEvent.click(button); expect(markFoodLabelChecked).not.toHaveBeenCalled();
    pending.resolve(rev("Hummus, classic")); await waitFor(() => expect(button.disabled).toBe(false));
    seedPrefRefs(USER_ID, "hummus", { catalogRefId: "ref-catalog-2" });
    fireEvent.click(button); await screen.findByText(/You checked this label/);
    expect(currentRevisionAndIdentityFor).toHaveBeenCalledTimes(1);
    expect(markFoodLabelChecked).toHaveBeenCalledWith("hummus", true,
      { allergenKeys: ["sesame"], expectedRevisions: { "ref-catalog-1": 410 }, foodRefId: "ref-catalog-1" });
    unbindAccount(); vi.clearAllMocks(); seedPrefRefs(USER_ID, "hummus", { catalogRefId: "ref-catalog-1" });
    draw(<LabelCheck food={hummus} />); fireEvent.click(await checkBtn()); await screen.findByText(/You checked this label/);
    expect([vi.mocked(currentRevisionAndIdentityFor).mock.calls.length, vi.mocked(markFoodLabelChecked).mock.calls])
      .toEqual([0, [["hummus", true, { allergenKeys: ["sesame"], expectedRevisions: {}, foodRefId: null }]]]);
  });
  it.each([
    ["all held", ["peanut"], ["peanut"], true, 7], ["mixed", ["dairy", "peanut"], ["peanut"], false, 7],
    ["legacy detail", ["dairy"], undefined, false, 7], ["no catalogFoodId", ["dairy"], undefined, false, undefined],
  ] as const)("handles held allergens: %s", async (_name, avoided, held, allHeld, catalogFoodId) => {
    vi.mocked(loadConstraints).mockResolvedValue(profileWith([...avoided]));
    vi.mocked(markFoodLabelChecked).mockResolvedValue(["dairy"]);
    vi.mocked(getFoodDetail).mockResolvedValue({ kind: "ok", detail: held ? { heldAllergens: [...held] } : {} } as never);
    const id = catalogFoodId ? "trail-mix" : "no-catalog-food";
    bindAndSeed(id); draw(<LabelCheck food={{ ...trailMix, id, catalogFoodId }} />);
    if (allHeld) {
      await screen.findByText("Peanut: Not verified. Evidence under review");
      expect([screen.queryByText("I checked the label"), screen.queryByText(/Read this product's ingredient list/)])
        .toEqual([null, null]); return;
    }
    if (held) {
      await screen.findByText("Peanut: Not verified. Evidence under review");
      const prompt = await screen.findByText(/Read this product's ingredient list for/);
      expect([prompt.textContent?.includes("dairy"), prompt.textContent?.includes("peanut")]).toEqual([true, false]);
    } else expect(screen.queryByText(/Not verified/)).toBeNull();
    const button = await checkBtn(); await waitFor(() => expect(button.disabled).toBe(false));
    if (!catalogFoodId) { expect(getFoodDetail).not.toHaveBeenCalled(); return; }
    fireEvent.click(button); await screen.findByText(/You checked this label for dairy/);
    expect(markFoodLabelChecked).toHaveBeenCalledWith(id, true, expect.objectContaining({ allergenKeys: ["dairy"] }));
  });
  it("saves edited note/group/nutrition on Save changes, keeps drafts on failure, and confirms retry", async () => {
    vi.mocked(loadConstraints).mockResolvedValue(null);
    const rice = makeFood({ id: "rice", name: "Rice", role: "carb", perUnit: { protein: 0.03, carbs: 0.28, fat: 0.01 },
      note: "Old note", updatedAt: "2026-01-01T00:00:00.000Z" });
    const onSave = vi.fn().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ saved: { note: true, role: true, nutrition: true }, syncing: false, membership: null })
      .mockResolvedValueOnce({ saved: { note: true, role: true, nutrition: true }, syncing: true, membership: null });
    const vibrate = vi.fn(() => true);
    Object.defineProperty(window.navigator, "vibrate", { configurable: true, value: vibrate });
    draw(<FoodSheet food={rice} onSave={onSave} onSetNote={NOOP} onSetStatus={NOOP} onClose={NOOP} />);
    const noteBox = () => screen.getByRole("textbox", { name: "Note to self" });
    const carbsBox = () => screen.getByRole("spinbutton", { name: "Carbs g" });
    typeIn(noteBox(), "Good with beans"); fireEvent.click(screen.getByRole("combobox", { name: "Food group" }));
    fireEvent.click(await screen.findByRole("option", { name: "Protein" }));
    expect(await screen.findByText("Nutrition per 100 g")).toBeTruthy();
    expect(carbsBox()).toHaveProperty("value", "28"); typeIn(carbsBox(), "40"); expect(onSave).not.toHaveBeenCalled();
    const save = btn("Save changes"); expect(save.className).toContain("btn"); fireEvent.click(save);
    const alert = await screen.findByRole("alert");
    expect([alert.textContent?.includes("offline"), !!alert.querySelector('button[aria-label="Dismiss notification"]'),
      vibrate.mock.calls.length, (noteBox() as HTMLTextAreaElement).value, (save as HTMLButtonElement).disabled])
      .toEqual([true, true, 0, "Good with beans", false]);
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({
      note: "Good with beans", role: "protein", perUnit: { protein: 0.03, carbs: 0.4, fat: 0.01 },
    }));
    expect([await screen.findByRole("status").then((el) => el.textContent), vibrate.mock.calls.length])
      .toEqual(["Changes saved.", 1]);
    typeIn(noteBox(), "Fine"); clickBtn("Save changes");
    const status = await screen.findByRole("status");
    expect([status.textContent?.includes("Saved — syncing."), !!status.querySelector('button[aria-label="Dismiss notification"]')])
      .toEqual([true, true]);
  });
});
