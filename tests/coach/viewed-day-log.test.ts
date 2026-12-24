// "log 2 cups" and "I weigh 128 lb" on the fast path go to the day on screen, as on the model path. A day in the words wins.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scopeForLocation } from "@/components/dock/chat-scope";
import { actionSpecFor } from "@/lib/coach/actions";
import { extractNumbers } from "@/lib/coach/intent";
import { turnStepWireSchemaFor } from "@/lib/coach/turn";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "@/tests/coach/_w4c1_db";

const REAL = "2026-10-04", NOW = `${REAL}T18:00:00.000Z`;
const ASKS = { log_water: "log 2 cups of water", log_weight: "I weigh 128 lb" } as const;
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
afterEach(() => { vi.unstubAllEnvs(); });

/** The action date and the reply of the real turn, with Today open on `page`. `fast` false sends the turn to a stub model. */
async function ask(page: string, intent: keyof typeof ASKS, { fast = true, text = ASKS[intent] as string, now = NOW } = {}) {
  const read = actionSpecFor(intent)!.intent!.extract({ numbers: extractNumbers(text), raw: {} as never, message: text });
  const generate = vi.fn(async () => turnStepWireSchemaFor(page).parse({ kind: "final", text: "Logging it.",
    actions: [{ kind: intent, numericArgs: [intent === "log_water" ? 480 : 58.06] }] }));
  const out = await runFakeTurn(makeFakeDb().client, "user-1", { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000201", text,
    now, tz: "UTC", scope: scopeForLocation("/", page === REAL ? "" : `?d=${page}`, REAL) } as never, {
    classifyIntent: vi.fn().mockResolvedValue(fast ? { intent, confidence: 0.99, args: read.args, argConfidence: read.argConfidence, raw: {} } : null) as never,
    generate: generate as never, ports: emptyCoachPorts as never, now: () => Date.parse(now) });
  expect([out.fastPath === true, generate.mock.calls.length]).toEqual(fast ? [true, 0] : [false, 1]);
  return { reply: out.messages.at(-1)!.content, logged: (out.actions as unknown as { kind: string; date?: string }[]).map((a) => [a.kind, a.date]) };
}
const loggedOn = async (...args: Parameters<typeof ask>) => (await ask(...args)).logged;

describe.each(["log_water", "log_weight"] as const)("%s from the fast path", (intent) => {
  it("names the day on screen, like the model path", async () => {
    expect(await loggedOn("2026-10-02", intent)).toEqual([[intent, "2026-10-02"]]);
    expect(await loggedOn("2026-10-02", intent, { fast: false })).toEqual([[intent, "2026-10-02"]]);
  });
  it("names today when a future day is on screen, because nothing can be logged there", async () => {
    expect(await loggedOn("2026-10-05", intent)).toEqual([[intent, REAL]]);
  });
  it("names the day it was asked on, so a card applied after midnight keeps it", async () => {
    expect(await loggedOn(REAL, intent, { now: `${REAL}T23:59:50.000Z` })).toEqual([[intent, REAL]]);
  });
  it("says the day in the reply when it is not today", async () => {
    expect((await ask("2026-10-02", intent)).reply).toContain(" for Fri, Oct 2.");
    expect((await ask(REAL, intent)).reply).not.toContain(" for ");
  });
});

describe.each(["2026-10-02", REAL, "2026-10-08"])("a day in the words, with %s on screen", (page) => {
  it.each([
    ["log_water", "log 2 cups of water today", REAL], ["log_water", "I just drank 2 cups of water", REAL],
    ["log_weight", "I weigh 128 lb today", REAL], ["log_weight", "this morning I weighed 128 lb", REAL], ["log_weight", "I weigh 128 lb now", REAL],
    ["log_water", "log 2 cups of water yesterday", "2026-10-03"], ["log_weight", "I weighed 128 lb yesterday", "2026-10-03"],
  ] as const)("%s: %s", async (intent, text, date) => {
    expect(await loggedOn(page, intent, { text })).toEqual([[intent, date]]);
  });
});

it("reads \"just 2 cups\" as an amount, not as a time", async () => {
  expect(await loggedOn("2026-10-02", "log_water", { text: "log just 2 cups of water" })).toEqual([["log_water", "2026-10-02"]]);
});
