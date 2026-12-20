// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HeightField, { CommitWhileTyping } from "@/components/HeightField";
import WeightField from "@/components/WeightField";
import { BodyStep, PlanStep, ageCopy } from "@/components/Onboarding/OnboardingSteps";
import {
  createOnboardingState, missingProfileFields, onboardingReducer, type OnboardingAction, type OnboardingState,
} from "@/lib/profile/onboarding-state";
import { defaultSettings } from "@/lib/store";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const BASE = defaultSettings();
const stateAfter = (...actions: OnboardingAction[]) => actions.reduce(onboardingReducer, createOnboardingState(BASE));
const inputEl = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => { const el = inputEl(label); fireEvent.change(el, { target: { value } }); return el; };

function Harness({ initial, spy }: { initial: OnboardingState; spy?: (a: OnboardingAction) => void }) {
  const [state, setState] = useState(initial);
  return <BodyStep state={state} dispatch={(a) => { spy?.(a); setState((s) => onboardingReducer(s, a)); }} />;
}
function EchoHeight({ onChange, unit, live }: { onChange: (v: number | null) => void; unit: "cm" | "ft_in"; live?: boolean }) {
  const [cm, setCm] = useState<number | null>(null);
  return <HeightField valueCm={cm} unit={unit} commitWhileTyping={live}
    onChange={(v) => { setCm(v); onChange(v); }} onUnitChange={() => {}} />;
}
function EchoWeight({ onChange, unit }: { onChange: (v: number | null) => void; unit: "kg" | "lb" }) {
  const [kg, setKg] = useState<number | null>(null);
  return <WeightField valueKg={kg} unit={unit} commitWhileTyping
    onChange={(v) => { setKg(v); onChange(v); }} onUnitChange={() => {}} />;
}

describe("BodyStep sex, age copy, and PlanStep kcal", () => {
  it("supports 'Prefer not to say', renders clock-based ageCopy, and uses KcalText numeral", () => {
    const spy = vi.fn();
    let v = render(<Harness initial={stateAfter(
      { type: "edit_body", key: "birthYear", value: "1990" },
      { type: "edit_body", key: "heightCm", value: "170" }, { type: "edit_weight", value: "65" },
    )} spy={spy} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Sex used in formula" }));
    fireEvent.click(screen.getByRole("option", { name: "Prefer not to say" }));
    expect(screen.getByRole("combobox", { name: "Sex used in formula" }).textContent).toContain("Prefer not to say");
    expect(spy).toHaveBeenCalledWith({ type: "set_sex", value: "unspecified" });
    expect(missingProfileFields(stateAfter({ type: "set_sex", value: "unspecified" }))).not.toContain("sex");
    v.unmount();

    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 5, 15, 12));
    v = render(<BodyStep state={stateAfter({ type: "edit_body", key: "birthYear", value: "2008" },
      { type: "set_birth_date", value: "2008-09-01" })} dispatch={() => {}} />);
    expect(screen.getByText("Age today: 17")).toBeTruthy(); v.unmount();

    const { container } = render(<PlanStep base={BASE} dispatch={() => {}} state={stateAfter(
      { type: "set_sex", value: "female" }, { type: "edit_body", key: "birthYear", value: "1994" },
      { type: "edit_body", key: "heightCm", value: "168" }, { type: "edit_weight", value: "62" },
      { type: "set_activity", value: "moderate" }, { type: "set_goal", value: "recomp" },
    )} />);
    expect(container.querySelector("strong.numeral.text-numeral-md .kcal")).not.toBeNull();
    expect(container.textContent).toContain("g protein");
  });

  it.each([
    ["2008", null, "Age today: 17 or 18"], ["2008", "2008-09-01", "Age today: 17"],
    ["2008", "2008-03-01", "Age today: 18"], ["2008", "2008-06-15", "Age today: 18"],
    ["1996", null, "Age today: 30"], ["1800", null, null], ["", null, null],
  ] as const)("ageCopy(%j, %j) -> %j", (year, dob, out) => { expect(ageCopy(year, dob, "2026-06-15")).toBe(out); });
});

describe("HeightField & WeightField live commit", () => {
  it("buffers by default, respects explicit false over context, keeps trailing dot, and invalidates out-of-range edits", () => {
    const onH = vi.fn();
    let v = render(<HeightField valueCm={null} unit="cm" onChange={onH} onUnitChange={() => {}} />);
    type("Height in centimetres", "170"); expect(onH).not.toHaveBeenCalled(); v.unmount();
    v = render(<CommitWhileTyping.Provider value={true}>
      <HeightField valueCm={null} unit="cm" commitWhileTyping={false} onChange={onH} onUnitChange={() => {}} />
    </CommitWhileTyping.Provider>);
    type("Height in centimetres", "170"); expect(onH).not.toHaveBeenCalled(); v.unmount();
    v = render(<CommitWhileTyping.Provider value={true}><EchoHeight unit="ft_in" onChange={onH} /></CommitWhileTyping.Provider>);
    type("Feet", "5"); type("Inches", "10"); expect(onH.mock.lastCall?.[0]).toBeCloseTo(177.8, 1); v.unmount();

    onH.mockClear(); v = render(<EchoHeight onChange={onH} unit="cm" live />);
    type("Height in centimetres", "17"); expect(onH).not.toHaveBeenCalled(); expect(screen.getByRole("alert")).toBeTruthy();
    type("Height in centimetres", "170"); expect(onH).toHaveBeenLastCalledWith(170);
    expect(type("Height in centimetres", "170.").value).toBe("170.");
    expect(type("Height in centimetres", "1700").value).toBe("1700");
    expect(onH).toHaveBeenLastCalledWith(null); expect(screen.getByRole("alert")).toBeTruthy();
    type("Height in centimetres", "175"); expect(onH).toHaveBeenLastCalledWith(175);
    type("Height in centimetres", ""); expect(onH).toHaveBeenLastCalledWith(null); v.unmount();

    onH.mockClear(); v = render(<EchoHeight onChange={onH} unit="ft_in" live />);
    type("Feet", "5"); type("Inches", "10"); expect(onH.mock.lastCall?.[0]).toBeCloseTo(177.8, 1);
    expect(type("Inches", "15").value).toBe("15");
    expect(onH).toHaveBeenLastCalledWith(null); expect(screen.getByRole("alert")).toBeTruthy(); v.unmount();

    const onW = vi.fn();
    v = render(<WeightField valueKg={null} unit="kg" onChange={onW} onUnitChange={() => {}} />);
    type("Weight in kilograms", "70"); expect(onW).not.toHaveBeenCalled(); v.unmount();
    v = render(<EchoWeight onChange={onW} unit="kg" />);
    type("Weight in kilograms", "7"); expect(onW).not.toHaveBeenCalled();
    type("Weight in kilograms", "70"); expect(onW).toHaveBeenLastCalledWith(70);
    expect(type("Weight in kilograms", "700").value).toBe("700");
    expect(onW).toHaveBeenLastCalledWith(null); expect(screen.getByRole("alert")).toBeTruthy();
    type("Weight in kilograms", "72"); expect(onW).toHaveBeenLastCalledWith(72);
    type("Weight in kilograms", ""); expect(onW).toHaveBeenLastCalledWith(null); v.unmount();

    const viaCtx = vi.fn();
    v = render(<CommitWhileTyping.Provider value={true}>
      <WeightField valueKg={null} unit="lb" onChange={viaCtx} onUnitChange={() => {}} />
    </CommitWhileTyping.Provider>);
    type("Weight in pounds", "150"); expect(viaCtx.mock.lastCall?.[0]).toBeCloseTo(68.039, 2); v.unmount();
    render(<Harness initial={createOnboardingState(BASE)} />);
    expect(type("Weight in pounds", "150.").value).toBe("150.");
  });
});
