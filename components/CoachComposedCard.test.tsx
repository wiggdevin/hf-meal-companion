// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ foodSignal: vi.fn(), sendFoodSignals: vi.fn() }));
vi.mock("@/lib/foods/signals-client", () => ({
  foodSignal: (input: unknown, now?: Date) => mocked.foodSignal(input, now),
  sendFoodSignals: (events: unknown) => mocked.sendFoodSignals(events),
}));

import CoachComposedCard, { fitLine, isIncompleteDraft, leftOutLine } from "@/components/CoachComposedCard";
import { writeReceipt, type ReceiptState } from "@/lib/coach/action-receipt";
import type { CoachAction } from "@/lib/coach/actions";
import { groundedBaseSchema } from "@/lib/coach/actions/fields";
import type { ComposedMeal } from "@/lib/coach/compose";
import { accountHandle } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";
import { tap } from "@/tests/helpers/coloc/components/_helpers-a";

afterEach(cleanup);
beforeEach(() => {
  mocked.foodSignal.mockReset().mockImplementation((input) => ({ ...input, clientEventId: "evt", at: "2026-10-06T18:00:00Z" }));
  mocked.sendFoodSignals.mockReset().mockResolvedValue(true);
});

const item = (name: string, foodRefId: string, zero = false, foodKey?: string) => ({
  name, foodRefId, catalogFoodRevisionId: null, grams: zero ? 0 : 180,
  kcalPer100g: zero ? 0 : 130, proteinPer100g: zero ? 0 : 2.7, carbsPer100g: zero ? 0 : 28, fatPer100g: zero ? 0 : 0.3,
  macros: zero ? { kcal: 0, protein: 0, carbs: 0, fat: 0 } : { kcal: 234, protein: 4.9, carbs: 50.4, fat: 0.5 },
  verdict: "allowed", ...(foodKey ? { foodKey } : {}),
});
const TARGET = { kcal: 400, protein: 30, carbs: 50, fat: 10 };
const meal = (wish: string, foodKey?: string, mealType?: ComposedMeal["mealType"], mealClock?: string | null) => ({
  wish, slot: null, flagged: [], fitsTarget: true, target: TARGET,
  totals: { kcal: 234, protein: 4.9, carbs: 50.4, fat: 0.5 }, items: [item("Oatmeal", "ref-1", false, foodKey)],
  ...(mealType ? { mealType } : {}), ...(mealClock !== undefined ? { mealClock } : {}),
}) as ComposedMeal;
const incomplete = (reason: string) => ({
  wish: "turkey and oatmeal", slot: null, flagged: [], fitsTarget: false, fitNote: null, incomplete: { reason },
  target: TARGET, totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, items: [item("Turkey", "ref-1", true), item("Oatmeal", "ref-2", true)],
}) as ComposedMeal;

describe("CoachComposedCard signals and incomplete drafts", () => {
  const REF = "food:11111111-1111-4111-8111-111111111111";
  it.each<[ComposedMeal["mealType"], string | undefined]>([["breakfast", undefined], [undefined, "07:30"]])(
    "reports suggestion occasion (mealType=%s mealClock=%s) over tap clock", (mealType, mealClock) => {
      const keyed = meal("Oatmeal", REF, mealType, mealClock);
      render(<CoachComposedCard meal={keyed} tz="UTC" onAction={vi.fn()} slate={[keyed]} slateId="s1"
        now={() => new Date("2026-10-06T23:00:00Z")} />);
      tap("Log it");
      expect(mocked.sendFoodSignals.mock.calls[0][0][0].occasion).toBe("breakfast");
    });

  it("sends nothing without slate/slateId and handles fitLine/isIncompleteDraft/leftOutLine", () => {
    render(<CoachComposedCard meal={meal("Oatmeal", REF, "breakfast")} tz="UTC" onAction={vi.fn()} />);
    tap("Log it");
    expect(mocked.sendFoodSignals).not.toHaveBeenCalled();
    expect(fitLine({ fitsTarget: false, fitNote: null, incomplete: { reason: "No coherent plate holds every named food" } }))
      .toBe("Couldn't make a full meal from those: No coherent plate holds every named food");
    expect(fitLine({ fitsTarget: false, fitNote: null })).toBe("This does not quite fit the slot");
    expect([isIncompleteDraft(incomplete("x")), isIncompleteDraft(meal("Oatmeal")), leftOutLine({})]).toEqual([true, false, null]);
    const bare = incomplete("x"); delete (bare as { incomplete?: unknown }).incomplete;
    expect(isIncompleteDraft(bare)).toBe(true);
    expect(leftOutLine({ leftOut: [{ term: "yogurt", why: "over_limit" }, { term: "zzz", why: "not_found" }] }))
      .toBe("Left out yogurt: I use up to 4 foods per meal. Left out zzz: no match you can eat.");
  });

  it("renders incomplete draft foods without nutrition panel, actions, or slot picker", () => {
    const reason = "No coherent plate holds every named food";
    const view = render(<CoachComposedCard meal={{ ...incomplete(reason), slot: "meal-1",
      pendingSlots: [{ slot: "meal-1", label: "Meal 1" }, { slot: "meal-2", label: "Meal 2" }] } as ComposedMeal}
      tz="UTC" onAction={vi.fn()} />);
    expect(screen.getByText(`Couldn't make a full meal from those: ${reason}`)).toBeTruthy();
    expect(screen.queryByText("This does not quite fit the slot")).toBeNull();
    const qBtn = (name: string | RegExp) => screen.queryByRole("button", { name });
    for (const n of ["Log it", /Put it in/, "Save as recipe", "Meal 1", "Meal 2"]) expect(qBtn(n)).toBeNull();
    expect([screen.queryByText("fits what is left"), screen.queryByText(/target \d+ kcal/)]).toEqual([null, null]);
    expect([screen.getByText("Turkey"), screen.getByText("Oatmeal")].every(Boolean)).toBe(true);
    const bare = incomplete("x"); delete (bare as { incomplete?: unknown }).incomplete;
    view.rerender(<CoachComposedCard meal={bare} tz="UTC" onAction={vi.fn()} />);
    expect(qBtn("Log it")).toBeNull();
  });
});

describe("CoachComposedCard action ids (JG-012)", () => {
  const NOON = "2026-10-06T12:00:00Z", MORNING = "2026-10-07T08:00:00Z", PLACE = "Put it in hot-chocolate";
  type Shown = Partial<Parameters<typeof CoachComposedCard>[0]>;
  const onAction = vi.fn();
  beforeEach(() => { onAction.mockReset(); });
  const card = (over: Shown = {}, at = NOON) =>
    <CoachComposedCard meal={meal("Oatmeal")} tz="UTC" onAction={onAction} now={() => new Date(at)} {...over} />;
  const press = (name: string) => { tap(name); return onAction.mock.lastCall![0] as CoachAction; };
  const shown = (over: Shown = {}, button = "Log it") => { cleanup(); render(card(over)); return press(button); };
  const offered = { ...meal("Oatmeal"), pendingSlots: [{ slot: "meal-1", label: "Meal 1" }, { slot: "meal-2", label: "Meal 2" }] };
  const at = { meal: { ...meal("Cocoa"), slot: "hot-chocolate" }, cardIndex: 10,
    messageId: "3f1b1a2c-0000-4000-8000-0000000000a1" as string | null };

  it("assigns stable unique schema-valid ids and reuses on retry/next-day", () => {
    expect(shown({ messageId: "m1", cardIndex: 0 }).actionId).toBe(shown({ messageId: "m1", cardIndex: 0 }).actionId);
    const base = { meal: offered, cardIndex: 0 };
    const ids = [shown({ ...base, messageId: "m1" }), shown({ ...base, messageId: "m2" }),
      shown({ ...base, messageId: "m1", cardIndex: 1 }), shown({ ...base, messageId: "m1" }, "Save as recipe"),
      shown({ ...base, messageId: "m1" }, "Put it in Meal 1")].map((a) => a.actionId);
    tap("Meal 2"); ids.push(press("Put it in Meal 2").actionId);
    expect(new Set(ids).size).toBe(6);
    expect(groundedBaseSchema.actionId.safeParse(shown(at, PLACE).actionId).success).toBe(true);

    cleanup();
    const view = render(card({ messageId: "m1", cardIndex: 0 }));
    const first = press("Log it");
    view.rerender(card({ messageId: "m1", cardIndex: 0 }, "2026-10-06T12:07:00Z"));
    expect(press("Log it")).toEqual(first);
    view.rerender(card({ messageId: "m1", cardIndex: 0 }, MORNING));
    expect(press("Log it")).toMatchObject({ actionId: first.actionId, date: "2026-10-07", at: "08:00" });
  });

  it("handles unsaved cards, saving in place, and replacing message or foods", () => {
    render(card());
    const first = press("Log it");
    expect(press("Log it").actionId).toBe(first.actionId);
    expect(press("Save as recipe").actionId).not.toBe(first.actionId);
    expect(shown().actionId).not.toBe(first.actionId);

    cleanup();
    const saving = render(card({ messageId: null, cardIndex: 0 }));
    const beforeSave = press("Log it");
    saving.rerender(card({ messageId: "m1", cardIndex: 0 }));
    expect(press("Log it").actionId).toBe(beforeSave.actionId);
    const saveRecipeId = press("Save as recipe").actionId;
    saving.rerender(card({ messageId: "m2", cardIndex: 0 }));
    expect(press("Log it").actionId).not.toBe(beforeSave.actionId);
    expect(saveRecipeId).toBe(shown({ messageId: "m1", cardIndex: 0 }, "Save as recipe").actionId);

    cleanup();
    const swapped = render(card());
    const oats = press("Log it");
    const rice = meal("Rice");
    swapped.rerender(card({ meal: { ...rice, items: [{ ...rice.items[0], name: "Rice", foodRefId: "ref-2" }] } }));
    const other = press("Log it");
    expect(other.actionId).not.toBe(oats.actionId);
    expect(other).toMatchObject({ items: [{ name: "Rice" }] });
  });

  describe("next-day slot retry by receipt state", () => {
    beforeEach(async () => { await resetTestAccount(); });
    const nextDay = (state: ReceiptState | null, over: Shown = at) => {
      const view = render(card(over)); const first = press(PLACE);
      if (state) writeReceipt(accountHandle(), first, state);
      view.rerender(card(over, MORNING)); return { first, next: press(PLACE) };
    };
    it("mints deterministic new action after failed receipt (saved or unsaved)", () => {
    const { first, next } = nextDay("failed");
    expect(next).toMatchObject({ date: "2026-10-07" }); expect(next.actionId).not.toBe(first.actionId);
    expect(groundedBaseSchema.actionId.safeParse(next.actionId).success).toBe(true);
    expect(press(PLACE)).toEqual(next); cleanup(); expect(nextDay("failed").next.actionId).toBe(next.actionId);
    cleanup(); const unsaved = nextDay("failed", { ...at, messageId: null });
    expect(unsaved.next.actionId).not.toBe(unsaved.first.actionId); expect(press(PLACE)).toEqual(unsaved.next);
    });
    it.each(["pending", "applied", null] as const)("keeps id when receipt is %s", (state) => {
      const { first, next } = nextDay(state);
      expect(next).toMatchObject({ actionId: first.actionId, date: "2026-10-07" });
    });
  });
});
