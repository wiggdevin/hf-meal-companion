// @vitest-environment jsdom
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const constraints = vi.hoisted(() => ({
  load: vi.fn(async () => null as { profile: unknown; rev: number } | null),
  save: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ status: "error" as const, message: "Could not save." })),
}));
vi.mock("@/lib/constraints-client", () => ({ loadConstraints: constraints.load, saveConstraints: constraints.save }));

import AvoidRules, { isRuleListEmpty } from "./AvoidRules";
import type { Profile } from "@/lib/constraints-client";
import { ALLERGEN_LABELS, CATEGORY_LABELS } from "@/lib/reference";
import { mountRoot } from "@/tests/helpers/coloc/components/_helpers-a";

const EMPTY: Profile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
const POPULATED: Profile = {
  ...EMPTY, avoid_allergens: ["gluten", "soy"], banned_categories: ["simple_sugars"], conditions: ["ulcerative colitis"],
};
const ctrl = (html: string, label: string) => {
  const at = html.includes(`aria-label="${label}"`) ? html.indexOf(`aria-label="${label}"`) : html.indexOf(`>${label}<`);
  expect(at, label).toBeGreaterThan(-1);
  return html.slice(html.lastIndexOf("<button", at), html.indexOf(">", at) + 1);
};

describe("AvoidRules static states and hierarchy", () => {
  it("renders empty, populated (unlocked) and checking states accurately", () => {
    const empty = renderToStaticMarkup(<AvoidRules initial={EMPTY} />);
    expect([isRuleListEmpty(EMPTY), empty.includes("No food rules yet"), ctrl(empty, "Add a rule").includes("btn-md")])
      .toEqual([true, true, true]);
    for (const k of Object.keys(ALLERGEN_LABELS)) expect(empty, k).not.toContain(`Remove ${ALLERGEN_LABELS[k].label}`);
    for (const [k, r] of Object.entries(CATEGORY_LABELS)) expect(empty, k).not.toContain(`Remove ${r.label}`);
    for (const s of ["Allergens</h2>", "Off the plan</h2>"]) expect(empty).not.toContain(s);

    const pop = renderToStaticMarkup(<AvoidRules initial={POPULATED} />);
    expect(isRuleListEmpty(POPULATED)).toBe(false);
    for (const s of [ALLERGEN_LABELS.gluten.label, ALLERGEN_LABELS.gluten.help, ALLERGEN_LABELS.soy.label,
      ALLERGEN_LABELS.soy.help, CATEGORY_LABELS.simple_sugars.label, CATEGORY_LABELS.simple_sugars.help, "ulcerative colitis"]) {
      expect(pop).toContain(s);
    }
    for (const s of [ALLERGEN_LABELS.dairy.help, CATEGORY_LABELS.onion_garlic.help,
      "Needs a connection to change.", "Could not load your rules."]) expect(pop).not.toContain(s);
    expect([ctrl(pop, "Remove Gluten").includes('disabled=""'), ctrl(pop, "Remove Simple sugars").includes('disabled=""'),
      ctrl(pop, "Remove Gluten").includes("min-h-11")]).toEqual([false, false, true]);

    const cold = renderToStaticMarkup(<AvoidRules />);
    expect([isRuleListEmpty(null), cold.includes("No food rules yet"), cold.includes("Checking your rules…"),
      ctrl(cold, "Add a rule").includes('disabled=""')]).toEqual([true, false, true, true]);
  });

  it.each([["before profile arrives", undefined], ["with no rules", EMPTY], ["with rules", POPULATED]] as const)(
    "renders avoid list first %s", (_s, initial) => {
      const markup = renderToStaticMarkup(<AvoidRules initial={initial}><section data-avoid-list="" /></AvoidRules>);
      const at = markup.indexOf('<section data-avoid-list="">');
      expect(at).toBeGreaterThan(-1);
      for (const later of ["Food rules", "Add a rule", "Allergens", "Custom rules", "Conditions"]) {
        const next = markup.indexOf(later);
        if (next > -1) expect(at, later).toBeLessThan(next);
      }
    });
});

describe("AvoidRules interactions", () => {
  const RULES: Profile = { ...EMPTY, conditions: ["ulcerative colitis"] };
  const OLIVE = { id: "11111111-1111-4111-8111-111111111111", kind: "ingredient" as const, text: "extra virgin olive oil" };
  let mounted: ReturnType<typeof mountRoot>;
  const byLabel = (l: string) => mounted.container.querySelector<HTMLElement>(`[aria-label="${l}"]`)!;
  const press = async (text: string) => {
    const node = [...mounted.container.querySelectorAll("button")].find((n) => n.textContent?.trim() === text)!;
    expect(node, text).toBeTruthy();
    await act(async () => { node.click(); });
  };
  const type = (el: HTMLElement, v: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  beforeEach(() => {
    constraints.load.mockReset();
    constraints.save.mockReset().mockImplementation(async (...args: unknown[]) => {
      const p = args[0] as { customRules?: unknown; conditions?: string[] };
      return { status: "ok", rev: 2, profile: { ...RULES,
        ...(p.customRules ? { custom_rules: p.customRules } : {}), ...(p.conditions ? { conditions: p.conditions } : {}) } };
    });
    mounted = mountRoot();
  });
  afterEach(() => mounted.unmount());

  it("shows failed load and retries, and isolates Conditions feedback", async () => {
    constraints.load.mockResolvedValueOnce(null);
    await mounted.render(<AvoidRules />);
    const raw = mounted.container.textContent ?? "";
    expect([raw.includes("Could not load your rules."), raw.includes("Checking your rules…"), raw.includes("No food rules yet")])
      .toEqual([true, false, false]);
    constraints.load.mockResolvedValueOnce({ profile: { ...EMPTY, avoid_allergens: ["soy"] }, rev: 3 });
    await press("Retry");
    expect(constraints.load).toHaveBeenCalledTimes(2);
    expect(mounted.container.textContent).not.toContain("Could not load your rules.");
    expect(mounted.container.textContent).toContain(ALLERGEN_LABELS.soy.label);

    await mounted.unmount(); mounted = mountRoot();
    await mounted.render(<AvoidRules initial={RULES} />);
    await type(byLabel("Custom food rule"), "garlic"); await press("Add rule");
    expect(constraints.save).toHaveBeenCalledTimes(1);
    expect(mounted.container.textContent).toContain("garlic");
    expect([byLabel("Save conditions").getAttribute("data-feedback-state"), byLabel("Save conditions").getAttribute("aria-busy")])
      .toEqual([null, null]);
    await type(byLabel("Conditions, separated by commas"), "ulcerative colitis, reflux");
    await act(async () => { byLabel("Save conditions").click(); });
    expect(constraints.save.mock.calls[1][0]).toMatchObject({ conditions: ["ulcerative colitis", "reflux"] });
    expect(byLabel("Save conditions").getAttribute("data-feedback-state")).toBe("success");
  });

  it("enforces literal-name guard, allows guidance phrases/lists, and re-saves edited multi-word names", async () => {
    await mounted.render(<AvoidRules initial={EMPTY} />);
    for (const phrase of ["allergic to garlic", "I can't eat garlic", "garlic makes me sick today"]) {
      await press("ingredient"); await type(byLabel("Custom food rule"), phrase); await press("Add rule");
      expect(mounted.container.textContent).toContain("literal ingredient or cuisine name");
    }
    expect(constraints.save).not.toHaveBeenCalled();
    await press("ingredient"); await type(byLabel("Custom food rule"), "garlic"); await press("Add rule");
    await press("Guidance only"); await type(byLabel("Custom food rule"), "allergic to garlic"); await press("Add rule");
    await type(byLabel("Custom food rule"), "garlic, onion"); await press("cuisine"); await press("Add rule");
    expect(constraints.save).toHaveBeenCalledTimes(2);
    await press("Guidance only"); await press("Add rule");
    expect(constraints.save).toHaveBeenCalledTimes(3);

    await mounted.unmount(); mounted = mountRoot();
    await mounted.render(<AvoidRules initial={{ ...EMPTY, custom_rules: [OLIVE] }} />);
    await act(async () => { byLabel("Edit extra virgin olive oil").click(); });
    await press("Save rule");
    expect(constraints.save).toHaveBeenCalledTimes(4);
  });
});
