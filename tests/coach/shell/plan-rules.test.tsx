// @vitest-environment jsdom
/** JG-002: a plan write goes through only under the rules its answer was judged under. */
import "fake-indexeddb/auto";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetApplyState } from "@/lib/coach/apply-client";
import type { CoachAction } from "@/lib/coach/actions";
import type { CachedAction } from "@/lib/coach-client";
import { bindTestAccount, findTap, makeTurn, renderShell, SHELL_THREAD, tap } from "./_w4c3_shell_harness";
const mocks = vi.hoisted(() => ({
  postTurn: vi.fn(), getThread: vi.fn(), saveMealEdit: vi.fn(),
  cached: { messages: [] as unknown[], actions: [] as unknown[] },
  current: { rulesVersion: 4, evidenceVersion: 9 } as object | null,
}));
vi.mock("@/lib/coach-client", async (o) => ({
  ...await o<typeof import("@/lib/coach-client")>(), fetchOlder: vi.fn(), getThread: mocks.getThread,
  postTurn: mocks.postTurn, readCache: () => mocks.cached, writeCache: vi.fn(),
}));
vi.mock("@/lib/coach/shown-day-client", () => ({ readShownDay: async () => undefined }));
vi.mock("@/lib/foods/world/rules-version-client", () => ({
  readRulesState: async () => mocks.current && { token: mocks.current, world: "open", ruleBoundaryAt: null },
}));
vi.mock("@/lib/sync/idb", async (o) => ({ ...await o<typeof import("@/lib/sync/idb")>(), getRow: async () => undefined }));
vi.mock("@/lib/plan-day-client", () => ({ saveMealEdit: mocks.saveMealEdit }));
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...await o<typeof import("@/lib/coach/undo-client")>(), startRecording: vi.fn() }));
vi.mock("@/lib/coach/apply-shared", async (o) => ({ ...await o<typeof import("@/lib/coach/apply-shared")>(),
  slotContext: () => ({ baseMealId: "m", components: [], planned: [], previous: null }) }));
const [msg, msg2] = [2, 4].map((seq) => ({ id: `assistant-${seq}`, role: "assistant" as const, content: "Planned it.", seq }));
const action = { actionId: "plan-1", kind: "set_slot_meal", date: "2026-12-13", slot: "meal-1", flagged: [],
  items: [{ name: "Salmon, cooked", grams: 150, verdict: "allowed", kcalPer100g: 200,
    foodRefId: "11111111-1111-4111-8111-111111111111", catalogFoodRevisionId: 71,
    proteinPer100g: 22, carbsPer100g: 0, fatPer100g: 12 }] } as CoachAction;
const STAMP = { rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null };
const MOVED = { rulesVersion: 4, evidenceVersion: 10 };
const ask = (after: () => void = () => {}, rules: object | null | undefined = STAMP) => {
  mocks.postTurn.mockImplementation(async () => {
    after(); return makeTurn({ rules: rules as never, actions: [action], messages: [msg] });
  });
  renderShell({ ask: "plan salmon", clickAsk: true });
};
beforeEach(() => {
  localStorage.clear(); resetApplyState(); bindTestAccount(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  Object.assign(mocks, { cached: { messages: [], actions: [] }, current: { rulesVersion: 4, evidenceVersion: 9 } });
  mocks.saveMealEdit.mockReset().mockResolvedValue(undefined); mocks.postTurn.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it.each([
  ["no rule moved", () => {}, STAMP, null],
  ["evidence moved", () => { mocks.current = MOVED; }, { ...MOVED, ruleBoundaryAt: null }, null],
  ["rule changed", () => { mocks.current = { rulesVersion: 5, evidenceVersion: 9 }; }, STAMP, /changed since/],
  ["rules unreadable", () => { mocks.current = null; }, STAMP, /can’t check your food rules/],
])("plan rule check: %s", async (_n, after, rules, blocked) => {
  ask(after, rules);
  if (!blocked) await waitFor(() => expect(mocks.saveMealEdit).toHaveBeenCalledOnce());
  else { await screen.findAllByText(blocked); expect(mocks.saveMealEdit).not.toHaveBeenCalled(); }
});
it("no stamp writes nothing; asking again plans the meal", async () => {
  ask(undefined, null); await screen.findAllByText(/Ask for it again/); expect(mocks.saveMealEdit).not.toHaveBeenCalled();
  mocks.postTurn.mockResolvedValue(makeTurn({ actions: [{ ...action, actionId: "plan-2" }], messages: [msg2], rules: STAMP }));
  tap("Ask"); await waitFor(() => expect(mocks.saveMealEdit).toHaveBeenCalledOnce());
});
it.each([["old entry with no stamp", undefined, 0], ["entry stamped under current rules", STAMP, 1]] as const)(
  "reloaded conversation, Retry: %s", async (_n, rules, writes) => {
    mocks.cached = { messages: [msg], actions: [{ action, status: "pending", messageId: msg.id,
      ...(rules ? { rules: { ...rules } } : {}) } satisfies CachedAction] };
    mocks.getThread.mockResolvedValue({ messages: [msg], suggestions: [], actions: [], draft: null });
    renderShell({ threadId: SHELL_THREAD }); await findTap("Retry");
    if (writes === 0) await screen.findAllByText(/Ask for it again/);
    else await waitFor(() => expect(mocks.saveMealEdit).toHaveBeenCalledOnce());
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(writes);
  });
