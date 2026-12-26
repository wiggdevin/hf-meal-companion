// @vitest-environment jsdom
/** The marks of an answer reach the phone with the id of that answer: all of them are of the meals that were there before the first one. */
import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { bindTestAccount, makeTurn, renderShell, sendViaDock } from "./_w4c3_shell_harness";

const mocks = vi.hoisted(() => ({ postTurn: vi.fn(), applyCoachAction: vi.fn() })), USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
vi.mock("@/lib/coach/shown-day-client", () => ({ readShownDay: async () => undefined }));
vi.mock("@/lib/coach-client", async (o) => ({ ...await o<typeof import("@/lib/coach-client")>(), postTurn: mocks.postTurn, getThread: vi.fn(() => new Promise(() => {})), readCache: () => ({ messages: [], actions: [] }), writeCache: vi.fn() }));
vi.mock("@/lib/coach/apply-client", async (o) => ({ ...await o<typeof import("@/lib/coach/apply-client")>(), applyCoachAction: mocks.applyCoachAction }));
afterEach(cleanup);

it("sends each mark with the answer that it came in", async () => {
  bindTestAccount(USER); mocks.applyCoachAction.mockResolvedValue({ status: "applied", notices: [] });
  const mark = (slot: string) => ({ kind: "mark_eaten", actionId: crypto.randomUUID(), date: "2026-10-08", slot, flagged: [] });
  mocks.postTurn.mockImplementation(async () => makeTurn({ actions: [mark("meal-1"), mark("meal-2")] as never, messages: [{ id: "answer-1", role: "assistant", content: "Marked both.", seq: 2 }] as never }));
  renderShell({ userId: USER }); sendViaDock("I ate breakfast and lunch yesterday");
  await waitFor(() => expect(mocks.applyCoachAction).toHaveBeenCalledTimes(2));
  expect(mocks.applyCoachAction.mock.calls.map(([a, ctx]) => [a.slot, ctx.messageId])).toEqual([["meal-1", "answer-1"], ["meal-2", "answer-1"]]);
});
