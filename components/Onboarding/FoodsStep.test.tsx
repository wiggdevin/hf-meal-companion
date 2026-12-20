// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FoodsStep, { FallingFoodsStep } from "./FoodsStep";
import FallingFoodPile, { buildQueue, pickLane, PILE_TIMING } from "./FallingFoodPile";
import FoodsTopPickChips, { FoodsPickHint, topPickChoices } from "./FoodsTopPickChips";
import { STARTERS, starterChoices, starterFillShortRoles, type StarterMark } from "@/lib/foods/starter";
import { dbFood } from "@/lib/food-db";
import { resetTestAccount } from "@/tests/helpers/account";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { EMPTY_RULES, btn, choicesFor, pressed, qBtn, qTid, tap, tid,
  withFakeTimers } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const flow = vi.hoisted(() => ({ replace: vi.fn(), persist: vi.fn<() => Promise<{ settings: unknown; constraintsSaved: boolean }>>() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: flow.replace }) }));
vi.mock("@/components/Onboarding/useOnboardingFoodAccess", () => ({
  useOnboardingFoodAccess: () => ({ status: "pilot", retry: vi.fn(), revalidate: async () => "pilot" }),
}));
vi.mock("@/components/Onboarding/useStarterStep", () => ({
  useStarterStep: () => ({ choices: [], marks: {}, mark: vi.fn(), retry: vi.fn(), error: null }),
}));
vi.mock("@/lib/sync/client", async (o) => ({ ...(await o<typeof import("@/lib/sync/client")>()), flushOutboxNow: async () => true }));
vi.mock("@/lib/profile/onboarding-client", async (o) => ({
  ...(await o<typeof import("@/lib/profile/onboarding-client")>()),
  persistCompletedOnboarding: flow.persist, mirroredOnboardedAt: async () => "2026-09-20T12:00:00.000Z",
}));
const { default: OnboardingFlow } = await import("./OnboardingFlow");
const vibrate = vi.fn(() => true);
const all = starterChoices([], EMPTY_RULES);
const dairy = starterChoices([], { ...EMPTY_RULES, avoid_allergens: ["dairy"] });
const noAllergy = () => tap("No, nothing");
const settle = (extra = 0) => act(() => { vi.advanceTimersByTime(PILE_TIMING.settleMs + extra); });
const statusTxt = () => screen.getByRole("status").textContent ?? "";
afterEach(cleanup);

describe("FoodsStep & FallingFoodsStep", () => {
  it("classic grid filters by search and disables allergy-excluded Eat", () => {
    const onMark = vi.fn();
    render(<FoodsStep choices={all} marks={{ "chicken-breast-roasted": "eats", "apple-with-skin": "avoid" }} onMark={onMark} />);
    expect([pressed(/I eat Chicken breast, roasted/i), pressed(/Avoid Apple/i)]).toEqual(["true", "true"]);
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a starter food" }), { target: { value: "tofu" } });
    tap(/I eat Tofu/i); expect(onMark).toHaveBeenCalledWith("tofu-firm", "eats"); cleanup();
    render(<FoodsStep choices={dairy} marks={{ "whey-protein-powder": "avoid" }} onMark={vi.fn()} />);
    expect([pressed(/Avoid Whey protein/i), btn(/I eat Whey protein/i).disabled]).toEqual(["true", true]);
  });

  it("handles love/avoid rounds, Pick for me, tray, allergy removal, 5-disc cap, and tap love", () => withFakeTimers(() => {
    const onMark = vi.fn();
    render(<FallingFoodsStep choices={all} marks={{}} onMark={onMark} />);
    noAllergy(); screen.getByText("Tap the ones you love most."); settle();
    tap(/Love Chicken breast, roasted/i); expect(onMark).toHaveBeenCalledWith("chicken-breast-roasted", "eats");
    tap("Next: anything you never eat?"); screen.getByText("Anything you never eat?");
    tap(/Never eat Chicken breast, roasted/i); expect(onMark).toHaveBeenCalledWith("chicken-breast-roasted", "avoid");
    cleanup(); onMark.mockClear();
    render(<FallingFoodsStep choices={all} marks={{ "olive-oil": "avoid" }} onMark={onMark} />);
    noAllergy(); tap("Pick for me");
    expect(onMark).toHaveBeenCalledWith("chicken-breast-roasted", "eats");
    expect(onMark).not.toHaveBeenCalledWith("olive-oil", expect.anything()); cleanup();
    render(<FallingFoodsStep choices={all} marks={{ "chicken-breast-roasted": "eats" }} onMark={onMark} />);
    noAllergy(); expect(tid("food-tray").textContent).toContain("Chicken");
    tap("Next: anything you never eat?"); tap(/Never eat Chicken breast, roasted/i);
    expect(onMark).toHaveBeenCalledWith("chicken-breast-roasted", "avoid"); cleanup();
    render(<FallingFoodsStep choices={dairy} marks={{}} onMark={vi.fn()} />);
    noAllergy(); settle();
    expect([qBtn(/Whey protein/i), qBtn(/Greek yogurt/i)]).toEqual([null, null]);
    btn(/Love Chicken breast, roasted/i); cleanup(); onMark.mockClear();
    render(<FallingFoodsStep choices={all} marks={{}} onMark={onMark} />);
    noAllergy(); settle(); const pile = tid("food-pile");
    expect(pile.querySelectorAll("button").length).toBeGreaterThan(0);
    settle(15000); expect(pile.querySelectorAll("button").length).toBeLessThanOrEqual(5);
    fireEvent.click(pile.querySelector("button")!);
    expect(onMark).toHaveBeenCalledWith(expect.stringMatching(/.+/), "eats");
  }));

  it("flagged default export renders the allergy gate before the game", async () => {
    vi.resetModules(); vi.stubEnv("NEXT_PUBLIC_CHAT_ONBOARDING", "1");
    try {
      const { default: Flagged } = await import("./FoodsStep");
      render(<Flagged choices={all} marks={{}} onMark={vi.fn()} />);
      expect([Boolean(tid("allergy-condition-gate")), qTid("falling-food-pile"),
        screen.queryByText("Tap the ones you love most.")]).toEqual([true, null, null]);
      noAllergy();
      expect([qTid("allergy-condition-gate"), Boolean(tid("falling-food-pile")),
        Boolean(screen.getByText("Tap the ones you love most."))]).toEqual([null, true, true]);
    } finally { vi.unstubAllEnvs(); }
  });
});

describe("onboarding write feedback", () => {
  const answered: Settings = { ...defaultSettings(), sex: "female", birthYear: 1996, heightCm: 165,
    weightKg: 60, activityLevel: "moderate", goal: "recomp" };
  beforeEach(async () => {
    await resetTestAccount(); flow.replace.mockReset();
    flow.persist.mockReset().mockResolvedValue({ settings: answered, constraintsSaved: true });
    vibrate.mockClear(); Object.defineProperty(window.navigator, "vibrate", { configurable: true, value: vibrate });
  });
  it("confirms a saved plan with haptic, or shows alert with no haptic on failure", async () => {
    render(<OnboardingFlow initial={5} initialSettings={answered} returnTo="/" />);
    await act(async () => { tap("Use this plan"); });
    await waitFor(() => expect(flow.replace).toHaveBeenCalledWith("/")); expect(vibrate).toHaveBeenCalledTimes(1);
    cleanup(); flow.replace.mockReset(); vibrate.mockClear(); flow.persist.mockRejectedValue(new Error("offline"));
    render(<OnboardingFlow initial={5} initialSettings={answered} returnTo="/" />);
    await act(async () => { tap("Use this plan"); });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn’t save your plan. Try again.");
    expect(alert.querySelector('button[aria-label="Dismiss notification"]')).toBeTruthy();
    expect([flow.replace.mock.calls.length, vibrate.mock.calls.length, Boolean(btn("Use this plan"))]).toEqual([0, 0, true]);
  });
});

describe("FoodsPickHint, FoodsTopPickChips, pickLane, starterFillShortRoles, and FallingFoodPile end state", () => {
  const deck = choicesFor(["chicken-breast-roasted", "white-rice-cooked", "olive-oil"]);

  it("FoodsPickHint counts picks, confirms enough, explains short groups, and allows empty", () => {
    render(<FoodsPickHint choices={all} marks={{}} />);
    expect([statusTxt(), screen.getByLabelText("Picks so far").textContent])
      .toEqual(["Pick 2 proteins, 2 carbs, 2 fats to finish.", "Proteins 0/2 · Carbs 0/2 · Fats 0/2"]);
    cleanup();
    const pick = (r: string) => all.filter((i) => i.role === r).slice(0, 2);
    const marks = Object.fromEntries([...pick("protein"), ...pick("carb"), ...pick("fat")].map((i) => [i.id, "eats" as const]));
    render(<FoodsPickHint choices={all} marks={marks} />); expect(statusTxt()).toMatch(/That's enough/); cleanup();
    const noFats = all.filter((i) => i.role !== "fat");
    render(<FoodsPickHint choices={[...noFats.filter((i) => i.role !== "protein"),
      ...noFats.filter((i) => i.role === "protein").slice(0, 1)]} marks={{}} />);
    expect(tid("foods-pick-hint").textContent ?? "").toMatch(/leave only 1 protein, so that's all you need/);
    expect(tid("foods-pick-hint").textContent ?? "").toMatch(/leave no fats, so we'll skip them/);
    expect(statusTxt()).toBe("Pick 1 protein, 2 carbs to finish."); cleanup();
    render(<FoodsPickHint choices={[]} marks={{}} />);
    expect(statusTxt()).toMatch(/nothing to pick.*Tap Done to finish and add foods later/);
  });

  it("FoodsTopPickChips groups picks, toggles Browse more grid, marks and unmarks extras", () => {
    const topIds = new Set(topPickChoices(STARTERS).map((i) => i.id));
    const extra = STARTERS.find((i) => !topIds.has(i.id))!; const onMark = vi.fn();
    render(<FoodsTopPickChips choices={STARTERS} marks={{}} onMark={onMark} />);
    for (const name of ["Protein", "Carb", "Fat"]) screen.getByRole("heading", { name });
    expect(within(screen.getByRole("region", { name: "Protein" }))
      .getByRole("button", { name: /Love Chicken breast, roasted/i }).textContent).toBe("Chicken");
    const toggle = btn("Browse more");
    expect([toggle.getAttribute("aria-expanded"), qTid("food-top-pick-more")]).toEqual(["false", null]);
    fireEvent.click(toggle); expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const tiles = within(tid("food-top-pick-more")).getAllByRole("button");
    expect(tiles.length).toBe(STARTERS.length - topIds.size); fireEvent.click(tiles[0]);
    expect([onMark.mock.calls.length, topIds.has(onMark.mock.calls[0][0]), onMark.mock.calls[0][1]]).toEqual([1, false, "eats"]);
    cleanup(); onMark.mockClear();
    render(<FoodsTopPickChips choices={STARTERS} marks={{ [extra.id]: "eats" }} onMark={onMark} />); tap("Browse more");
    fireEvent.click(within(tid("food-top-pick-more")).getAllByRole("button").find((b) => b.getAttribute("aria-pressed") === "true")!);
    expect(onMark).toHaveBeenCalledWith(extra.id, "neutral");
  });

  it("pickLane respects cooldown and starterFillShortRoles fills short groups without tap-offs", () => {
    let game = { issued: 0, laneUsedAt: [-3, -3, -3, -3], lastLane: -2 }; const lanes: number[] = [];
    for (let i = 0; i < 40; i++) {
      const lane = pickLane(game, (i * 0.37) % 1)!; expect(lane).not.toBeNull(); lanes.push(lane);
      const laneUsedAt = game.laneUsedAt.slice(); laneUsedAt[lane] = game.issued;
      game = { issued: game.issued + 1, laneUsedAt, lastLane: lane };
    }
    for (let i = 1; i < lanes.length; i++) expect(lanes[i]).not.toBe(lanes[i - 1]);
    for (let i = 2; i < lanes.length; i++) expect(lanes[i]).not.toBe(lanes[i - 2]);
    expect(lanes.join(",")).not.toBe(lanes.map((_, i) => i % 4).join(","));
    const roleOf = (id: string) => STARTERS.find((i) => i.id === id)!.role;
    const proteins = STARTERS.filter((i) => i.role === "protein").slice(0, 2);
    const carb = STARTERS.find((i) => i.role === "carb" && !i.default)!;
    const marks: Record<string, StarterMark> = { ...Object.fromEntries(proteins.map((i) => [i.id, "eats"])), [carb.id]: "eats" };
    const picked = starterFillShortRoles(STARTERS, marks);
    expect([picked.filter((id) => roleOf(id) === "protein"), picked.filter((id) => roleOf(id) === "carb").length,
      picked.filter((id) => roleOf(id) === "fat").length, picked.includes(carb.id)]).toEqual([[], 1, 2, false]);
    expect(starterFillShortRoles(STARTERS, {}, { protein: 4 }).filter((id) => roleOf(id) === "protein")).toHaveLength(4);
    const p0 = STARTERS.find((i) => i.role === "protein" && i.default)!;
    expect(starterFillShortRoles(STARTERS, { [p0.id]: "neutral" }, 2, new Set([p0.id]))).not.toContain(p0.id);
    expect(starterFillShortRoles(STARTERS, Object.fromEntries(STARTERS.map((i) => [i.id, "neutral" as const])))).toHaveLength(6);
  });

  it("never replays shown foods, then shows full eligible grid keeping taps", () => withFakeTimers(() => {
    const onShown = vi.fn();
    render(<FallingFoodPile choices={deck} marks={{}} onMark={vi.fn()}
      shownIds={["chicken-breast-roasted", "white-rice-cooked"]} onShown={onShown} />);
    screen.getByText("Tap the foods you love"); settle(2000);
    const pile = tid("food-pile"); expect(within(pile).queryByRole("button", { name: /Chicken/ })).toBeNull();
    within(pile).getByRole("button", { name: /Olive oil/ }); expect(onShown).toHaveBeenCalledWith("olive-oil"); cleanup();
    render(<FallingFoodPile choices={deck} marks={{ "olive-oil": "eats" }} onMark={vi.fn()}
      shownIds={deck.map((i) => i.id)} onShown={vi.fn()} />);
    expect(within(tid("food-grid")).getAllByRole("button")).toHaveLength(3);
    expect(within(tid("food-grid")).getByRole("button", { name: /Olive oil/ }).getAttribute("aria-pressed")).toBe("true");
    expect(buildQueue(deck)).toHaveLength(3); cleanup();
    const big = STARTERS.slice(0, 20); const fell = buildQueue(big).map((i) => i.id); expect(fell).toHaveLength(14);
    const unseen = big.find((i) => !fell.includes(i.id))!;
    render(<FallingFoodPile choices={big} marks={{ [fell[0]]: "eats" }} onMark={vi.fn()} shownIds={fell} onShown={vi.fn()} />);
    const grid = tid("food-grid");
    expect([within(grid).getAllByRole("button").length, within(grid).getAllByRole("button", { pressed: true }).length]).toEqual([20, 1]);
    within(grid).getByRole("button", { name: new RegExp(`Love ${(dbFood(unseen.id)?.name ?? unseen.id).replace(/[()]/g, ".")}`) });
    screen.getByText(/full list/);
  }));
});
