// @vitest-environment jsdom
/**
 * DEFECT JA-004 (S2): "Meals per day" in Settings stages a draft count and previews what changes
 * before anything is written or reshaped.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { defaultStore } from "@/lib/store";
import type { FoodComponent, Store } from "@/lib/types";

const loadAcceptedRecipeSelections = vi.hoisted(() => vi.fn<() => Promise<AcceptedRecipeSelection[]>>());
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections }));

const TODAY = "2026-10-05"; // Monday

vi.mock("@/lib/settings/date", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/settings/date")>();
  return { ...actual, todayIso: () => TODAY };
});

import ScheduleSection from "@/components/settings/ScheduleSection";

const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });

function acceptedSelection(over: Partial<AcceptedRecipeSelection> & {
  localDate: string; slotId: string; recipeName: string;
}): AcceptedRecipeSelection {
  return {
    id: `sel-${over.localDate}-${over.slotId}`,
    recipeId: "recipe-1",
    recipeRevisionId: "rev-1",
    servingFraction: 1,
    ingredientSnapshot: [],
    nutritionSnapshot: {
      kcal: known(520),
      protein: known(38),
      carbs: known(50),
      fat: known(18),
    },
    exactFitAvailable: true,
    approximateFitAvailable: true,
    evidenceIssues: [],
    planRevision: 1,
    ...over,
  };
}

const sampleComponent: FoodComponent = {
  name: "Roast chicken bowl",
  qty: 1,
  unit: "whole",
  role: "protein",
  macros: { kcal: 420, protein: 42, carbs: 30, fat: 12 },
};

function makeStore(mealsPerDay: number, mutate?: (store: Store) => void): Store {
  const store = defaultStore();
  store.settings.mealsPerDay = mealsPerDay;
  mutate?.(store);
  return store;
}

function renderSchedule(options: {
  mealsPerDay?: number;
  shiftMinutes?: number;
  slotTimes?: Store["settings"]["slotTimes"];
  store?: Store;
  onMealsPerDayChange?: (count: number) => void;
  reducedMotion?: boolean;
} = {}) {
  const mealsPerDay = options.mealsPerDay ?? 3;
  const shiftMinutes = options.shiftMinutes ?? 0;
  const slotTimes = options.slotTimes ?? {};
  const store = options.store ?? makeStore(mealsPerDay, (s) => {
    s.settings.shiftMinutes = shiftMinutes;
    s.settings.slotTimes = slotTimes;
  });
  const onMealsPerDayChange = options.onMealsPerDayChange ?? vi.fn();
  const ui = (
    <ScheduleSection
      shiftMinutes={shiftMinutes}
      slotTimes={slotTimes}
      mealsPerDay={mealsPerDay}
      activeTargetProfile={store.settings.activeTargetProfile}
      store={store}
      onMealsPerDayChange={onMealsPerDayChange}
      onShiftChange={() => {}}
      onSlotTimeChange={() => {}}
    />
  );
  const view = render(
    options.reducedMotion ? <MotionConfig reducedMotion="always">{ui}</MotionConfig> : ui,
  );
  return { ...view, onMealsPerDayChange, store };
}

beforeEach(() => {
  unbindAccount();
  bindAccount("user-test");
  loadAcceptedRecipeSelections.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  unbindAccount();
});

describe("ScheduleSection meals-per-day confirmation preview (JA-004)", () => {
  it("stages a draft on + and - taps without storing anything or changing meal-times controls", () => {
    const onChange = vi.fn();
    renderSchedule({ mealsPerDay: 3, onMealsPerDayChange: onChange });

    const more = screen.getByRole("button", { name: "More meals" });
    fireEvent.click(more);
    fireEvent.click(more);

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Change to 5 meals" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep 3 meals" })).toBeTruthy();
    // Meal times card still reflects the saved 3-meal layout until confirmed.
    expect(screen.queryByLabelText("Meal 4 time")).toBeNull();
  });

  it("stores once with the draft count on confirm, closes the panel, and announces through the live region", () => {
    const onCommit = vi.fn();
    function Harness() {
      const [meals, setMeals] = useState(3);
      const store = makeStore(meals);
      return (
        <MotionConfig reducedMotion="always">
          <ScheduleSection
            shiftMinutes={0}
            slotTimes={{}}
            mealsPerDay={meals}
            store={store}
            onMealsPerDayChange={(next) => {
              onCommit(next);
              setMeals(next);
            }}
            onShiftChange={() => {}}
            onSlotTimeChange={() => {}}
          />
        </MotionConfig>
      );
    }

    render(<Harness />);
    const group = screen.getByRole("group", { name: "Meals per day" });
    const output = group.querySelector("output");
    expect(output?.getAttribute("aria-live")).toBe("polite");

    fireEvent.click(screen.getByRole("button", { name: "More meals" }));
    fireEvent.click(screen.getByRole("button", { name: "More meals" }));
    const draftAnnouncement = output?.textContent ?? "";
    expect(draftAnnouncement).toContain("5");

    fireEvent.click(screen.getByRole("button", { name: "Change to 5 meals" }));

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(5);
    expect(screen.queryByRole("button", { name: "Change to 5 meals" })).toBeNull();
    // Live region text changed on confirm and announces the saved count.
    expect(output?.textContent).toContain("5");
    expect(output?.textContent).not.toBe(draftAnnouncement);
  });

  it("stores nothing and closes the panel when Keep is pressed or draft returns to saved count", () => {
    const onChange = vi.fn();
    renderSchedule({ mealsPerDay: 3, onMealsPerDayChange: onChange, reducedMotion: true });

    fireEvent.click(screen.getByRole("button", { name: "More meals" }));
    fireEvent.click(screen.getByRole("button", { name: "More meals" }));
    expect(screen.getByRole("button", { name: "Keep 3 meals" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Keep 3 meals" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Change to 5 meals" })).toBeNull();

    // Tap up to 4 and back down to 3: panel closes, nothing stored.
    fireEvent.click(screen.getByRole("button", { name: "More meals" }));
    expect(screen.getByRole("button", { name: "Change to 4 meals" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Change to 4 meals" })).toBeNull();
  });

  it("names the right added meals and times for 3 -> 5, when it applies, and makes no calorie or macro claim", () => {
    renderSchedule({ mealsPerDay: 3, reducedMotion: true });

    fireEvent.click(screen.getByRole("button", { name: "More meals" }));
    fireEvent.click(screen.getByRole("button", { name: "More meals" }));

    const card = screen.getByRole("region", { name: "Meals per day" });
    const text = card.textContent ?? "";

    expect(text).toMatch(/today/i);
    expect(text).toContain("Meal 4");
    expect(text).toContain("4:30 pm");
    expect(text).toContain("Meal 5");
    expect(text).toContain("7:30 pm");
    expect(text).toMatch(/eaten|logged/i);
    expect(text).toMatch(/stay/i);
    expect(text).not.toMatch(/\b(kcal|calori\w*|protein|carbs?|fat|macros?)\b/i);
  });

  it("names the right removed meals and times for 5 -> 3 and says when no coming dishes or edits are affected", async () => {
    loadAcceptedRecipeSelections.mockResolvedValue([]);
    renderSchedule({ mealsPerDay: 5, reducedMotion: true });

    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));
    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));

    const card = screen.getByRole("region", { name: "Meals per day" });
    await waitFor(() => {
      expect(card.textContent).toMatch(/no placed dishes or edits/i);
    });

    const text = card.textContent ?? "";
    expect(text).toContain("Meal 4");
    expect(text).toContain("4:30 pm");
    expect(text).toContain("Meal 5");
    expect(text).toContain("7:30 pm");
    expect(text).not.toMatch(/\b(kcal|calori\w*|protein|carbs?|fat|macros?)\b/i);
  });

  it("names a server placed dish in a removed slot with its day name", async () => {
    // TODAY = 2026-10-05 (Monday); 2026-10-08 is Thursday.
    loadAcceptedRecipeSelections.mockResolvedValue([
      acceptedSelection({
        localDate: "2026-10-08",
        slotId: "meal-4",
        recipeName: "Teriyaki salmon bowl",
      }),
    ]);
    renderSchedule({ mealsPerDay: 5, reducedMotion: true });

    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));
    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));

    const card = screen.getByRole("region", { name: "Meals per day" });
    await waitFor(() => {
      expect(card.textContent).toContain("Teriyaki salmon bowl");
    });

    expect(card.textContent).toContain("Thursday");
    expect(card.textContent).toContain("Meal 4");
    expect(card.textContent).not.toMatch(/no placed dishes or edits/i);
  });

  it("says an eaten meal in a removed slot (today included) stays", async () => {
    const store = makeStore(5, (s) => {
      s.days[TODAY] = {
        date: TODAY,
        eaten: { "meal-4": "2026-10-05T16:35:00.000Z" },
        itemOverrides: {
          "meal-4": {
            baseMealId: null,
            title: "Greek yogurt bowl",
            components: [sampleComponent],
          },
        },
      };
    });
    renderSchedule({ mealsPerDay: 5, store, reducedMotion: true });

    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));
    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));

    const card = screen.getByRole("region", { name: "Meals per day" });
    await waitFor(() => {
      expect(loadAcceptedRecipeSelections).toHaveBeenCalled();
    });

    const text = card.textContent ?? "";
    expect(text).toContain("Today");
    expect(text).toContain("Greek yogurt bowl");
    expect(text).toMatch(/stay/i);
  });

  it("never claims nothing is affected while the accepted-recipes read is pending, and still allows confirm", async () => {
    let resolveRead!: (rows: AcceptedRecipeSelection[]) => void;
    loadAcceptedRecipeSelections.mockImplementation(
      () => new Promise<AcceptedRecipeSelection[]>((resolve) => { resolveRead = resolve; }),
    );
    const onChange = vi.fn();
    renderSchedule({ mealsPerDay: 5, onMealsPerDayChange: onChange, reducedMotion: true });

    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));
    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));

    const card = screen.getByRole("region", { name: "Meals per day" });
    expect(card.textContent).toMatch(/could not be checked yet/i);
    expect(card.textContent).not.toMatch(/no placed dishes or edits|nothing is affected/i);

    const confirm = screen.getByRole("button", { name: "Change to 3 meals" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(3);

    // Resolve the orphaned promise cleanly.
    await act(async () => { resolveRead([]); });
  });

  it("never claims nothing is affected when the accepted-recipes read fails, and still allows confirm offline", async () => {
    loadAcceptedRecipeSelections.mockRejectedValue(new Error("offline"));
    const onChange = vi.fn();
    renderSchedule({ mealsPerDay: 5, onMealsPerDayChange: onChange, reducedMotion: true });

    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));
    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));

    const card = screen.getByRole("region", { name: "Meals per day" });
    await waitFor(() => {
      expect(card.textContent).toMatch(/could not be checked/i);
    });
    expect(card.textContent).not.toMatch(/no placed dishes or edits|nothing is affected/i);

    const confirm = screen.getByRole("button", { name: "Change to 3 meals" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(3);
  });

  it("resets the draft when the saved count changes underneath it (sync) or the account changes", () => {
    const onChange = vi.fn();
    const store3 = makeStore(3);
    const store4 = makeStore(4);
    const { rerender } = render(
      <MotionConfig reducedMotion="always">
        <ScheduleSection
          shiftMinutes={0}
          slotTimes={{}}
          mealsPerDay={3}
          store={store3}
          onMealsPerDayChange={onChange}
          onShiftChange={() => {}}
          onSlotTimeChange={() => {}}
        />
      </MotionConfig>,
    );

    fireEvent.click(screen.getByRole("button", { name: "More meals" }));
    fireEvent.click(screen.getByRole("button", { name: "More meals" }));
    expect(screen.getByRole("button", { name: "Change to 5 meals" })).toBeTruthy();

    // Sync updates saved count from 3 -> 4 underneath the draft.
    rerender(
      <MotionConfig reducedMotion="always">
        <ScheduleSection
          shiftMinutes={0}
          slotTimes={{}}
          mealsPerDay={4}
          store={store4}
          onMealsPerDayChange={onChange}
          onShiftChange={() => {}}
          onSlotTimeChange={() => {}}
        />
      </MotionConfig>,
    );

    expect(screen.queryByRole("button", { name: /Change to/ })).toBeNull();
    const group = screen.getByRole("group", { name: "Meals per day" });
    expect(within(group).getByText("4")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();

    // Open a draft again, then switch accounts (even if saved count stays 4).
    fireEvent.click(screen.getByRole("button", { name: "More meals" }));
    expect(screen.getByRole("button", { name: "Change to 5 meals" })).toBeTruthy();

    act(() => {
      bindAccount("user-other");
    });

    expect(screen.queryByRole("button", { name: /Change to/ })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("enforces the 2 and 6 meal limits on the draft stepper", () => {
    const onChange = vi.fn();
    renderSchedule({ mealsPerDay: 3, onMealsPerDayChange: onChange, reducedMotion: true });

    const less = screen.getByRole("button", { name: "Fewer meals" }) as HTMLButtonElement;
    const more = screen.getByRole("button", { name: "More meals" }) as HTMLButtonElement;

    fireEvent.click(less); // 3 -> 2
    expect(less.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Change to 2 meals" })).toBeTruthy();

    // Step up to 6
    fireEvent.click(more); // 3
    fireEvent.click(more); // 4
    fireEvent.click(more); // 5
    fireEvent.click(more); // 6
    expect(more.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Change to 6 meals" })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps focus on the pressed stepper control and uses >= 44 px tap targets", () => {
    renderSchedule({ mealsPerDay: 3, reducedMotion: true });

    const more = screen.getByRole("button", { name: "More meals" });
    more.focus();
    fireEvent.click(more);
    expect(document.activeElement).toBe(more);

    const less = screen.getByRole("button", { name: "Fewer meals" });
    expect(more.className).toContain("min-h-11");
    expect(less.className).toContain("min-h-11");
    expect(screen.getByRole("button", { name: "Change to 4 meals" }).className).toContain("btn-md");
    expect(screen.getByRole("button", { name: "Keep 3 meals" }).className).toContain("btn-md");
  });

  it.each([
    { saved: 5, tap: "More meals", taps: 1, focused: "More meals" },
    { saved: 6, tap: "Fewer meals", taps: 4, focused: "Fewer meals" },
  ])("keeps focus on a working control when Keep is pressed at the limit (saved $saved)", ({ saved, tap, taps, focused }) => {
    renderSchedule({ mealsPerDay: saved, reducedMotion: true });
    for (let i = 0; i < taps; i += 1) fireEvent.click(screen.getByRole("button", { name: tap }));
    const keep = screen.getByRole("button", { name: `Keep ${saved} meals` });
    keep.focus();
    fireEvent.click(keep);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: focused }));
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(false);
  });
});
