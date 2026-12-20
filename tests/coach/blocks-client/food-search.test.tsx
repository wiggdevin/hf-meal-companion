// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import FoodSearchBlock from "@/components/coach/blocks/food_search";
import type { FoodSearchBlockV1 } from "@/lib/coach/ui-blocks";
import { FavorNeedsConfirm } from "@/lib/coach/avoid-now";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";

afterEach(cleanup);
const row = { foodRefId: "11111111-1111-4111-8111-111111111111", revisionId: "71",
  name: "White rice", kcalPer100g: 130, status: "neutral" as const, blocked: false };
const mk = (intent: FoodSearchBlockV1["intent"], over: Partial<FoodSearchBlockV1> = {}): FoodSearchBlockV1 =>
  ({ kind: "food_search", v: 1, id: `search-${intent}`, query: "white rice", intent, results: [row], truncated: false, ...over });
const mount = (b: FoodSearchBlockV1, ctxOver = {}) => (cleanup(), render(<FoodSearchBlock block={b} ctx={blockContext(ctxOver)} />));
const btn = (name: string) => screen.getByRole("button", { name });
const minH = (el: HTMLElement) => expect(Number.parseFloat(el.style.minHeight)).toBeGreaterThanOrEqual(44);
const tapFavor = (over: Partial<FoodSearchBlockV1["results"][number]>, markEats = vi.fn()) => {
  const applyAction = vi.fn();
  mount(mk("eats", { results: [{ ...row, ...over }] }), { markEats, applyAction });
  fireEvent.click(btn("Favor"));
  return { markEats, applyAction };
};

describe("food search block", () => {
  it.each([["log", "Log", "logFood"], ["eats", "Favor", "markEats"], ["avoid", "Avoid", "markAvoid"]] as const)(
    "routes %s through its context callback", async (intent, label, cb) => {
      const handler = vi.fn();
      mount(mk(intent, { results: [{ ...row, favor: "allowed" }] }), { [cb]: handler });
      fireEvent.click(btn(label));
      await waitFor(() => expect(handler).toHaveBeenCalledOnce());
      expect(handler).toHaveBeenCalledWith({ foodRefId: row.foodRefId, revisionId: row.revisionId, name: row.name, blocked: false });
    });

  it("shows already marked Eats row, blocked calories, truncated search link, log-anyway, and 44 px targets", async () => {
    mount(mk("eats", { results: [{ ...row, status: "eats" }] }));
    expect([Boolean(screen.getByText("Favored")), Boolean(screen.getByText("Favor")),
      screen.queryByRole("button", { name: "Favor" }), screen.queryByText("Favorite")]).toEqual([true, true, null, null]);
    mount(mk("log", { results: [{ ...row, blocked: true }], truncated: true }));
    expect(screen.getByText((_, n) => n?.textContent === "130 kcal / 100 g"
      && n.tagName === "SPAN" && n.querySelector(".kcal")?.textContent === "130")).toBeTruthy();
    const all = screen.getByRole("link", { name: "Search all foods" });
    expect([screen.queryByText("Neutral"), Boolean(screen.getByText("Blocked")), all.getAttribute("href")])
      .toEqual([null, true, "/foods?search=white%20rice"]);
    minH(all);
    mount(mk("log", { truncated: true }));
    minH(btn("Log"));
    minH(screen.getByRole("link", { name: "Search all foods" }));
    const logFood = vi.fn();
    mount(mk("log", { results: [{ ...row, status: "avoid", blocked: false }] }), { logFood });
    expect([Boolean(screen.getByText("Blocked")), screen.queryByRole("button", { name: "Log" })]).toEqual([true, null]);
    fireEvent.click(btn("Log anyway"));
    await waitFor(() => expect(logFood).toHaveBeenCalledWith(expect.objectContaining({ blocked: true })));
  });

  it("refuses rule-blocked Favor and rejects unconfirmed rows without clearance", async () => {
    const refused = tapFavor({ blocked: true, favor: "refused" });
    expect(await screen.findByText(/I didn't mark White rice Favored — it goes against your food rules\./)).toBeTruthy();
    expect([refused.markEats.mock.calls.length, refused.applyAction.mock.calls.length]).toEqual([0, 0]);
    minH(btn("Favor"));
    for (const over of [{ status: "avoid" as const, blocked: true }, {}, { blocked: true, favor: "unverified" as const }]) {
      const { markEats, applyAction } = tapFavor(over);
      expect(await screen.findByText(/Search for White rice again/)).toBeTruthy();
      expect([markEats.mock.calls.length, applyAction.mock.calls.length]).toEqual([0, 0]);
    }
  });

  it.each([["on Avoid", { status: "avoid", blocked: true, favor: "avoid" }, "blocked"],
    ["not checked", { favor: "unverified" }, "unverified"]] as const)(
    "Favor on food %s becomes a Confirm proposal", async (_w, over, verdict) => {
      const { markEats, applyAction } = tapFavor(over);
      await waitFor(() => expect(applyAction).toHaveBeenCalledOnce());
      const action = applyAction.mock.calls[0][0];
      expect(action).toMatchObject({ kind: "add_to_eats", name: row.name, foodRefId: row.foodRefId, catalogFoodRevisionId: 71, verdict });
      expect([/^[0-9a-f-]{36}$/.test(action.actionId), needsConfirmation(action), markEats.mock.calls.length,
        screen.queryByText("Favored"), Boolean(screen.getByText("White rice needs your OK. Use Confirm below."))])
        .toEqual([true, true, 0, null, true]);
    });

  it("asks about a food put on Avoid after the search", async () => {
    const { applyAction } = tapFavor({ favor: "allowed" }, vi.fn(async () => { throw new FavorNeedsConfirm(row.name); }));
    await waitFor(() => expect(applyAction).toHaveBeenCalledWith(expect.objectContaining({ kind: "add_to_eats", verdict: "blocked" })));
    expect(screen.queryByText("Favored")).toBeNull();
  });
});
