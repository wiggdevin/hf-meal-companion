/** Phase 18 W2b acceptance 8: meal-level kosher meat+dairy rule (deterministic evidence only). */
import { describe, expect, it } from "vitest";
import { clearanceName, deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { checkPlateRules, plateFoodEvidence, type PlateFoodEvidence } from "@/lib/policy/plate-rules";

const food = (foodName: string, extra: Parameters<typeof plateFoodEvidence>[0] = {}) =>
  plateFoodEvidence({ foodName, ...extra });

describe("plate food evidence and kosher meat/dairy rule", () => {
  it("classifies meat/dairy evidence and enforces kosher plates including across universe pairs/triples", () => {
    for (const [n, exp] of [
      ["Chicken breast", { meat: "present", dairy: "absent" }], ["Beef", { meat: "present", dairy: "absent" }],
      ["Cheddar", { meat: "absent", dairy: "present" }], ["Milk", { meat: "absent", dairy: "present" }],
      ["Salmon", { meat: "absent", dairy: "absent" }], ["Rice", { meat: "absent", dairy: "absent" }],
      ["Broccoli", { meat: "absent", dairy: "absent" }], ["Eggs", { meat: "absent", dairy: "absent" }],
      ["Mystery stew", { meat: "unknown", dairy: "unknown" }],
    ] as const) expect(food(n), n).toEqual(exp);
    expect(food("House special", { ingredientsText: "rice, chicken broth, salt" }).meat).toBe("present");
    expect(food("House special", { ingredientsText: "pasta, butter, salt" }).dairy).toBe("present");
    for (const [names, extra] of [
      [["Chicken breast", "Cheddar"]], [["Beef", "Milk"]], [["Turkey", "Rice", "Butter"]],
      [["Rice", "House special"], { ingredientsText: "lamb, cream, salt" }],
    ] as [string[], Parameters<typeof plateFoodEvidence>[0]?][]) {
      const foods = names.map((n, i) => food(n, i === names.length - 1 ? extra ?? {} : {}));
      expect(checkPlateRules(["kosher"], foods))
        .toEqual({ ok: false, rule: "kosher_meat_dairy", reason: "meat_with_dairy" });
    }
    for (const names of [["Mystery stew", "Rice"], ["Chicken breast", "Sauce"], ["Yogurt", "Granola bar"]]) {
      expect(checkPlateRules(["kosher"], names.map((n) => food(n))))
        .toEqual({ ok: false, rule: "kosher_meat_dairy", reason: "unproven" });
    }
    for (const names of [["Chicken breast", "Rice", "Broccoli"], ["Yogurt", "Banana"], ["Salmon", "Milk"]]) {
      expect(checkPlateRules(["kosher"], names.map((n) => food(n)))).toEqual({ ok: true });
    }
    expect(checkPlateRules(["vegetarian"], [food("Chicken breast"), food("Cheddar")])).toEqual({ ok: true });
    expect(checkPlateRules([], [food("Mystery stew")])).toEqual({ ok: true });

    const ev = UNIVERSE.map(deriveItem).filter((i): i is UniverseItem => i !== null)
      .map((i) => plateFoodEvidence({ foodName: i.row.sr, wholeFoodName: clearanceName(i.row) }));
    let accepted = 0;
    const check = (plate: PlateFoodEvidence[]) => {
      const mix = plate.some((f) => f.meat === "present") && plate.some((f) => f.dairy === "present");
      const gap = plate.some((f) => f.meat === "unknown" || f.dairy === "unknown");
      expect(checkPlateRules(["kosher"], plate).ok).toBe(!mix && !gap);
      if (!mix && !gap) accepted += 1;
    };
    for (let i = 0; i < ev.length; i += 1) {
      for (let j = i + 1; j < ev.length; j += 7) {
        check([ev[i], ev[j]]);
        check([ev[i], ev[j], ev[(i + j) % ev.length]]);
      }
    }
    expect(accepted).toBeGreaterThan(0);
  });
});
