// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { FavoriteRow } from "@/lib/favorites";
import type { Food } from "@/lib/foods";
import { TEST_USER } from "@/tests/helpers/account";
import { deferred, makeFood, profileWith, seedPrefRefs } from "./_ui_fixtures";
import { btn, clickBtn, draw, findBtn, mockOnline, typeIn } from "./_ui_helpers";

const m = vi.hoisted(() => ({
  favList: vi.fn(async () => [] as { kind: string; id: string; name: string; sort: number }[]),
  favSet: vi.fn(async (..._args: unknown[]) => true as boolean), foods: {} as Record<string, Food>,
  cLoad: vi.fn(), cSave: vi.fn(), rLoad: vi.fn(), rSubmit: vi.fn(), dLoad: vi.fn(), dSave: vi.fn(),
}));
vi.mock("@/lib/favorites-client", () => ({ listFavorites: () => m.favList(), setFavorite: (...a: unknown[]) => m.favSet(...a) }));
vi.mock("@/lib/foods/prefs-client", async (orig) => ({
  ...await orig<typeof import("@/lib/foods/prefs-client")>(),
  setFoodMembership: vi.fn(async () => ({ truncated: false })), saveFoodEdits: vi.fn(),
  foodRefsFor: vi.fn(async (food: { id: string }) => ({ userRefId: `ref-${food.id}` })),
}));
vi.mock("@/lib/store", async (orig) => {
  const actual = await orig<typeof import("@/lib/store")>();
  return { ...actual, loadStore: () => ({ ...actual.defaultStore(), foods: m.foods }) };
});
vi.mock("@/lib/constraints-client", () => ({ loadConstraints: m.cLoad, saveConstraints: m.cSave }));
vi.mock("@/lib/rule-review-client", () => ({ loadRuleReview: m.rLoad, submitRuleReview: m.rSubmit }));
vi.mock("@/lib/foods/diet-client", () => ({ loadDiet: m.dLoad, saveDiet: m.dSave }));

import { instanceWhen } from "@/components/AvoidImpact";
import AvoidRules from "@/components/AvoidRules";
import { DietStyleCard } from "@/components/AvoidsView";
import FavoritesStrip from "@/components/FavoritesStrip";
import EatsFoods, { AvoidFoods } from "@/components/MyFoods";
import RuleReviewCard from "@/components/RuleReviewCard";

const seed = (...foods: Food[]) => { m.foods = Object.fromEntries(foods.map((f) => [f.id, f])); };
const proteins = (n: number, status: Food["status"] = "eats") =>
  Array.from({ length: n }, (_, i) => makeFood({ id: `p${i}`, name: `Protein ${String(i).padStart(2, "0")}`, status }));
const PROFILE = profileWith().profile;
beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER); m.favList.mockReset().mockResolvedValue([]); m.favSet.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  cleanup(); localStorage.clear(); vi.restoreAllMocks();
  m.cLoad.mockReset(); m.rLoad.mockReset(); m.dLoad.mockReset(); m.dSave.mockReset();
});

describe("Foods lists and Avoids UI", () => {
  it("shows kcal/100g in .kcal colour or No nutrition yet when unknown", async () => {
    seed(makeFood()); draw(<EatsFoods />);
    const row = await findBtn("Edit Chicken breast, cooked");
    expect([row.textContent?.includes("156 kcal / 100 g"), /kcal \/ ?1 g/.test(row.textContent ?? ""),
      within(row).getByText("156").className.includes("kcal")]).toEqual([true, false, true]);
    seed(makeFood({ id: "honey", name: "Honey", role: "carb", status: "avoid",
      perUnit: { protein: 0, carbs: 0, fat: 0 }, nutritionUnknown: true }));
    draw(<AvoidFoods />);
    const honey = await findBtn("Edit Honey");
    expect([honey.textContent?.includes("No nutrition yet"), honey.textContent?.includes("0 kcal")]).toEqual([true, false]);
  });
  it("toggles an optimistic 44px star, rolls back on failure, unstars, and hides stars on Avoid", async () => {
    seed(makeFood()); const pending = deferred<boolean>(), changed = vi.fn();
    m.favSet.mockReturnValueOnce(pending.promise); window.addEventListener("favorites-changed", changed);
    draw(<EatsFoods />); const star = await findBtn("Star Chicken breast, cooked");
    expect([star.getAttribute("aria-pressed"), star.className.includes("size-11")]).toEqual(["false", true]);
    m.favList.mockResolvedValue([{ kind: "food", id: "ref-chicken", name: "Chicken", sort: 1 }]);
    fireEvent.click(star); expect(star.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(m.favSet).toHaveBeenCalledWith("food", "ref-chicken", true,
      { name: "Chicken breast, cooked", catalogFoodId: null }, expect.objectContaining({ userId: TEST_USER }), expect.any(String)));
    await act(async () => pending.resolve(true)); await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(star.querySelector("svg")?.getAttribute("fill")).toBe("currentColor");
    window.removeEventListener("favorites-changed", changed);
    m.favList.mockResolvedValue([]); m.favSet.mockRejectedValueOnce(new Error("idb blocked")); draw(<EatsFoods />);
    const failStar = await findBtn("Star Chicken breast, cooked"); fireEvent.click(failStar);
    expect(failStar.getAttribute("aria-pressed")).toBe("true");
    expect(await screen.findByText("Could not star Chicken breast, cooked. Try again.")).toBeTruthy();
    expect(failStar.getAttribute("aria-pressed")).toBe("false");
    seedPrefRefs(TEST_USER, "chicken", { userRefId: "ref-chicken", syncedAt: "2026-10-04", status: "eats", note: null });
    m.favList.mockResolvedValue([{ kind: "food", id: "ref-chicken", name: "Chicken", sort: 1 }]);
    m.favSet.mockResolvedValueOnce(false); draw(<EatsFoods />);
    const starred = await findBtn("Star Chicken breast, cooked");
    await waitFor(() => expect(starred.getAttribute("aria-pressed")).toBe("true"));
    m.favList.mockResolvedValue([]); fireEvent.click(starred);
    await waitFor(() => expect(m.favSet).toHaveBeenCalledWith("food", "ref-chicken", false, expect.anything(), expect.anything(), expect.any(String)));
    await waitFor(() => expect(starred.getAttribute("aria-pressed")).toBe("false"));
    seed(makeFood({ status: "avoid" })); draw(<AvoidFoods />); await findBtn("Edit Chicken breast, cooked");
    expect(screen.queryByRole("button", { name: /^Favorite / })).toBeNull();
  });
  it("caps long lists at six rows with Show all N / Show fewer and no nested scroll area", async () => {
    seed(...proteins(9)); draw(<EatsFoods />); await findBtn("Edit Protein 00");
    const toggle = btn(/^Show all 9/), panel = document.getElementById(toggle.getAttribute("aria-controls") ?? "")!;
    expect([toggle.getAttribute("aria-expanded"), panel.hasAttribute("inert"),
      within(panel).getAllByRole("button", { hidden: true, name: /^Edit Protein \d/ }).length,
      screen.getAllByRole("button", { name: /^Edit Protein \d/ }).length]).toEqual(["false", true, 3, 6]);
    fireEvent.click(toggle);
    expect([toggle.getAttribute("aria-expanded"), panel.hasAttribute("inert"), toggle.textContent?.includes("Show fewer")])
      .toEqual(["true", false, true]);
    fireEvent.click(toggle);
    expect([toggle.getAttribute("aria-expanded"), document.querySelector(".overflow-y-auto, .overflow-auto")])
      .toEqual(["false", null]);
    seed(...proteins(6)); draw(<EatsFoods />); await findBtn("Edit Protein 05");
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    seed(...proteins(8, "avoid")); draw(<AvoidFoods />); await findBtn("Edit Protein 00");
    expect(btn(/^Show all 8/)).toBeTruthy();
  });
  it("reloads AvoidRules online, scopes rule errors, keeps RuleReviewCard quiet offline, and formats labels/tags", async () => {
    const go = mockOnline(false); m.cLoad.mockResolvedValueOnce(null).mockResolvedValue({ profile: PROFILE, rev: 1 });
    draw(<AvoidRules />); await screen.findByText("Your rules load when you are back online.");
    go(true); await screen.findByText("No food rules yet"); expect(m.cLoad).toHaveBeenCalledTimes(2);
    draw(<AvoidRules initial={PROFILE} />); fireEvent.click(screen.getByRole("radio", { name: "ingredient" }));
    const input = screen.getByRole("textbox", { name: "Custom food rule" });
    typeIn(input, "no garlic please"); clickBtn("Add rule");
    await waitFor(() => expect(input.getAttribute("aria-describedby")).toBeTruthy());
    expect(document.getElementById(input.getAttribute("aria-describedby") ?? "")?.closest("section")?.textContent)
      .toContain("Custom rules");
    m.rLoad.mockReturnValueOnce(new Promise(() => {})); expect(draw(<RuleReviewCard />).container.textContent).toBe("");
    m.rLoad.mockClear(); const go2 = mockOnline(false); m.rLoad.mockResolvedValue(null);
    const { container } = draw(<RuleReviewCard />);
    await waitFor(() => expect(m.rLoad).toHaveBeenCalledTimes(1)); expect(container.textContent).toBe("");
    go2(true); await screen.findByText("Could not check your food rules.");
    expect([screen.queryByText(/carried over/), btn("Try again") !== null, m.rLoad.mock.calls.length]).toEqual([null, true, 2]);
    expect([instanceWhen({ date: "2026-10-19", slot: "meal-3" }), instanceWhen({ date: "2026-10-19", slot: "unknown" })])
      .toEqual(["Mon, Oct 19 · Meal 3", "Mon, Oct 19 · Meal"]);
    const markup = renderToStaticMarkup(<FavoritesStrip initial={[{ kind: "food", id: "f1", name: "Greek yogurt", sort: 1 },
      { kind: "recipe", id: "r1", name: "Lentil soup", sort: 2 }] as unknown as FavoriteRow[]} limit={6} />);
    expect([/<a[^>]*href="\/foods"[^>]*>Greek yogurt/.test(markup), markup.includes("Greek yogurt"),
      /<a[^>]*href="\/foods#recipes"/.test(markup)]).toEqual([false, true, true]);
  });
  it("shows pending/changed diet style feedback and restores the previous value on Undo", async () => {
    m.dLoad.mockResolvedValue({ dietPrefs: { flags: ["vegetarian"] }, rev: 1 });
    const saved = deferred<{ dietPrefs: { flags: ["vegetarian", "vegan"] }; rev: number }>();
    m.dSave.mockReturnValueOnce(saved.promise).mockResolvedValueOnce({ dietPrefs: { flags: ["vegetarian"] }, rev: 3 });
    draw(<DietStyleCard />); fireEvent.click(await findBtn("Edit diet style and exclusions"));
    clickBtn("Vegan"); clickBtn("Review change"); clickBtn("Confirm change");
    const card = screen.getByRole("region", { name: "Diet style" });
    expect(card.getAttribute("data-feedback-state")).toBe("pending");
    await act(async () => saved.resolve({ dietPrefs: { flags: ["vegetarian", "vegan"] }, rev: 2 }));
    expect([card.getAttribute("data-feedback-state"), screen.getByRole("status").textContent?.includes("Diet style changed.")])
      .toEqual(["changed", true]);
    clickBtn("Undo"); await screen.findByText("Diet style restored.");
    expect([m.dSave.mock.calls, screen.queryByText("Vegan")]).toEqual([[[["vegetarian", "vegan"], 1], [["vegetarian"], 2]], null]);
  });
});
