/** JG-002: how the server's rules stamp stays with a turn's actions on the phone. */
import { describe, expect, it } from "vitest";
import { initialChatState, nextChatState } from "@/lib/coach/chat-state";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { parseRulesStamp, pastBoundary, type RulesStamp } from "@/lib/foods/world/rules-stamp";

const OLD: RulesStamp = { rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null };
const action = { kind: "add_slot_item", actionId: "a1", date: "2026-12-13", slot: "meal-1", flagged: [],
  item: { name: "Salmon" } } as unknown as CoachAction;
const answer: CoachTurnResponse = { threadId: "t1", suggestions: [], actions: [action], draft: null,
  deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "" },
  messages: [{ id: "m-assistant", role: "assistant", content: "Planned", seq: 2 }] } as CoachTurnResponse;
const turn = (rules?: RulesStamp | null) => nextChatState(initialChatState("t1"),
  { type: "turn", response: { ...answer, ...(rules === undefined ? {} : { rules }) } });

describe("the ledger keeps the stamp", () => {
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
});

describe("parseRulesStamp", () => {
  it.each([
    ["nothing", undefined], ["a damaged counter", { ...OLD, rulesVersion: "4" }],
    ["no boundary: a stamp of before the boundary was kept", { rulesVersion: 4, evidenceVersion: 9 }],
    ["an unreadable boundary", { ...OLD, ruleBoundaryAt: "soon" }],
  ])("reads %s as no stamp", (_name, raw) => expect(parseRulesStamp(raw)).toBeNull());

  it("keeps a whole stamp, and the boundary is passed at its instant", () => {
    const dated = { ...OLD, ruleBoundaryAt: "2026-12-14T00:00:00.000Z" };
    expect(parseRulesStamp(dated)).toEqual(dated);
    expect(pastBoundary(dated, Date.parse("2026-12-13T23:59:59.999Z"))).toBe(false);
    expect(pastBoundary(dated, Date.parse(dated.ruleBoundaryAt))).toBe(true);
    expect(pastBoundary(OLD, Date.now())).toBe(false);
  });
});
