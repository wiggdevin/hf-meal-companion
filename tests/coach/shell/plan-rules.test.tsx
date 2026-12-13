// @vitest-environment jsdom

/**
 * JG-002, whole screen with the real dispatcher: a plan write goes through only under the rules its
 * answer was judged under. The server puts them on the answer; `current` is its token at the tap.
 */
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CoachShell from "@/components/coach/CoachShell";
import { resetApplyState } from "@/lib/coach/apply-client";
import type { CoachAction } from "@/lib/coach/actions";
import type { CachedAction } from "@/lib/coach-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";

const mocks = vi.hoisted(() => ({ postTurn: vi.fn(), getThread: vi.fn(), saveMealEdit: vi.fn(),
  cached: { messages: [] as unknown[], actions: [] as unknown[] },
  current: { rulesVersion: 4, evidenceVersion: 9 } as object | null }));
vi.mock("@/lib/coach-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach-client")>(),
  fetchOlder: vi.fn(), getThread: mocks.getThread, postTurn: mocks.postTurn,
  readCache: () => mocks.cached, writeCache: vi.fn(),
}));
vi.mock("@/lib/foods/world/rules-version-client", () => ({
  readRulesState: async () => mocks.current && { token: mocks.current, world: "open", ruleBoundaryAt: null },
}));
vi.mock("@/lib/sync/idb", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/sync/idb")>(), getRow: async () => undefined,
}));
vi.mock("@/lib/plan-day-client", () => ({ saveMealEdit: mocks.saveMealEdit }));
vi.mock("@/lib/coach/undo-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/undo-client")>(), startRecording: vi.fn(),
}));
vi.mock("@/lib/coach/apply-shared", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/apply-shared")>(),
  slotContext: () => ({ baseMealId: "m", components: [], planned: [], previous: null }),
}));

const THREAD = "4f1b1a2c-0000-4000-8000-000000000001";
const plan: CoachAction = { actionId: "plan-1", kind: "set_slot_meal", date: "2026-12-13", slot: "meal-1",
  flagged: [], items: [{ name: "Salmon, cooked", grams: 150, verdict: "allowed", kcalPer100g: 200,
    foodRefId: "11111111-1111-4111-8111-111111111111", catalogFoodRevisionId: 71,
    proteinPer100g: 22, carbsPer100g: 0, fatPer100g: 12 }] } as CoachAction;
const reply = { id: "assistant-2", role: "assistant", content: "Planned it.", seq: 2 };

beforeEach(() => {
  localStorage.clear(); resetApplyState(); unbindAccount(); bindAccount("user-1");
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  mocks.cached = { messages: [], actions: [] };
  mocks.current = { rulesVersion: 4, evidenceVersion: 9 };
  mocks.saveMealEdit.mockReset().mockResolvedValue(undefined);
  mocks.postTurn.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const STAMP = { rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null };

/** Ask. The answer carries `rules`; `after` happens on the server before the write. */
function ask(after: () => void = () => {}, rules: object | null | undefined = STAMP) {
  mocks.postTurn.mockImplementation(async () => {
    after();
    return { rules, threadId: THREAD, suggestions: [], actions: [plan], draft: null, deflected: false,
      toolsUsed: [], model: { provider: "gemini", modelId: "" }, messages: [reply] };
  });
  render(<CoachShell userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()}
    toolbar={(controls) => <button type="button" onClick={() => controls.sendText("plan salmon")}>Ask</button>} />);
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
}

it("plans the meal when no rule moved", async () => {
  ask();
  await waitFor(() => expect(mocks.saveMealEdit).toHaveBeenCalledOnce());
});

it("writes nothing when a rule changed after the answer was judged", async () => {
  ask(() => { mocks.current = { rulesVersion: 5, evidenceVersion: 9 }; });
  await screen.findAllByText(/changed since/);
  expect(mocks.saveMealEdit).not.toHaveBeenCalled();
});

it("writes nothing when the rules cannot be read at the apply", async () => {
  ask(() => { mocks.current = null; });
  await screen.findAllByText(/can’t check your food rules/);
  expect(mocks.saveMealEdit).not.toHaveBeenCalled();
});

it("a turn that looked a new food up carries the clock it moved, and plans the meal", async () => {
  const moved = { rulesVersion: 4, evidenceVersion: 10 };
  ask(() => { mocks.current = moved; }, { ...moved, ruleBoundaryAt: null });
  await waitFor(() => expect(mocks.saveMealEdit).toHaveBeenCalledOnce());
});

it("an answer with no stamp writes nothing, and asking again plans the meal", async () => {
  ask(undefined, null);
  await screen.findAllByText(/Ask for it again/);
  expect(mocks.saveMealEdit).not.toHaveBeenCalled();
  mocks.postTurn.mockResolvedValue({ threadId: THREAD, suggestions: [], draft: null, deflected: false,
    actions: [{ ...plan, actionId: "plan-2" }], toolsUsed: [], model: { provider: "gemini", modelId: "" },
    messages: [{ ...reply, id: "assistant-4", seq: 4 }], rules: STAMP });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  await waitFor(() => expect(mocks.saveMealEdit).toHaveBeenCalledOnce());
});

it.each([
  ["an old entry with no stamp", undefined, 0],
  ["an entry stamped under the current rules", STAMP, 1],
] as const)("a reloaded conversation, Retry: %s", async (_name, rules, writes) => {
  mocks.cached = { messages: [reply], actions: [{ action: plan, status: "pending",
    messageId: reply.id, ...(rules ? { rules: { ...rules } } : {}) } satisfies CachedAction] };
  mocks.getThread.mockResolvedValue({ messages: [reply], suggestions: [], actions: [], draft: null });
  render(<CoachShell userId="user-1" threadId={THREAD} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  if (writes === 0) await screen.findAllByText(/Ask for it again/);
  else await waitFor(() => expect(mocks.saveMealEdit).toHaveBeenCalledOnce());
  expect(mocks.saveMealEdit).toHaveBeenCalledTimes(writes);
});
