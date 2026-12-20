// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { alreadyDone, USED_BEFORE } from "@/lib/coach/apply-shared";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { ResolvedSlot } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { composedMeal, FIRST, savedMessage, SECOND } from "../coach/fixtures/composed-cards";

const mocks = vi.hoisted(() => ({ postTurn: vi.fn(), requestPlanIdeas: vi.fn(), applyCoachAction: vi.fn() }));
vi.mock("@/lib/plan/ideas-client", async (orig) =>
  ({ ...(await orig<typeof import("@/lib/plan/ideas-client")>()), requestPlanIdeas: mocks.requestPlanIdeas }));
vi.mock("@/lib/coach-client", async (orig) =>
  ({ ...(await orig<typeof import("@/lib/coach-client")>()), postTurn: mocks.postTurn }));
vi.mock("@/lib/coach/apply-client", async (orig) =>
  ({ ...(await orig<typeof import("@/lib/coach/apply-client")>()), applyCoachAction: mocks.applyCoachAction }));
vi.mock("@/lib/recipe-access-client", async (orig) => ({ ...(await orig<typeof import("@/lib/recipe-access-client")>()),
  useRecipeAccess: () => ({ enabled: false, loading: false, unavailable: false, retry: vi.fn() }) }));
import PlanSheet from "@/components/PlanSheet";

const SLOT: ResolvedSlot = { slot: "meal-2", label: "Meal 2", time: "12:30", meal: null, components: [],
  macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, eaten: false };
const rice = composedMeal("Rice bowl"), eggs = composedMeal("Egg wrap"), PLACE = "Put it in Meal 2";
beforeEach(async () => {
  await resetTestAccount(); mocks.postTurn.mockReset();
  mocks.requestPlanIdeas.mockReset().mockResolvedValue({ cards: [composedMeal("Chip idea")], chip: "choose", serverMs: 1,
    provenance: { ai: false, source: "app" } });
  mocks.applyCoachAction.mockReset().mockResolvedValue({ status: "failed", reason: "Try again." });
});
afterEach(cleanup);
async function open() {
  cleanup(); const sheet = { onClose: vi.fn(), onPlaced: vi.fn() };
  render(<PlanSheet date="2026-10-12" slot={SLOT} target={{ kcal: 620, protein: 45, carbs: 70, fat: 18 }} {...sheet} />);
  await screen.findByRole("button", { name: PLACE }); return sheet;
}
async function reply(messageId: string, composed: ComposedMeal[]) {
  mocks.postTurn.mockResolvedValue({ threadId: "thread-1", messages: [savedMessage(messageId, composed)], composed,
    suggestions: [], actions: [], draft: null });
  await open();
  fireEvent.change(screen.getByRole("textbox", { name: "Ask for a meal idea" }), { target: { value: "a bowl" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("button", { name: `Not this: ${composed[0].wish}` });
}
async function place(card = 0): Promise<CoachAction> {
  const before = mocks.applyCoachAction.mock.calls.length;
  await waitFor(() => expect((screen.getAllByRole("button", { name: PLACE })[card] as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getAllByRole("button", { name: PLACE })[card]);
  await waitFor(() => expect(mocks.applyCoachAction).toHaveBeenCalledTimes(before + 1));
  return mocks.applyCoachAction.mock.lastCall![0] as CoachAction;
}
describe("Plan sheet card action ids (JG-012)", () => {
  it("keeps ids stable per reply/card, distinct across replies/cards, and unaffected by Not this", async () => {
    await reply(FIRST, [rice, eggs]); const f0 = await place(0), f1 = await place(1);
    await reply(FIRST, [rice, eggs]); expect(await place(1)).toEqual(f1);
    await reply(SECOND, [rice, eggs]);
    expect(new Set([f0.actionId, f1.actionId, (await place(0)).actionId]).size).toBe(3);
    await reply(FIRST, [rice, eggs]); const sId = (await place(1)).actionId;
    fireEvent.click(screen.getByRole("button", { name: `Not this: ${rice.wish}` }));
    expect((await place(0)).actionId).toBe(sId);
  });
  it("reports already-used cards as info while staying open, and keeps quick-pick ids per mount", async () => {
    mocks.applyCoachAction.mockResolvedValue(alreadyDone()); const sheet = await open(); await place();
    const notice = (await screen.findByText(USED_BEFORE)).closest<HTMLElement>(".notice")!;
    expect([notice.getAttribute("role"), notice.dataset.tone, notice.querySelector("button"),
      sheet.onPlaced.mock.calls.length, sheet.onClose.mock.calls.length]).toEqual(["status", "info", null, 0, 0]);
    mocks.applyCoachAction.mockResolvedValue({ status: "failed", reason: "Try again." });
    await open(); const first = await place(); expect(await place()).toEqual(first);
    await open(); expect((await place()).actionId).not.toBe(first.actionId);
  });
});
