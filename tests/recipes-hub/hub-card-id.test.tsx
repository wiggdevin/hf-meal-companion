// @vitest-environment jsdom
/** JG-012 in the recipes hub: composed-card action IDs across remounts, replies and button positions. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { composedMeal, FIRST, savedMessage, SECOND } from "../coach/fixtures/composed-cards";
import { HUB_DAY, makeHubAsk } from "./_fixtures";

const applyCoachAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/coach/apply-client", () => ({ applyCoachAction }));
vi.mock("@/lib/resolve", () => ({ resolveDay: vi.fn() }));
vi.mock("@/lib/store", () => ({ loadStore: () => ({}) }));
import HubAnswer from "@/components/recipes-hub/HubAnswer";
import { resetFlightsForTests } from "@/components/single-flight";

const rice = composedMeal("Rice bowl"), eggs = composedMeal("Egg wrap");
const show = (id: string | null, composed: ComposedMeal[]) => {
  cleanup(); render(<HubAnswer day={HUB_DAY}
    ask={makeHubAsk({ response: { messages: id ? [savedMessage(id, composed)] : [], composed } }) as never} />);
};
const tapCard = async (name: string, card = 0): Promise<CoachAction> => {
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name })[card]); });
  return applyCoachAction.mock.lastCall![0] as CoachAction;
};
beforeEach(() => {
  resetFlightsForTests(); unbindAccount(); bindAccount("user-a");
  applyCoachAction.mockReset().mockResolvedValue({ status: "applied" });
});
afterEach(cleanup);
describe("a composed card in the recipes hub", () => {
  it("asks for the same action when the same saved reply is shown again", async () => {
    show(FIRST, [rice, eggs]); const first = await tapCard("Log it", 1);
    show(FIRST, [rice, eggs]); expect((await tapCard("Log it", 1)).actionId).toBe(first.actionId);
  });
  it("gives two messages, two cards and two buttons their own actions", async () => {
    show(FIRST, [rice, eggs]);
    const ids = [await tapCard("Log it", 0), await tapCard("Log it", 1), await tapCard("Put it in Meal 2", 0)];
    show(SECOND, [rice, eggs]); ids.push(await tapCard("Log it", 0));
    expect(new Set(ids.map((a) => a.actionId)).size).toBe(4);
  });
  it("counts a card by its place in the reply, not among the cards it shows", async () => {
    show(FIRST, [composedMeal("Nothing found", { items: [] }), rice]); const only = await tapCard("Log it");
    show(FIRST, [rice]); expect((await tapCard("Log it")).actionId).not.toBe(only.actionId);
  });
  it("is one action while a card with no saved message is on screen", async () => {
    show(null, [rice]); const first = await tapCard("Log it"); expect(await tapCard("Log it")).toEqual(first);
  });
});
