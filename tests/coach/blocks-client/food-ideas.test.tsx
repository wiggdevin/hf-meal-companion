// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ foodSignal: vi.fn(), sendFoodSignals: vi.fn() }));
vi.mock("@/lib/foods/signals-client", () => ({
  foodSignal: (input: unknown, now?: Date) => mocked.foodSignal(input, now),
  sendFoodSignals: (events: unknown) => mocked.sendFoodSignals(events),
}));

import FoodIdeasBlock from "@/components/coach/blocks/food_ideas";
import type { FoodIdeasBlockV1 } from "@/lib/coach/ui-blocks";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";
import { makeIdea } from "@/tests/coach/blocks/_w4c1_b2_helpers";

afterEach(cleanup);
beforeEach(() => {
  mocked.foodSignal.mockReset().mockImplementation((i) => ({ ...i, clientEventId: "evt", at: "2026-10-06T18:00:00Z" }));
  mocked.sendFoodSignals.mockReset().mockResolvedValue(true);
});
const R1 = "11111111-1111-4111-8111-111111111111", R2 = "22222222-2222-4222-8222-222222222222";
const mk = (id: string, ideas: FoodIdeasBlockV1["ideas"]): FoodIdeasBlockV1 => ({ kind: "food_ideas", v: 1, id, ideas });
const twoIdeas = mk("ideas-1", [makeIdea("Rice bowl", R1), makeIdea("Chicken plate", R2)]);
const mount = (block: FoodIdeasBlockV1, applyAction = vi.fn()) =>
  (cleanup(), render(<FoodIdeasBlock block={block} ctx={blockContext({ applyAction })} />), applyAction);

describe("food ideas block", () => {
  it("renders actions per idea and applies a tapped choice once, removing the idea", () => {
    const applyAction = mount(twoIdeas);
    for (const name of ["Log it", "Put it in Meal 2", "Save as recipe"]) expect(screen.getAllByRole("button", { name })).toHaveLength(2);
    const log = screen.getAllByRole("button", { name: "Log it" })[0];
    fireEvent.click(log);
    fireEvent.click(log);
    expect(applyAction).toHaveBeenCalledOnce();
    expect(applyAction).toHaveBeenCalledWith(expect.objectContaining({ kind: "log_meal" }));
    expect([screen.queryByText("Rice bowl"), screen.getAllByRole("button", { name: "Log it" }).length,
      Boolean(screen.getByRole("heading", { name: "Chicken plate" }))]).toEqual([null, 1, true]);
  });

  it("ignores a second choice from the same idea and handles food signals", () => {
    const applyAction = mount(mk("ideas-1", [twoIdeas.ideas[0]]));
    const log = screen.getByRole("button", { name: "Log it" }), recipe = screen.getByRole("button", { name: "Save as recipe" });
    fireEvent.click(log);
    fireEvent.click(recipe);
    expect(applyAction).toHaveBeenCalledOnce();
    expect(applyAction).toHaveBeenCalledWith(expect.objectContaining({ kind: "log_meal" }));
    mount(twoIdeas);
    fireEvent.click(screen.getAllByRole("button", { name: "Log it" })[0]);
    expect(mocked.sendFoodSignals).not.toHaveBeenCalled();
    mount(mk("ideas-2", [makeIdea("Rice bowl", R1, { foodKey: `food:${R1}` }),
      makeIdea("Chicken plate", R2, { foodKey: "catalog:42" })]));
    fireEvent.click(screen.getAllByRole("button", { name: "Log it" })[0]);
    expect(mocked.sendFoodSignals).toHaveBeenCalledTimes(1);
    expect(mocked.sendFoodSignals.mock.calls[0][0][0]).toMatchObject({ slateId: "ideas-2", surface: "suggestion_card",
      kind: "picked", chosenKey: `food:${R1}`, offeredKeys: [`food:${R1}`, "catalog:42"] });
  });
});
