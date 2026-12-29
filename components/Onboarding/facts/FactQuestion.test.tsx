// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FactQuestion } from "./FactQuestion";
import { firstMissingField, firstUnconfirmedField, PlaybackSentence } from "./PlaybackSentence";
import { SexChipRow } from "./SexChipRow";
import { ageFromBirthYear, birthYearFromAge, heightImperial, weightImperial } from "./unit-echo";
import { emptyFacts, PREFER_NOT_TO_SAY_NOTE, type OnboardingFacts } from "./types";
import { TODAY_07, btn, fill, pressed, tap, tid } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

afterEach(cleanup);
const FULL: OnboardingFacts = {
  birthYear: 1992, sex: "female", heightCm: 178, weightKg: 75, goal: "lose_fat",
  confidence: { birthYear: 1, sex: 1, heightCm: 1, weightKg: 1, goal: 1 },
};

describe("facts components", () => {
  it("FactQuestion covers age, under-18, US height/weight, validation, pre-fill, and round-trips", () => {
    const onAge = vi.fn(); render(<FactQuestion field="birthYear" facts={emptyFacts()} today={TODAY_07} onAnswer={onAge} />);
    screen.getByText("How old are you?"); const age = screen.getByLabelText("Age") as HTMLInputElement;
    expect([age.type, age.inputMode, age.value]).toEqual(["text", "numeric", ""]);
    for (const [v, by] of [["34", 1992], ["70", 1956], ["16", 2010]] as const) {
      fill("Age", v); tap("Next"); expect(onAge).toHaveBeenLastCalledWith({ key: "birthYear", value: by });
    }
    fill("Age", "111"); screen.getByRole("alert"); expect(btn("Next").disabled).toBe(true); cleanup();
    for (const typed of ["5 10", "5'10\"", "5ft 10in", "70 in"]) {
      const h = vi.fn(); render(<FactQuestion field="heightCm" facts={emptyFacts()} onAnswer={h} />);
      expect([screen.queryByText(/cm/), (screen.getByLabelText("Height") as HTMLInputElement).type]).toEqual([null, "text"]);
      fill("Height", typed); screen.getByText("5 ft 10 in"); tap("Next");
      expect(h).toHaveBeenCalledWith({ key: "heightCm", value: 177.8 }); cleanup();
    }
    render(<FactQuestion field="heightCm" facts={emptyFacts()} onAnswer={vi.fn()} />);
    fill("Height", "10 foot"); screen.getByRole("alert"); expect(btn("Next").disabled).toBe(true); cleanup();
    const w = vi.fn(); render(<FactQuestion field="weightKg" facts={emptyFacts()} onAnswer={w} />);
    expect(screen.queryByText(/kg/)).toBeNull(); fill("Weight", "165 lbs"); tap("Next");
    expect(w).toHaveBeenCalledWith({ key: "weightKg", value: 74.8 }); cleanup();
    for (const [facts, shown, expected] of [
      [{ weightKg: 75, confidence: { weightKg: 0.6 } }, "165.3", 75],
      [{ weightKg: 72.35, confidence: { weightKg: 1 } }, "159.5", 72.35],
    ] as const) {
      const cb = vi.fn(); render(<FactQuestion field="weightKg" facts={facts} onAnswer={cb} />);
      expect((screen.getByLabelText("Weight") as HTMLInputElement).value).toBe(shown);
      tap("Next"); expect(cb).toHaveBeenCalledWith({ key: "weightKg", value: expected }); cleanup();
    }
    const edit = vi.fn();
    render(<FactQuestion field="weightKg" facts={{ weightKg: 72.35, confidence: { weightKg: 1 } }} onAnswer={edit} />);
    fill("Weight", "160.5"); tap("Next"); expect(edit).toHaveBeenCalledWith({ key: "weightKg", value: 72.8 }); cleanup();
    const hKeep = vi.fn();
    render(<FactQuestion field="heightCm" facts={{ heightCm: 177.3, confidence: { heightCm: 1 } }} onAnswer={hKeep} />);
    tap("Next"); expect(hKeep).toHaveBeenCalledWith({ key: "heightCm", value: 177.3 }); cleanup();
    const aKeep = vi.fn();
    render(<FactQuestion field="birthYear" facts={{ birthYear: 1990, confidence: { birthYear: 1 } }} today={TODAY_07} onAnswer={aKeep} />);
    tap("Next"); expect(aKeep).toHaveBeenCalledWith({ key: "birthYear", value: 1990 });
  });

  it("PlaybackSentence, question order helpers, SexChipRow, and unit-echo", () => {
    expect(render(<PlaybackSentence facts={emptyFacts()} today={TODAY_07} onEdit={vi.fn()} />).container.textContent).toBe(""); cleanup();
    render(<PlaybackSentence facts={{ goal: "gain_muscle", confidence: { goal: 1 } }} today={TODAY_07} onEdit={vi.fn()} />);
    expect(tid("facts-recap").textContent).toBe("You want to build muscle."); cleanup();
    const onEdit = vi.fn(); render(<PlaybackSentence facts={FULL} today={TODAY_07} onEdit={onEdit} />);
    expect([tid("facts-recap").tagName, tid("facts-recap").textContent])
      .toEqual(["P", "You’re 34, female, 5′10″, 165 lb, and want to lose fat."]);
    expect(tid("facts-recap").textContent).not.toMatch(/cm|kg| ,|add this|and now\?|how old\?/);
    tap(/Your height: 5′10″\. Tap to change/); expect(onEdit).toHaveBeenCalledWith("heightCm"); cleanup();
    const onGhost = vi.fn();
    render(<PlaybackSentence facts={{ weightKg: 75, confidence: { weightKg: 0.6 } }} today={TODAY_07} onEdit={onGhost} />);
    const chip = btn(/Your weight: 165 lb\? Tap to confirm/);
    expect([chip.getAttribute("data-chip-kind"), chip.className.includes("min-h-11")]).toEqual(["ghost", true]);
    tap(/Your weight: 165 lb\? Tap to confirm/); expect(onGhost).toHaveBeenCalledWith("weightKg"); cleanup();
    render(<PlaybackSentence facts={{ activity: "moderate", confidence: { activity: 0.6 } }} today={TODAY_07} onEdit={vi.fn()} />);
    expect(tid("facts-recap").textContent).toBe("You’re moderately active?."); cleanup();
    expect([firstUnconfirmedField(emptyFacts()), firstUnconfirmedField({ birthYear: 1992, confidence: { birthYear: 0.6 } }),
      firstUnconfirmedField({ ...FULL, confidence: { ...FULL.confidence, weightKg: 0.6 } }), firstUnconfirmedField(FULL),
      firstMissingField({ birthYear: 1992, confidence: { birthYear: 0.6 } })])
      .toEqual(["birthYear", "birthYear", "weightKg", null, "sex"]);
    const onSelect = vi.fn(); const { rerender } = render(<SexChipRow onSelect={onSelect} />);
    expect(["Female", "Male", "Prefer not to say"].map(pressed)).toEqual(["false", "false", "false"]);
    tap("Prefer not to say"); expect(onSelect).toHaveBeenCalledWith("unspecified");
    rerender(<SexChipRow value="unspecified" onSelect={onSelect} />); screen.getByText(PREFER_NOT_TO_SAY_NOTE);
    rerender(<SexChipRow value="male" onSelect={onSelect} />); expect(screen.queryByText(PREFER_NOT_TO_SAY_NOTE)).toBeNull();
    expect([heightImperial(178), weightImperial(75), birthYearFromAge(34, TODAY_07), ageFromBirthYear(1992, TODAY_07)])
      .toEqual(["5′10″", "165 lb", 1992, 34]);
  });
});
