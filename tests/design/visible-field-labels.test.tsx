/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AddFoodSheet from "@/components/AddFoodSheet";
import CaptureSheet from "@/components/CaptureSheet";
import CatalogSearch from "@/components/CatalogSearch";
import LogFoodSheet from "@/components/LogFoodSheet";
import RecipeFoodSearch from "@/components/RecipeFoodSearch";
import RecipeSheet from "@/components/RecipeSheet";
import OnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import { defaultSettings } from "@/lib/store";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

const noop = () => {};
const expectVisibleLabel = (text: string) =>
  expect(screen.getByText(text, { selector: "label > span, label" }).className.split(/\s+/)).not.toContain("sr-only");
const mealProps = { mine: {}, slot: "meal-1" as const, onAdd: noop, onSomethingElse: noop, onClose: noop, onCapture: noop };

describe("fields identify themselves before focus", () => {
  it.each([
    ["the custom food name, one of AddFoodSheet's labelled fields",
      () => <AddFoodSheet existing={{}} onAdd={noop} onClose={noop} startCustom />, ["Food name"]],
    ["Add food search", () => <AddFoodSheet existing={{}} onAdd={noop} onClose={noop} />, ["Search foods"]],
    ["text capture", () => <CaptureSheet open initialMode="text" onClose={noop} onLogged={noop} onOpenSearch={noop} />,
      ["What you ate"]],
    ["catalog search", () => <CatalogSearch mine={{}} onPick={noop} />, ["Search foods"]],
    ["the meal name and note", () => <LogFoodSheet mode="meal" {...mealProps} />, ["Meal name", "Note"]],
    ["bundled food search", () => <LogFoodSheet mode="food" {...mealProps} />, ["Search foods"]],
    ["recipe food search", () => <RecipeFoodSearch query="" mine={{}} onQuery={noop} onPick={noop} />, ["Search foods"]],
    ["the recipe name", () => <RecipeSheet onClose={noop} onSaved={noop} />, ["Recipe name"]],
  ] as const)("labels %s", (_name, draw, labels) => {
    render(draw());
    for (const label of labels) expectVisibleLabel(label);
  });
  it("keeps disabled onboarding primaries the system primary", () => {
    const first = render(<OnboardingFlow initial={0} initialSettings={defaultSettings()} />);
    expect(screen.getByRole("button", { name: "Next" }).className.split(/\s+/)).toEqual(expect.arrayContaining(["btn", "btn-primary"]));
    first.unmount();
    render(<OnboardingFlow initial={5} initialSettings={defaultSettings()} />);
    const usePlan = screen.getByRole("button", { name: "Use this plan" }) as HTMLButtonElement;
    expect(usePlan.disabled).toBe(true);
    expect(usePlan.className.split(/\s+/)).toEqual(expect.arrayContaining(["btn", "btn-primary"]));
    expect(usePlan.className).not.toContain("bg-white");
  });
});
