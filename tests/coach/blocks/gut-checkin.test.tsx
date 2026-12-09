// @vitest-environment jsdom
/**
 * F-031: the coach offers a gut check-in as a card, with no live model call. The model's whole part
 * is one `gut_checkin` tool call; the server hydrates the block and the phone renders it. The write
 * is the user's tap: a `log_gut` the model emits by itself is refused at grounding, so nothing is
 * ever logged without that tap.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderBlock } from "@/components/coach/blocks";
import { coachActionWireSchema, groundActions, type CoachActionInput } from "@/lib/coach/actions";
import { isDirectBlockTool, runDirectBlockTool, type BlockHydrationContext } from "@/lib/coach/blocks";
import { validateToolCall } from "@/lib/coach/dispatch";
import { lookupTool } from "@/lib/coach/registry";
import type { CoachAction } from "@/lib/coach/actions";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

afterEach(() => cleanup());

const TODAY = "2026-12-08";

function hydration(): BlockHydrationContext {
  // The check-in reads nothing: an admin client that is ever touched fails the test.
  const admin = new Proxy({}, { get: () => { throw new Error("gut_checkin must not read"); } });
  return { admin: admin as BlockHydrationContext["admin"], userId: "u1", date: TODAY, tz: "UTC",
    context: null, profile: TEST_PROFILE, newId: () => "gut-block-1" };
}

describe("gut_checkin block tool", () => {
  it("is a registered read-only block tool the model may call once per turn", () => {
    expect(isDirectBlockTool("gut_checkin")).toBe(true);
    expect(lookupTool("gut_checkin")).toMatchObject({ effect: "read", maxCallsPerTurn: 1 });
    expect(validateToolCall("gut_checkin", {}).ok).toBe(true);
    expect(validateToolCall("gut_checkin", { date: "2026-12-07" }).ok).toBe(true);
  });

  it("hydrates a card for the turn's day, and the model is told only that a card was shown", async () => {
    const { block, data } = await runDirectBlockTool("gut_checkin", {}, hydration());
    expect(block).toEqual({ kind: "gut_checkin", v: 1, id: "gut-block-1", date: TODAY });
    expect(data).toEqual({ ok: true, block: "gut_checkin", date: TODAY });
  });

  it("asks about an earlier day when named, never a future one", async () => {
    const earlier = await runDirectBlockTool("gut_checkin", { date: "2026-12-06" }, hydration());
    expect(earlier.block).toMatchObject({ kind: "gut_checkin", date: "2026-12-06" });
    const future = await runDirectBlockTool("gut_checkin", { date: "2026-12-09" }, hydration());
    expect(future.block).toBeNull();
    expect(future.data).toMatchObject({ available: false });
  });

  it("renders Good, Iffy and Flare; one tap queues one log_gut with the reader's state", async () => {
    const { block } = await runDirectBlockTool("gut_checkin", {}, hydration());
    const queued: CoachAction[] = [];
    render(renderBlock(block, blockContext({ applyAction: (action) => { queued.push(action); } }))!);
    for (const name of [/good/i, /iffy/i, /flare/i]) expect(screen.getByRole("button", { name })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /flare/i }));
    for (const button of screen.queryAllByRole("button")) fireEvent.click(button);
    expect(queued).toEqual([{ kind: "log_gut", actionId: expect.any(String), flagged: [],
      date: TODAY, state: "flare" }]);
  });

  it("refuses a malformed block", () => {
    expect(renderBlock({ kind: "gut_checkin", v: 1, id: "x", date: "tomorrow" }, blockContext())).toBeNull();
  });
});

describe("log_gut from the model", () => {
  it("parses from the wire, then grounding refuses it: only the card's tap logs a check-in", async () => {
    const wire = coachActionWireSchema.safeParse({ kind: "log_gut", stringArgs: ["iffy"] });
    expect(wire.success).toBe(true);
    const ports = { searchFoods: async () => [], newActionId: () => "a1" };
    const { actions, clarifications } = await groundActions("u1",
      [wire.data as CoachActionInput], TEST_PROFILE, ports);
    expect(actions).toEqual([]);
    expect(clarifications).toHaveLength(1);
  });
});
