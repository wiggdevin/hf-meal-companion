import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import FoodSheet, { foodSheetAction } from "@/components/FoodSheet";
import { foodMembershipError, foodMembershipNotice } from "@/components/MyFoods";
import type { Food } from "@/lib/foods";
import { FoodMembershipSaveError } from "@/lib/foods/prefs-client";
import { makeFood, NOOP } from "./_ui_fixtures";

const base = makeFood({ name: "Chicken breast", unit: "oz", perUnit: { protein: 8.8, carbs: 0, fat: 1 } });
const html = (over: Partial<Food>) =>
  renderToStaticMarkup(<FoodSheet food={{ ...base, ...over }} onSetStatus={NOOP} onSetNote={NOOP} onClose={NOOP} />);

describe("FoodSheet membership and note actions", () => {
  it.each([
    ["eats", "avoid", "Add to Avoid"], ["avoid", "neutral", "Remove from Avoid"], ["neutral", "eats", "Add to Favorites"],
  ] as const)("maps %s to %s and labels it %s", (status, next, label) => {
    expect(foodSheetAction(status)).toEqual({ next, label }); expect(html({ status })).toContain(label);
  });
  it("formats membership truncated notices, sign-in error, rounded per-100g macros without mutation, and Move to Avoid offers", () => {
    expect([foodMembershipNotice({ truncated: true }), foodMembershipNotice({ truncated: false }),
      foodMembershipError(new FoodMembershipSaveError("sign in to save")), foodMembershipError(new Error("raw failure"))])
      .toEqual(["Marked; some duplicate catalog rows were skipped", null, "sign in to save", "Could not save — try again"]);
    const banana = { ...base, name: "Banana", role: "carb" as const, unit: "whole" as const,
      perUnit: { protein: 1.8880000000000001, carbs: 39.176, fat: 0.47200000000000003 } };
    const markup = html(banana);
    expect([markup.includes("143 kcal / 100 g · 2g protein · 33g carbs · 0g fat"),
      markup.includes("1.8880000000000001"), banana.perUnit.protein]).toEqual([true, false, 1.8880000000000001]);
    expect(html({ note: "hated it and made me feel tired" })).toContain("Sounds like this one hurt. Move to Avoid?");
    expect(html({ note: "great with rice" })).not.toContain("Move to Avoid?");
    expect(html({ status: "avoid", note: "hurt on 9/12" })).not.toContain("Move to Avoid?");
  });
});
