// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HeightField from "@/components/HeightField";
import WeightField from "@/components/WeightField";

afterEach(cleanup);
const expectWellInput = (el: HTMLElement) => {
  expect(el.className).toContain("well");
  expect(el.className).toContain("placeholder:text-muted");
  expect(el.getAttribute("placeholder")).not.toBe("");
};

describe("HeightField", () => {
  it("converts display on unit change, commits valid ft/in on blur, and guards invalid/partial edits", () => {
    const onChange = vi.fn(), onUnitChange = vi.fn();
    const view = render(<HeightField valueCm={165.1} unit="ft_in" onChange={onChange} onUnitChange={onUnitChange} />);
    expect((screen.getByLabelText("Feet") as HTMLInputElement).value).toBe("5");
    expect((screen.getByLabelText("Inches") as HTMLInputElement).value).toBe("5");
    fireEvent.click(screen.getByRole("button", { name: "Centimetres" }));
    expect(onUnitChange).toHaveBeenCalledWith("cm"); expect(onChange).not.toHaveBeenCalled();
    view.rerender(<HeightField valueCm={165.1} unit="cm" onChange={onChange} onUnitChange={onUnitChange} />);
    expect((screen.getByLabelText("Height in centimetres") as HTMLInputElement).value).toBe("165.1");

    view.rerender(<HeightField valueCm={165.1} unit="ft_in" onChange={onChange} onUnitChange={onUnitChange} />);
    const inches = screen.getByLabelText("Inches");
    fireEvent.change(inches, { target: { value: "12" } });
    expect((inches as HTMLInputElement).value).toBe("12");
    expect(screen.getByRole("alert").textContent).toContain("0 to 11");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(inches, { target: { value: "6" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(inches);
    expect(onChange).toHaveBeenLastCalledWith(167.6);
    onChange.mockClear();

    fireEvent.change(screen.getByLabelText("Feet"), { target: { value: "6" } });
    expect((screen.getByLabelText("Inches") as HTMLInputElement).value).toBe("6");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses numeric well inputs, placeholders, and 44px targets in both units", () => {
    const view = render(<HeightField valueCm={null} unit="ft_in" onChange={() => {}} onUnitChange={() => {}} />);
    expect(screen.getByText("Height")).toBeTruthy();
    for (const label of ["Feet", "Inches"]) {
      const input = screen.getByLabelText(label);
      expect(input.getAttribute("inputmode")).toBe("numeric");
      expectWellInput(input);
    }
    expect(screen.getByRole("button", { name: "Feet and inches" }).className).toContain("min-h-11");
    expect(screen.getByRole("button", { name: "Centimetres" }).className).toContain("min-h-11");
    view.rerender(<HeightField valueCm={null} unit="cm" onChange={() => {}} onUnitChange={() => {}} />);
    expectWellInput(screen.getByLabelText("Height in centimetres"));
  });
});

describe("WeightField", () => {
  it("buffers edits/clears until blur, toggles display without mutating kg, and validates in active unit", () => {
    const onChange = vi.fn(), onUnitChange = vi.fn();
    const view = render(<WeightField valueKg={null} unit="lb" onChange={onChange} onUnitChange={onUnitChange} />);
    const input = screen.getByLabelText("Weight in pounds");
    fireEvent.change(input, { target: { value: "15" } });
    fireEvent.change(input, { target: { value: "150" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(input); expect(onChange).toHaveBeenLastCalledWith(68.039);
    fireEvent.change(input, { target: { value: "" } }); expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.blur(input); expect(onChange).toHaveBeenLastCalledWith(null);

    onChange.mockClear();
    view.rerender(<WeightField valueKg={60} unit="lb" onChange={onChange} onUnitChange={onUnitChange} />);
    expectWellInput(screen.getByLabelText("Weight in pounds"));
    expect((screen.getByLabelText("Weight in pounds") as HTMLInputElement).value).toBe("132.3");
    fireEvent.click(screen.getByRole("button", { name: "Kilograms" }));
    expect(onUnitChange).toHaveBeenCalledWith("kg"); expect(onChange).not.toHaveBeenCalled();
    view.rerender(<WeightField valueKg={60} unit="kg" onChange={onChange} onUnitChange={onUnitChange} />);
    expect((screen.getByLabelText("Weight in kilograms") as HTMLInputElement).value).toBe("60");
    view.rerender(<WeightField valueKg={60} unit="lb" onChange={onChange} onUnitChange={onUnitChange} />);
    fireEvent.change(screen.getByLabelText("Weight in pounds"), { target: { value: "10" } });
    expect(screen.getByRole("alert").textContent).toContain("44 to 882 lb");
    expect(screen.getByRole("alert").textContent).not.toContain("kg");
  });
});
