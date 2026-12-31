// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import WeekBeat from "./WeekBeat";
import SafetyRound from "./SafetyRound";
import PaceBeat from "./PaceBeat";
import YourDayBeat from "./YourDayBeat";
import MinorStop from "./MinorStop";
import { paceChoices, type PaceChoices } from "@/lib/profile/pace";
import { TODAY_08, btn, fill, pressed, qTid, tap, tid } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const editor = vi.hoisted(() => ({ report: null as null | ((s: { pending: boolean; error: string | null }) => void) }));
vi.mock("@/components/Onboarding/DietaryProfilePicker", () => ({
  default: ({ onWriteState }: { onWriteState?: (s: { pending: boolean; error: string | null }) => void }) => {
    editor.report = onWriteState ?? null; return <div data-testid="rule-editor" />;
  },
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const paceFor = (sex: "female" | "male", age: number, heightCm: number, weightLb: number): PaceChoices =>
  paceChoices({ profile: { sex, birthYear: 2026 - age, heightCm, weightKg: weightLb / 2.2046226218,
    activityLevel: "sedentary", goal: "lose_fat" }, today: TODAY_08, trainingDays: 0 });
const openEditor = () => { tap("Food allergy"); tap("Add food rules"); };
const renderPace = (pace: PaceChoices, currentLb: number, heightCm: number, insulin = false, onDone = vi.fn()) => {
  render(<PaceBeat pace={pace as never} goal="lose_fat" currentLb={currentLb} heightCm={heightCm}
    today="2026-10-08" insulin={insulin} initialBp={null} initialGoalLb={null} onDone={onDone} />);
  return onDone;
};

describe("question-set beats", () => {
  it("WeekBeat infers/overrides activity and skips with sedentary default", () => {
    const onDone = vi.fn(); render(<WeekBeat initial={null} onDone={onDone} />);
    expect(qTid("activity-chip")).toBeNull();
    for (const d of ["Mon", "Wed", "Fri"]) tap(d);
    fireEvent.click(screen.getByRole("radio", { name: "Mostly sitting" }));
    expect(tid("activity-chip").textContent).toMatch(/Activity: Light/); tap("Change activity");
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Activity level" })).getByRole("radio", { name: "Moderate" }));
    tap("Next"); expect(onDone).toHaveBeenCalledWith({ trainingWeekdays: [1, 3, 5], noWorkouts: false,
      dailyMovement: "mostly_sitting", activityOverride: "moderate", skipped: false }); cleanup();
    const d2 = vi.fn(); render(<WeekBeat initial={null} onDone={d2} />);
    expect(btn("Next").disabled).toBe(true); tap("Skip this");
    expect(d2).toHaveBeenCalledWith(expect.objectContaining({ skipped: true, trainingWeekdays: [] }));
  });

  it("SafetyRound handles None, rulesEdited, write locks/errors, pregnancy, medicine, and condition", () => {
    const d1 = vi.fn(); render(<SafetyRound initial={null} onDone={d1} />); tap("No, none of these");
    expect(d1).toHaveBeenCalledWith({ picks: [], pregnancy: null, medicines: [], conditionText: "", rulesEdited: false }); cleanup();
    const d2 = vi.fn(); render(<SafetyRound initial={null} onDone={d2} />);
    openEditor(); tap("Food allergy"); tap("No, none of these");
    expect(d2).toHaveBeenCalledWith(expect.objectContaining({ picks: [], rulesEdited: true })); cleanup();
    const d3 = vi.fn(); render(<SafetyRound initial={null} onDone={d3} />); openEditor();
    const chips = () => within(screen.getByRole("group", { name: "Applies to me" })).getAllByRole("button");
    act(() => editor.report?.({ pending: true, error: null }));
    expect([btn("Saving your rule…").disabled, btn("No, none of these").disabled]).toEqual([true, true]);
    for (const c of chips()) expect(c.hasAttribute("disabled")).toBe(true);
    tap("Saving your rule…"); expect(d3).not.toHaveBeenCalled();
    act(() => editor.report?.({ pending: false, error: "Couldn’t save this rule. Check your connection and try again." }));
    screen.getByText(/Couldn’t save this rule/); expect(btn("Continue").disabled).toBe(false);
    for (const c of chips()) expect(c.hasAttribute("disabled")).toBe(false); cleanup();
    const d4 = vi.fn(); render(<SafetyRound initial={null} onDone={d4} />);
    tap("Pregnant or breastfeeding"); expect(btn("Continue").disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Pregnant" }));
    screen.getByText(/Your clinician's advice comes first/); tap("Continue");
    expect(d4).toHaveBeenCalledWith(expect.objectContaining({ picks: ["pregnancy"], pregnancy: "pregnant" })); cleanup();
    const d5 = vi.fn(); render(<SafetyRound initial={null} onDone={d5} />);
    tap("Medicine that affects food"); tap(/GLP-1 \(like Ozempic/);
    screen.getByText(/does not change doses or timing/); tap("Add food rules"); tid("rule-editor"); tap("Continue");
    expect(d5).toHaveBeenCalledWith(expect.objectContaining({ medicines: ["glp1"], rulesEdited: true })); cleanup();
    const d6 = vi.fn(); render(<SafetyRound initial={null} onDone={d6} />);
    tap("A health condition"); fill(/Want to name it/, "kidney disease");
    screen.getByText(/doesn’t change your plan for health conditions yet/); tap("Continue");
    expect(d6).toHaveBeenCalledWith(expect.objectContaining({ conditionText: "kidney disease" }));
  });

  it("PaceBeat renders clamped lb/wk chips, goal date guard, insulin Gentle, and minimum hold", () => {
    const steady = paceFor("male", 40, 177.8, 200);
    if (steady.kind !== "choices") throw new Error("expected choices");
    const onDone = renderPace(steady, 200, 177.8);
    const chips = within(screen.getByRole("radiogroup", { name: "Pace" })).getAllByRole("radio");
    expect(chips.length).toBeGreaterThanOrEqual(1); expect(chips.length).toBeLessThanOrEqual(3);
    for (const c of chips) expect(c.textContent).toMatch(/lb a week/);
    expect(chips.find((c) => c.getAttribute("aria-checked") === "true")?.textContent).toMatch(/^Steady/);
    tap("Use Steady"); expect(onDone).toHaveBeenCalledWith({ bp: -50, goalWeightLb: null });
    fill(/goal weight/, "185"); screen.getByText(/you’d reach 185 lb about [A-Z][a-z]+ 20\d\d\./);
    fill(/goal weight/, "220"); expect(screen.queryByText(/you’d reach/)).toBeNull();
    screen.getByText(/That goal is above your weight now/); cleanup();
    renderPace(steady, 200, 177.8, true);
    expect(screen.getByRole("radio", { name: /^Gentle/ }).getAttribute("aria-checked")).toBe("true");
    screen.getByText(/check with your clinician before eating less/); cleanup();
    const min = paceFor("female", 60, 152.4, 100); expect(min.kind).toBe("minimum");
    if (min.kind !== "minimum") return;
    const dMin = renderPace(min, 100, 152.4);
    expect([screen.queryByRole("radiogroup", { name: "Pace" }), screen.queryByLabelText(/goal weight/)]).toEqual([null, null]);
    screen.getByText(/stays at your nutrition minimum/); tap("Next");
    expect(dMin).toHaveBeenCalledWith({ bp: min.storeBp, goalWeightLb: null });
  });

  it("YourDayBeat accepts defaults or shifts times/US chip; MinorStop offers browse", () => {
    const d1 = vi.fn(); render(<YourDayBeat derivedCount={3} initial={null} onDone={d1} />);
    screen.getByText("3 meals: 8:00 AM, 12:30 PM, 6:30 PM. Looks right?");
    expect(pressed("I’m in the U.S.")).toBe("true"); tap("Looks right");
    expect(d1).toHaveBeenCalledWith({ mealsPerDay: null, firstMealTime: null, inUs: true }); cleanup();
    const d2 = vi.fn(); render(<YourDayBeat derivedCount={3} initial={null} onDone={d2} />);
    fireEvent.click(screen.getByRole("radio", { name: "4" })); fireEvent.click(screen.getByRole("radio", { name: "7:30 AM" }));
    screen.getByText("4 meals: 7:30 AM, 11:00 AM, 2:30 PM, 6:00 PM. Looks right?");
    screen.getByText(/suggest foods people here eat/);
    tap("I’m in the U.S."); screen.getByText(/Until then, food ideas start from what people in the U.S. eat/); tap("Looks right");
    expect(d2).toHaveBeenCalledWith({ mealsPerDay: 4, firstMealTime: "07:30", inUs: false }); cleanup();
    const onBrowse = vi.fn(); render(<MinorStop onBrowse={onBrowse} onChangeAge={vi.fn()} />);
    screen.getByText(/plans are built for adults 18 and over/); tap("Look around"); expect(onBrowse).toHaveBeenCalledTimes(1);
  });
});
