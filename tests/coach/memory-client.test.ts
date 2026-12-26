// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { changeCoachMemory, readCoachMemory } from "@/lib/coach/memory-client";
import { accountHandle, bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

const FACT = { id: "f1", topic: "life", text: "Trains at noon", basis: "typed", learnedAt: "2026-12-20T12:00:00Z", rev: 1 }, MEMORY = { learning: true, facts: [FACT] };
const fetchMock = vi.fn();
beforeEach(() => { unbindAccount(); markAccountReady(bindAccount(TEST_USER)); vi.stubGlobal("fetch", fetchMock); fetchMock.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const answers = (body: unknown, status = 200) => fetchMock.mockResolvedValueOnce(Response.json(body, { status }));

it("reads the memory, and tells a missing storage from a failure", async () => {
  answers({ memory: MEMORY }); expect(await readCoachMemory(accountHandle())).toEqual({ state: "read", memory: MEMORY, patterns: [] });
  const guess = { key: "train-days:1", topic: "training", text: "Usually trains on Mondays", seen: "In 7 or more of the last 8 weeks" };
  answers({ memory: MEMORY, patterns: [guess, { ...guess, text: "" }, null] }); expect(await readCoachMemory(accountHandle()), "a broken guess costs nothing").toMatchObject({ state: "read", patterns: [guess] });
  answers({ error: "unavailable" }, 503); expect(await readCoachMemory(accountHandle())).toEqual({ state: "unavailable" });
  answers({ error: "busy" }, 503); expect(await readCoachMemory(accountHandle()), "a busy server can be asked again").toEqual({ state: "failed" });
  answers({ error: "internal" }, 500); expect(await readCoachMemory(accountHandle())).toEqual({ state: "failed" });
  for (const bad of [{}, { memory: { learning: true, facts: [{ ...FACT, text: "" }] } }, { memory: { ...MEMORY, learning: null } }, { memory: { learning: true, facts: [{ ...FACT, topic: "secret" }] } }]) {
    answers(bad); expect(await readCoachMemory(accountHandle()), JSON.stringify(bad)).toEqual({ state: "failed" });
  }
  fetchMock.mockRejectedValueOnce(new TypeError("network")); expect(await readCoachMemory(accountHandle())).toEqual({ state: "failed" });
});
it("sends one change and believes only a full answer", async () => {
  answers({ status: "kept", memory: MEMORY });
  expect(await changeCoachMemory(accountHandle(), { op: "remove", id: "f1", rev: 1 })).toEqual({ state: "done", status: "kept", memory: MEMORY });
  expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toEqual({ op: "remove", id: "f1", rev: 1 });
  answers({ error: "memory_off" }, 409); expect(await changeCoachMemory(accountHandle(), { op: "add", id: "f1", text: "x" })).toEqual({ state: "off" });
  answers({ status: "maybe", memory: MEMORY }); expect(await changeCoachMemory(accountHandle(), { op: "clear" })).toEqual({ state: "failed" });
  answers({ error: "fact_food_rule" }, 422); expect(await changeCoachMemory(accountHandle(), { op: "clear" })).toEqual({ state: "refused", why: "food_rule" });
  answers({ error: "busy" }, 503); expect(await changeCoachMemory(accountHandle(), { op: "clear" })).toEqual({ state: "failed" });
});
it("asks nothing of the server while offline", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  expect([await readCoachMemory(accountHandle()), await changeCoachMemory(accountHandle(), { op: "clear" })]).toEqual([{ state: "offline" }, { state: "offline" }]);
  expect(fetchMock).not.toHaveBeenCalled();
});
