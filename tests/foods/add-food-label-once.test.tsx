// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetScrollLockForTests } from "@/lib/dom/scroll-lock";
import type { Food } from "@/lib/foods";
import { accountFoodRowId } from "@/lib/log/picked-commit";
import { componentFoodKey } from "@/lib/meals/food-key";
import { foodsFromSyncRows } from "@/lib/store";
import { TEST_USER } from "@/tests/helpers/account";
import { deferred, NOOP } from "./_ui_fixtures";
import { btn, clickBtn, draw, typeIn } from "./_ui_helpers";

const { default: AddFoodSheet } = await import("@/components/AddFoodSheet");
const addLabel = "Add to my foods";
const openAndFill = (onAdd = vi.fn()) => {
  draw(<AddFoodSheet existing={{}} startCustom onAdd={onAdd} onClose={NOOP} />);
  typeIn(screen.getByLabelText("Food name"), "Protein bar");
  typeIn(screen.getByLabelText("Protein g"), "20");
  return onAdd;
};
beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });
afterEach(() => { cleanup(); __resetScrollLockForTests(); vi.restoreAllMocks(); });

it("adds a typed label food once per double tap, again on edit, retries on refusal, and blocks in flight", async () => {
  let onAdd = openAndFill();
  clickBtn(addLabel); clickBtn(addLabel); expect(onAdd).toHaveBeenCalledTimes(1);
  typeIn(screen.getByLabelText("Food name"), "Protein bar, chocolate");
  clickBtn(addLabel); expect(onAdd).toHaveBeenCalledTimes(2);
  const msg = "The server would not take that one. Try again.";
  onAdd = openAndFill(vi.fn().mockResolvedValueOnce(msg).mockResolvedValueOnce(undefined));
  clickBtn(addLabel); await screen.findByText(msg);
  expect((screen.getByLabelText("Food name") as HTMLInputElement).value).toBe("Protein bar");
  clickBtn(addLabel); await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
  expect(onAdd.mock.calls[1][0]).toMatchObject({ name: "Protein bar" });
  await waitFor(() => expect(screen.queryByText(msg)).toBeNull());
  const reply = deferred<string | void>();
  onAdd = openAndFill(vi.fn(() => reply.promise));
  const add = btn(addLabel);
  fireEvent.click(add); fireEvent.click(add);
  await act(async () => reply.resolve(undefined));
  fireEvent.click(add); expect(onAdd).toHaveBeenCalledTimes(1);
});

/** A bar as the account keeps it, 1 bar with 20 g protein, 22 g carbs and 7 g fat. */
const saved = (id: string, over: Record<string, unknown> = {}, status: Food["status"] = "neutral"): Food => ({ ...foodsFromSyncRows([{
  id, name: "Protein bar", kind: "custom", brand: null, ingredients_text: null, allergen_tags: [], catalog_food_id: null, note: "Note of the first",
  per_100g: {}, unit: "whole", per_unit: { energy_kcal: 231, protein: 20, carbohydrate: 22, fat_total: 7 }, ...over }], [])[id], status });
const typeBar = (existing: Food[], protein = "20", targetStatus?: "avoid", name = "protein bar") => {
  const onAdd = vi.fn();
  draw(<AddFoodSheet existing={Object.fromEntries(existing.map((f) => [f.id, f]))} startCustom targetStatus={targetStatus} onAdd={onAdd} onClose={NOOP} />);
  typeIn(screen.getByLabelText("Food name"), name);
  clickBtn("1 each");
  for (const [label, value] of [["Protein g", protein], ["Carbs g", "22"], ["Fat g", "7"]]) typeIn(screen.getByLabelText(label), value);
  clickBtn(addLabel);
  return onAdd;
};
const added = (onAdd: ReturnType<typeof vi.fn>): Food => onAdd.mock.calls[0][0];

it("never takes a saved food for the typed one because of its name", () => {
  for (const [over, protein] of [[{ kind: "label_scan" }, "20"], [{ catalog_food_id: 42 }, "20"], [{ brand: "Acme" }, "20"],
    [{ ingredients_text: "Oats, whey." }, "20"], [{ allergen_tags: ["dairy"] }, "20"], [{}, "21"]] as const) {
    for (const target of [undefined, "avoid"] as const) {
      const food = added(typeBar([saved("first", over)], protein, target));
      expect(food).toMatchObject({ name: "protein bar", unit: "whole", perUnit: { protein: Number(protein), carbs: 22, fat: 7 }, status: target ?? "eats" });
      expect([food.id === "first", food.note, food.ownLabel, food.catalogFoodId]).toEqual([false, undefined, undefined, undefined]);
    }
  }
});

it("brings the same typed food back, and gives two foods of one name their own ids", async () => {
  expect(added(typeBar([saved("label", { kind: "label_scan" }), saved("typed")]))).toMatchObject({ id: "typed", status: "eats", note: "Note of the first" });
  const foods = [typeBar([]), typeBar([]), typeBar([], "21.5"), typeBar([saved("label", { kind: "label_scan" })])].map(added);
  // A log keeps its food under this row id: a second bar would write over the first.
  const rows = await Promise.all(foods.map((food) => accountFoodRowId(food, { userId: TEST_USER })));
  for (const ids of [foods.map((food) => food.id), rows]) expect([ids[1] === ids[0], new Set(ids).size]).toEqual([true, 3]);
  expect(foods.map(componentFoodKey)).toEqual(foods.map((food) => `food:${food.id}`));
  const first = added(typeBar([]));
  expect(added(typeBar([first])).id).toBe(first.id);
});

it("asks first when any food of the name is on Avoid", () => {
  const onAdd = typeBar([saved("label", { kind: "label_scan" }), saved("typed", {}, "avoid")], "21");
  expect(onAdd).not.toHaveBeenCalled();
  expect(screen.getByText(/This food is on Avoid/)).toBeTruthy();
  clickBtn("Add back to Favorites");
  expect(added(onAdd)).toMatchObject({ status: "eats", perUnit: { protein: 21 } });
  expect(added(onAdd).note).toBeUndefined();
});

it("gives a name that differs only by a sign its own id, so it never writes over the first food", () => {
  const first = added(typeBar([]));
  const second = added(typeBar([{ ...first, status: "avoid" }], "20", undefined, "Protein-bar"));
  expect([second.name, second.id === first.id, second.status]).toEqual(["Protein-bar", false, "eats"]);
});

it("asks first for each name that shares the Avoid mark", () => {
  const held = saved("held", { name: "Prot\u00e9in bar, mint" }, "avoid");
  for (const name of ["Protein bar, nut", "protein  bar"]) {
    const onAdd = typeBar([held], "21", undefined, name);
    expect([onAdd.mock.calls, screen.queryByText(/This food is on Avoid/) !== null]).toEqual([[], true]);
  }
  expect(typeBar([held], "21", undefined, "Protein shake")).toHaveBeenCalledOnce();
});
