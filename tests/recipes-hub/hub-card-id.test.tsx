// @vitest-environment jsdom
/** JG-012 in the recipes hub: the widget keeps its cards on screen after a tap and remounts on its own. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import { bindAccount, currentAccountOrNull, unbindAccount } from "@/lib/device/account";
import { composedMeal, FIRST, savedMessage, SECOND } from "../coach/fixtures/composed-cards";

const applyCoachAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/coach/apply-client", () => ({ applyCoachAction }));
vi.mock("@/lib/resolve", () => ({ resolveDay: vi.fn() }));
vi.mock("@/lib/store", () => ({ loadStore: () => ({}) }));

import HubAnswer from "@/components/recipes-hub/HubAnswer";
import { resetFlightsForTests } from "@/components/single-flight";

const DAY = { date: "2026-10-12", remaining: { kcal: 600, protein: 40, carbs: 60, fat: 20 },
  slot: "meal-2", time: "12:00", label: "Meal 2" } as const;
const rice = composedMeal("Rice bowl");
const eggs = composedMeal("Egg wrap");

beforeEach(() => {
  resetFlightsForTests(); unbindAccount(); bindAccount("user-a");
  applyCoachAction.mockReset().mockResolvedValue({ status: "applied" });
});
afterEach(cleanup);

/** `id` null: a reply with no saved message. */
function show(id: string | null, composed: ComposedMeal[]) {
  cleanup();
  const ask = { response: { messages: id ? [savedMessage(id, composed)] : [], composed }, catalog: null,
    asked: { label: "a bowl", text: "a bowl" }, loading: false, reading: false, error: null, confirm: null,
    logged: null, busy: false, photoRead: null, photo: { logging: null, shown: null }, account: currentAccountOrNull };
  render(<HubAnswer ask={ask as never} day={DAY as never} />);
}
async function tap(name: string, card = 0): Promise<CoachAction> {
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name })[card]); });
  return applyCoachAction.mock.lastCall![0] as CoachAction;
}

describe("a composed card in the recipes hub", () => {
  it("asks for the same action when the same saved reply is shown again", async () => {
    show(FIRST, [rice, eggs]);
    const first = await tap("Log it", 1);
    show(FIRST, [rice, eggs]);
    expect((await tap("Log it", 1)).actionId).toBe(first.actionId);
  });

  it("gives two messages, two cards and two buttons their own actions", async () => {
    show(FIRST, [rice, eggs]);
    const ids = [await tap("Log it", 0), await tap("Log it", 1), await tap("Put it in Meal 2", 0)];
    show(SECOND, [rice, eggs]);
    ids.push(await tap("Log it", 0));
    expect(new Set(ids.map((action) => action.actionId)).size).toBe(4);
  });

  it("counts a card by its place in the reply, not among the cards it shows", async () => {
    show(FIRST, [composedMeal("Nothing found", { items: [] }), rice]);
    const only = await tap("Log it");
    show(FIRST, [rice]);
    expect((await tap("Log it")).actionId).not.toBe(only.actionId);
  });

  it("is one action while a card with no saved message is on screen", async () => {
    show(null, [rice]);
    const first = await tap("Log it");
    expect(await tap("Log it")).toEqual(first);
  });
});
