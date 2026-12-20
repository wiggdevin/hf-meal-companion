/** Static markup checks for unmeasured, pending, stale, unsaved, lost, and measured LoggedExtraCard copy. */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LoggedExtraCard, macroLine } from "@/components/LoggedExtras";
import type { LoggedFood } from "@/lib/types";
import { AT_ISO, ENTRY_ID, ZERO_MACROS, makeItem } from "./_fixtures";

const UNMEASURED: LoggedFood = {
  id: ENTRY_ID, foodId: "catalog:910", name: "Rice", portionLabel: "1 g", qty: 1, grams: 180,
  macros: ZERO_MACROS, at: AT_ISO,
  items: [makeItem({ grams: 180, foodId: "catalog:910", portionLabel: "1 g", macros: ZERO_MACROS })],
};
const MEASURED_MACROS = { kcal: 234, protein: 4.9, carbs: 50, fat: 0.5 };
const MEASURED: LoggedFood = {
  ...UNMEASURED, macros: MEASURED_MACROS,
  items: [{ ...UNMEASURED.items![0], snapshot: { energy_kcal: { amount: 234, unit: "kcal" } } as never, macros: MEASURED_MACROS }],
};

describe("macroLine", () => {
  it("says the numbers are still coming rather than printing zeros", () => {
    const line = macroLine(UNMEASURED, ZERO_MACROS, false, true);
    expect(line).not.toMatch(/\b0 kcal\b/);
    expect(line).toContain("kcal pending");
  });

  it("uses no em dash, so it reads aloud as words", () => {
    expect(macroLine(UNMEASURED, ZERO_MACROS, false, true)).not.toContain("—");
  });

  it("keeps the real numbers once the snapshot has landed", () => {
    const line = macroLine(MEASURED, MEASURED.macros, true, false);
    expect(line).toContain("234 kcal");
    expect(line).not.toContain("pending");
  });

  it("prints an entry she logged by hand, which never had items, as it always did", () => {
    const byHand = { ...UNMEASURED, items: undefined, macros: { kcal: 120, protein: 2, carbs: 25, fat: 1 } };
    const line = macroLine(byHand, byHand.macros, false, false);
    expect(line).toContain("120 kcal");
    expect(line).not.toContain("pending");
  });

  it("keeps saying pending after the mark clears, if the numbers never arrived", () => {
    expect(macroLine(UNMEASURED, ZERO_MACROS, false, false)).toContain("kcal pending");
  });
});

describe("the card itself", () => {
  const render = (entry: LoggedFood, props: Partial<Parameters<typeof LoggedExtraCard>[0]> = {}) =>
    renderToStaticMarkup(<LoggedExtraCard entry={entry} pending={false} onOpen={() => {}} {...props} />);

  it("never shows a zero calorie figure while it is still pending", () => {
    const html = render(UNMEASURED, { pending: true });
    expect(html).not.toMatch(/\b0 kcal\b/);
    expect(html).toContain("kcal pending");
  });

  it("still carries the not-synced mark, so the two read as one state", () => {
    expect(render(UNMEASURED, { pending: true })).toContain("Not synced yet");
  });

  it.each([
    ["stale", { stale: true }, "Logged. Details are still catching up.", "Not synced yet"],
    ["unsaved", { stale: true, unsaved: true }, "Not saved yet. Tap to try again.", "Logged. Details are still catching up."],
    ["lost", { stale: true, lost: true }, "Not saved. Log it again.", "Tap to try again"],
    ["measured", {}, '<span class="kcal font-semibold tabular-nums">234</span> kcal', "pending"],
  ] as const)("renders the %s state copy", (_label, props, has, lacks) => {
    const html = render(MEASURED, props);
    expect(html).toContain(has);
    expect(html).not.toContain(lacks);
  });
});
