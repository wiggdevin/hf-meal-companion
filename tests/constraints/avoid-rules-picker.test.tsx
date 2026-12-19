// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => ({ calls: [] as { patch: unknown; rev: number }[] }));
vi.mock("@/lib/constraints-client", () => ({
  loadConstraints: vi.fn(async () => null),
  saveConstraints: vi.fn(async (patch: unknown, rev: number) => {
    saved.calls.push({ patch, rev });
    const p = patch as { avoidAllergens?: string[]; bannedCategories?: string[] };
    return { status: "ok" as const, rev: rev + 1, profile: {
      avoid_allergens: p.avoidAllergens ?? [], avoid_food_ref_ids: [],
      banned_categories: p.bannedCategories ?? [], conditions: [], notes: null,
    } };
  }),
}));

import AvoidRules from "@/components/AvoidRules";
import { ALLERGEN_KEYS, ALLERGEN_LABELS, CATEGORY_LABELS } from "@/lib/reference";

const EMPTY = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
let container: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  saved.calls = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); });
const press = (label: string) => {
  const b = [...container.querySelectorAll("button")]
    .find((n) => n.textContent?.trim() === label || n.getAttribute("aria-label") === label);
  expect(b, label).toBeTruthy();
  b?.click();
};
const click = (label: string) => act(async () => { press(label); });

describe("adding the first rule", () => {
  it("opens with nothing preselected, omits retired apple, and saves only the pressed key", async () => {
    await act(async () => { root.render(<AvoidRules initial={EMPTY} />); });
    expect(container.textContent).toContain("No food rules yet");
    await click("Add a rule");
    for (const k of ALLERGEN_KEYS) expect(container.textContent, ALLERGEN_LABELS[k].label).toContain(ALLERGEN_LABELS[k].label);
    expect(container.textContent).not.toContain(ALLERGEN_LABELS.apple.label);
    for (const r of Object.values(CATEGORY_LABELS)) expect(container.textContent, r.label).toContain(r.label);
    expect([...container.querySelectorAll("[aria-pressed='true']")]).toHaveLength(0);
    await click(ALLERGEN_LABELS.shellfish.label);
    expect(saved.calls).toEqual([{ patch: { baseRev: 0, avoidAllergens: ["shellfish"] }, rev: 0 }]);
    const chip = [...container.querySelectorAll("button")].find((n) => n.textContent?.trim() === ALLERGEN_LABELS.shellfish.label);
    expect([chip?.getAttribute("aria-pressed"), container.querySelector("[role='alert']")]).toEqual(["true", null]);
  });

  it("lists the rule afterwards with a control that takes it back off", async () => {
    await act(async () => { root.render(<AvoidRules initial={EMPTY} />); });
    await click("Add a rule");
    await click(CATEGORY_LABELS.onion_garlic.label);
    await click("Done");
    expect(container.textContent).not.toContain("No food rules yet");
    expect(container.textContent).toContain(CATEGORY_LABELS.onion_garlic.help);
    await click(`Remove ${CATEGORY_LABELS.onion_garlic.label}`);
    expect(saved.calls.at(-1)).toEqual({ patch: { baseRev: 1, bannedCategories: [] }, rev: 1 });
    expect(container.textContent).toContain("No food rules yet");
  });
});
