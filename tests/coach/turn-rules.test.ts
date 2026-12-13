/** JG-002: the rules token a turn is asked under, and how it stays with the turn's actions. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialChatState, nextChatState } from "@/lib/coach/chat-state";
import { postTurnUnderRules, RULES_READ_MS, rulesOf } from "@/lib/coach/turn-rules";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachTurnRequest, CoachTurnResponse } from "@/lib/coach/types";
import { resetTestAccount } from "@/tests/helpers/account";

const mocks = vi.hoisted(() => ({ order: [] as string[], postTurn: vi.fn(), readRulesState: vi.fn() }));
vi.mock("@/lib/coach-client", () => ({ postTurn: mocks.postTurn }));
vi.mock("@/lib/foods/world/rules-version-client", () => ({ readRulesState: mocks.readRulesState }));

const OLD = { rulesVersion: 4, evidenceVersion: 9 };
const NEW = { rulesVersion: 5, evidenceVersion: 9 };
let n = 0;
const ask = (messageId = `message-${n += 1}`) => ({ messageId, text: "plan salmon" }) as CoachTurnRequest;
const account = await resetTestAccount();
const action = { kind: "add_slot_item", actionId: "a1", date: "2026-12-13", slot: "meal-1", flagged: [],
  item: { name: "Salmon" } } as unknown as CoachAction;
const answer: CoachTurnResponse = { threadId: "t1", suggestions: [], actions: [action], draft: null,
  deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "" },
  messages: [{ id: "m-assistant", role: "assistant", content: "Planned", seq: 2 }] } as CoachTurnResponse;

beforeEach(() => {
  mocks.order.length = 0;
  mocks.postTurn.mockReset().mockImplementation(async () => { mocks.order.push("post"); return answer; });
  mocks.readRulesState.mockReset().mockImplementation(async () => {
    mocks.order.push("rules"); return { token: OLD, world: "open" };
  });
});
afterEach(() => vi.useRealTimers());

describe("postTurnUnderRules", () => {
  it("reads the token before it posts the turn, and returns it with the answer", async () => {
    const result = await postTurnUnderRules(account, ask(), { onDraft: undefined });
    expect(mocks.order).toEqual(["rules", "post"]);
    expect(result).toMatchObject({ threadId: "t1", rules: OLD });
  });

  it("still asks, unstamped, when the token cannot be read or no account is bound", async () => {
    mocks.readRulesState.mockResolvedValue(null);
    expect((await postTurnUnderRules(account, ask())).rules).toBeNull();
    expect((await postTurnUnderRules(null, ask())).rules).toBeNull();
    expect(mocks.postTurn).toHaveBeenCalledTimes(2);
  });

  it("never holds the question up for a slow read", async () => {
    vi.useFakeTimers();
    mocks.readRulesState.mockReturnValue(new Promise(() => {}));
    const asked = postTurnUnderRules(account, ask());
    await vi.advanceTimersByTimeAsync(RULES_READ_MS - 1);
    expect(mocks.postTurn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect((await asked).rules).toBeNull();
  });

  it("a Retry keeps the first stamp: the server may answer with the turn it already saved", async () => {
    const request = ask();
    mocks.postTurn.mockRejectedValueOnce(new Error("offline"));
    await expect(postTurnUnderRules(account, request)).rejects.toThrow("offline");
    mocks.readRulesState.mockResolvedValue({ token: NEW, world: "open" });
    expect((await postTurnUnderRules(account, request)).rules).toEqual(OLD);
    expect((await postTurnUnderRules(account, ask())).rules).toEqual(NEW);
  });

  it("a first try with no stamp stays without one on Retry", async () => {
    const request = ask();
    mocks.readRulesState.mockResolvedValueOnce(null);
    mocks.postTurn.mockRejectedValueOnce(new Error("offline"));
    await expect(postTurnUnderRules(account, request)).rejects.toThrow("offline");
    expect((await postTurnUnderRules(account, request)).rules).toBeNull();
  });
});

describe("the ledger keeps the stamp", () => {
  const turn = (rules?: typeof OLD | null) => nextChatState(initialChatState("t1"),
    { type: "turn", response: { ...answer, ...(rules === undefined ? {} : { rules }) } });

  it("on the turn's own actions", () => {
    expect(turn(OLD).actions[0].rules).toEqual(OLD);
  });

  it("on an action tapped later on one of the reply's cards, and on no other reply's", () => {
    const tapped = (messageId: string) => nextChatState(turn(OLD), { type: "compose_action", messageId,
      action: { ...action, actionId: "tapped" } as CoachAction }).actions.at(-1);
    expect(tapped("m-assistant")?.rules).toEqual(OLD);
    expect(tapped("m-older")?.rules).toBeUndefined();
  });

  it("and none when the turn had none", () => {
    expect(turn(null).actions[0]).not.toHaveProperty("rules");
    expect(turn().actions[0]).not.toHaveProperty("rules");
  });

  it("a new conversation drops the old stamps", () => {
    expect(nextChatState(turn(OLD), { type: "reset" }).rulesByMessage).toBeUndefined();
  });

  it("an entry restored from the cache with no stamp, or a damaged one, has none", () => {
    expect(rulesOf({})).toBeNull();
    expect(rulesOf({ rules: { rulesVersion: "4" } })).toBeNull();
    expect(rulesOf({ rules: { ...OLD } })).toEqual(OLD);
  });
});
