// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import FoodSearchBlock from "@/components/coach/blocks/food_search";
import type { FoodSearchBlockV1 } from "@/lib/coach/ui-blocks";
import { FavorNeedsConfirm } from "@/lib/coach/avoid-now";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";

afterEach(cleanup);

const row = {
  foodRefId: "11111111-1111-4111-8111-111111111111",
  revisionId: "71",
  name: "White rice",
  kcalPer100g: 130,
  status: "neutral" as const,
  blocked: false,
};

function block(intent: FoodSearchBlockV1["intent"], overrides: Partial<FoodSearchBlockV1> = {}): FoodSearchBlockV1 {
  return { kind: "food_search", v: 1, id: `search-${intent}`, query: "white rice", intent,
    results: [row], truncated: false, ...overrides };
}

describe("food search block", () => {
  it.each([
    ["log", "Log", "logFood"],
    ["eats", "Favor", "markEats"],
    ["avoid", "Avoid", "markAvoid"],
  ] as const)("routes %s through its context callback", async (intent, label, callback) => {
    const handler = vi.fn();
    const cleared = { ...row, favor: "allowed" as const };
    render(<FoodSearchBlock block={block(intent, { results: [cleared] })} ctx={blockContext({ [callback]: handler })} />);
    fireEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() => expect(handler).toHaveBeenCalledOnce());
    expect(handler).toHaveBeenCalledWith({ foodRefId: row.foodRefId, revisionId: row.revisionId,
      name: row.name, blocked: false });
  });

  it("shows an already marked row instead of a redundant membership button", () => {
    render(<FoodSearchBlock block={block("eats", { results: [{ ...row, status: "eats" }] })}
      ctx={blockContext()} />);
    expect(screen.getByText("Favored")).toBeTruthy();
    expect(screen.getByText("Favor")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Favor" })).toBeNull();
  });

  it("shows blocked rows and calories without implying neutral is a safety result", () => {
    render(<FoodSearchBlock block={block("log", {
      results: [{ ...row, blocked: true }], truncated: true,
    })} ctx={blockContext()} />);

    // The number sits in its own calorie-coloured span (DESIGN.md §Colors, 2026-10-03).
    expect(screen.getByText((_, node) => node?.textContent === "130 kcal / 100 g"
      && node.tagName === "SPAN" && node.querySelector(".kcal")?.textContent === "130")).toBeTruthy();
    expect(screen.queryByText("Neutral")).toBeNull();
    expect(screen.getByText("Blocked")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search all foods" }).getAttribute("href"))
      .toBe("/foods?search=white%20rice");
  });

  it("describes existing Eats membership without claiming the food is a favorite", () => {
    render(<FoodSearchBlock block={block("eats", { results: [{ ...row, status: "eats" }] })}
      ctx={blockContext()} />);
    expect(screen.getByText("Favored")).toBeTruthy();
    expect(screen.queryByText("Favorite")).toBeNull();
  });

  it("marks an avoided result blocked and offers only an explicit log-anyway action", async () => {
    const logFood = vi.fn();
    render(<FoodSearchBlock block={block("log", {
      results: [{ ...row, status: "avoid", blocked: false }],
    })} ctx={blockContext({ logFood })} />);

    expect(screen.getByText("Blocked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Log anyway" }));
    await waitFor(() => expect(logFood).toHaveBeenCalledWith(expect.objectContaining({ blocked: true })));
  });

  it("keeps row actions and the truncated link at least 44 px", () => {
    render(<FoodSearchBlock block={block("log", { truncated: true })} ctx={blockContext()} />);
    for (const target of [screen.getByRole("button", { name: "Log" }),
      screen.getByRole("link", { name: "Search all foods" })]) {
      expect(Number.parseFloat(target.style.minHeight)).toBeGreaterThanOrEqual(44);
    }
  });
});

/** JG-001: Favor on a search row follows the add_to_eats gate (F-119). */
describe("Favor on a food that is not cleared", () => {
  function tapFavor(over: Partial<FoodSearchBlockV1["results"][number]>, markEats = vi.fn()) {
    const applyAction = vi.fn();
    render(<FoodSearchBlock block={block("eats", { results: [{ ...row, ...over }] })}
      ctx={blockContext({ markEats, applyAction })} />);
    fireEvent.click(screen.getByRole("button", { name: "Favor" }));
    return { markEats, applyAction };
  }

  it("refuses a food blocked by a rule with the action's own words, and offers no confirm", async () => {
    const { markEats, applyAction } = tapFavor({ blocked: true, favor: "refused" });
    expect(await screen.findByText(/I didn't mark White rice Favored — it goes against your food rules\./)).toBeTruthy();
    expect(markEats).not.toHaveBeenCalled();
    expect(applyAction).not.toHaveBeenCalled();
  });

  it.each([
    ["on Avoid", { status: "avoid", blocked: true, favor: "avoid" }, "blocked"],
    ["not checked", { favor: "unverified" }, "unverified"],
  ] as const)("a food %s becomes a proposal that waits for Confirm", async (_why, over, verdict) => {
    const { markEats, applyAction } = tapFavor(over);
    await waitFor(() => expect(applyAction).toHaveBeenCalledOnce());
    const action = applyAction.mock.calls[0][0];
    expect(action).toMatchObject({ kind: "add_to_eats", name: row.name, foodRefId: row.foodRefId,
      catalogFoodRevisionId: 71, verdict });
    expect(action.actionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(needsConfirmation(action)).toBe(true);
    expect(markEats).not.toHaveBeenCalled();
    expect(screen.getByText("White rice needs your OK. Use Confirm below.")).toBeTruthy();
    expect(screen.queryByText("Favored")).toBeNull();
  });

  it.each([
    ["on Avoid", { status: "avoid", blocked: true }],
    ["that looks clear", {}],
    ["the card shows as blocked", { blocked: true, favor: "unverified" }],
  ] as const)("a row %s with no clearance is never confirmable: no rule was read for it", async (_why, over) => {
    const { markEats, applyAction } = tapFavor(over);
    expect(await screen.findByText(/Search for White rice again/)).toBeTruthy();
    expect(markEats).not.toHaveBeenCalled();
    expect(applyAction).not.toHaveBeenCalled();
  });

  it("a food put on Avoid after the search is asked about, not favored", async () => {
    const markEats = vi.fn(async () => { throw new FavorNeedsConfirm(row.name); });
    const { applyAction } = tapFavor({ favor: "allowed" }, markEats);
    await waitFor(() => expect(applyAction).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "add_to_eats", verdict: "blocked" })));
    expect(screen.queryByText("Favored")).toBeNull();
  });

  it("the tap target is at least 44 px", () => {
    render(<FoodSearchBlock block={block("eats")} ctx={blockContext()} />);
    expect(Number.parseFloat(screen.getByRole("button", { name: "Favor" }).style.minHeight))
      .toBeGreaterThanOrEqual(44);
  });
});
