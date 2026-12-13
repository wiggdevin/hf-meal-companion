// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HeightField, { CommitWhileTyping } from "@/components/HeightField";
import WeightField from "@/components/WeightField";
import { BodyStep, PlanStep, ageCopy } from "@/components/Onboarding/OnboardingSteps";
import {
  createOnboardingState, missingProfileFields, onboardingReducer,
  type OnboardingAction, type OnboardingState,
} from "@/lib/profile/onboarding-state";
import { defaultSettings } from "@/lib/store";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const BASE = defaultSettings();
const stateAfter = (...actions: OnboardingAction[]): OnboardingState =>
  actions.reduce(onboardingReducer, createOnboardingState(BASE));

function Harness({ initial, spy }: { initial: OnboardingState; spy?: (a: OnboardingAction) => void }) {
  const [state, setState] = useState(initial);
  return <BodyStep state={state} dispatch={(a) => { spy?.(a); setState((s) => onboardingReducer(s, a)); }} />;
}

function pickSex(label: string): void {
  fireEvent.click(screen.getByRole("combobox", { name: "Sex used in formula" }));
  fireEvent.click(screen.getByRole("option", { name: label }));
}

describe("BodyStep sex", () => {
  it("keeps Prefer not to say selected and counts sex as answered", () => {
    const base = stateAfter({ type: "edit_body", key: "birthYear", value: "1990" },
      { type: "edit_body", key: "heightCm", value: "170" }, { type: "edit_weight", value: "65" });
    render(<Harness initial={base} />);
    pickSex("Prefer not to say");
    expect(screen.getByRole("combobox", { name: "Sex used in formula" }).textContent)
      .toContain("Prefer not to say");
    expect(missingProfileFields(stateAfter({ type: "set_sex", value: "unspecified" })))
      .not.toContain("sex");
  });

  it("dispatches set_sex unspecified", () => {
    const spy = vi.fn();
    render(<Harness initial={createOnboardingState(BASE)} spy={spy} />);
    pickSex("Prefer not to say");
    expect(spy).toHaveBeenCalledWith({ type: "set_sex", value: "unspecified" });
  });
});

describe("age copy", () => {
  const today = "2026-06-15";
  it("never claims 18 before the birthday", () => {
    expect(ageCopy("2008", null, today)).toBe("Age today: 17 or 18");
    expect(ageCopy("2008", "2008-09-01", today)).toBe("Age today: 17");
    expect(ageCopy("2008", "2008-03-01", today)).toBe("Age today: 18");
    expect(ageCopy("2008", "2008-06-15", today)).toBe("Age today: 18");
  });
  it("keeps the year count for other ages and hides it for implausible years", () => {
    expect(ageCopy("1996", null, today)).toBe("Age today: 30");
    expect(ageCopy("1800", null, today)).toBeNull();
    expect(ageCopy("", null, today)).toBeNull();
  });
  it("renders in BodyStep using the clock", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 15, 12));
    const state = stateAfter({ type: "edit_body", key: "birthYear", value: "2008" },
      { type: "set_birth_date", value: "2008-09-01" });
    render(<BodyStep state={state} dispatch={() => {}} />);
    expect(screen.getByText("Age today: 17")).toBeTruthy();
  });
});

describe("PlanStep kcal", () => {
  it("sets the calorie figure with KcalText and the display numeral", () => {
    const state = stateAfter({ type: "set_sex", value: "female" },
      { type: "edit_body", key: "birthYear", value: "1994" },
      { type: "edit_body", key: "heightCm", value: "168" }, { type: "edit_weight", value: "62" },
      { type: "set_activity", value: "moderate" }, { type: "set_goal", value: "recomp" });
    const { container } = render(<PlanStep state={state} base={BASE} dispatch={() => {}} />);
    const figure = container.querySelector("strong.numeral.text-numeral-md .kcal");
    expect(figure).not.toBeNull();
    expect(container.textContent).toContain("g protein");
  });
});

/** A parent that stores what the field commits, like onboarding does. */
function EchoHeight({ onChange, unit, extra }: {
  onChange: (v: number | null) => void; unit: "cm" | "ft_in"; extra?: boolean;
}) {
  const [cm, setCm] = useState<number | null>(null);
  return <HeightField valueCm={cm} unit={unit} commitWhileTyping={extra}
    onChange={(v) => { setCm(v); onChange(v); }} onUnitChange={() => {}} />;
}
function EchoWeight({ onChange, unit }: { onChange: (v: number | null) => void; unit: "kg" | "lb" }) {
  const [kg, setKg] = useState<number | null>(null);
  return <WeightField valueKg={kg} unit={unit} commitWhileTyping
    onChange={(v) => { setKg(v); onChange(v); }} onUnitChange={() => {}} />;
}

describe("HeightField live commit", () => {
  const props = { unit: "cm" as const, onUnitChange: () => {} };
  it("buffers until blur by default", () => {
    const onChange = vi.fn();
    render(<HeightField valueCm={null} onChange={onChange} {...props} />);
    fireEvent.change(screen.getByLabelText("Height in centimetres"), { target: { value: "170" } });
    expect(onChange).not.toHaveBeenCalled();
  });
  it("commits a valid keystroke, not an invalid one (prop)", () => {
    const onChange = vi.fn();
    render(<EchoHeight onChange={onChange} unit="cm" extra />);
    const input = screen.getByLabelText("Height in centimetres");
    fireEvent.change(input, { target: { value: "17" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.change(input, { target: { value: "170" } });
    expect(onChange).toHaveBeenLastCalledWith(170);
    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
  it("commits via the context and imperial inputs", () => {
    const onChange = vi.fn();
    render(<CommitWhileTyping.Provider value={true}>
      <EchoHeight unit="ft_in" onChange={onChange} />
    </CommitWhileTyping.Provider>);
    fireEvent.change(screen.getByLabelText("Feet"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Inches"), { target: { value: "10" } });
    expect(onChange).toHaveBeenCalled();
    expect(onChange.mock.lastCall?.[0]).toBeCloseTo(177.8, 1);
  });
  it("an explicit false overrides the context", () => {
    const onChange = vi.fn();
    render(<CommitWhileTyping.Provider value={true}>
      <HeightField valueCm={null} commitWhileTyping={false} onChange={onChange} {...props} />
    </CommitWhileTyping.Provider>);
    fireEvent.change(screen.getByLabelText("Height in centimetres"), { target: { value: "170" } });
    expect(onChange).not.toHaveBeenCalled();
  });
  it("keeps a trailing dot while the parent echoes the value", () => {
    function Echo() {
      const [cm, setCm] = useState<number | null>(null);
      return <HeightField valueCm={cm} onChange={setCm} commitWhileTyping {...props} />;
    }
    render(<Echo />);
    const input = screen.getByLabelText("Height in centimetres") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "170." } });
    expect(input.value).toBe("170.");
  });
  it("invalidates a previously valid height when edited out of range while keeping typed text and alert", () => {
    const onChange = vi.fn();
    render(<EchoHeight onChange={onChange} unit="cm" extra />);
    const input = screen.getByLabelText("Height in centimetres") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "170" } });
    expect(onChange).toHaveBeenLastCalledWith(170);
    fireEvent.change(input, { target: { value: "1700" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(input.value).toBe("1700");
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.change(input, { target: { value: "175" } });
    expect(onChange).toHaveBeenLastCalledWith(175);
  });
  it("invalidates a previously valid imperial height when edited out of range", () => {
    const onChange = vi.fn();
    render(<EchoHeight onChange={onChange} unit="ft_in" extra />);
    const ft = screen.getByLabelText("Feet") as HTMLInputElement;
    const inches = screen.getByLabelText("Inches") as HTMLInputElement;
    fireEvent.change(ft, { target: { value: "5" } });
    fireEvent.change(inches, { target: { value: "10" } });
    expect(onChange.mock.lastCall?.[0]).toBeCloseTo(177.8, 1);
    fireEvent.change(inches, { target: { value: "15" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(inches.value).toBe("15");
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});

describe("WeightField live commit", () => {
  const props = { unit: "kg" as const, onUnitChange: () => {} };
  it("buffers until blur by default", () => {
    const onChange = vi.fn();
    render(<WeightField valueKg={null} onChange={onChange} {...props} />);
    fireEvent.change(screen.getByLabelText("Weight in kilograms"), { target: { value: "70" } });
    expect(onChange).not.toHaveBeenCalled();
  });
  it("commits valid, not invalid, by prop and by context", () => {
    const onChange = vi.fn();
    const { unmount } = render(<EchoWeight onChange={onChange} unit="kg" />);
    const input = screen.getByLabelText("Weight in kilograms");
    fireEvent.change(input, { target: { value: "7" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "70" } });
    expect(onChange).toHaveBeenLastCalledWith(70);
    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    unmount();
    const viaContext = vi.fn();
    render(<CommitWhileTyping.Provider value={true}>
      <WeightField valueKg={null} unit="lb" onChange={viaContext} onUnitChange={() => {}} />
    </CommitWhileTyping.Provider>);
    fireEvent.change(screen.getByLabelText("Weight in pounds"), { target: { value: "150" } });
    expect(viaContext.mock.lastCall?.[0]).toBeCloseTo(68.039, 2);
  });
  it("keeps the typed decimal in BodyStep while state echoes lb", () => {
    render(<Harness initial={createOnboardingState(BASE)} />);
    const input = screen.getByLabelText("Weight in pounds") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "150." } });
    expect(input.value).toBe("150.");
  });
  it("invalidates a previously valid weight when edited out of range while keeping typed text and alert", () => {
    const onChange = vi.fn();
    render(<EchoWeight onChange={onChange} unit="kg" />);
    const input = screen.getByLabelText("Weight in kilograms") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "70" } });
    expect(onChange).toHaveBeenLastCalledWith(70);
    fireEvent.change(input, { target: { value: "700" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(input.value).toBe("700");
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.change(input, { target: { value: "72" } });
    expect(onChange).toHaveBeenLastCalledWith(72);
  });
});
