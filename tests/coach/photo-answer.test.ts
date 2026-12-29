import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachTurnRequest } from "@/lib/coach/types";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { baseTurnPorts, fakeTurnDb, TURN_REQ, type Writes } from "./_w4c3_reply_harness";

const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
afterEach(() => vi.unstubAllEnvs());

const PHOTOS = "They can send you a photo of the food", NO_PHOTOS = "This chat takes no photos";
/** Only the chat that has the plus button sends `showsMemory`. */
async function told(over: { surface?: "recipes" | "plan"; connected?: boolean; showsMemory?: boolean; scope?: CoachTurnRequest["scope"] } = {}) {
  resetRateLimits();
  const writes: Writes = { rows: [] }, generate = vi.fn().mockResolvedValue({ kind: "final", text: "Hello." }), { connected, ...req } = over;
  await runTurn(fakeTurnDb({}, writes), fakeTurnDb({}, writes), "u1", { ...TURN_REQ, text: "Should I send you a photo of my oats?", showsMemory: true, ...req },
    { generate: generate as never, ports: baseTurnPorts, now: () => 0, newId: () => crypto.randomUUID(), ...(connected ? { connected } : {}) });
  return JSON.stringify(generate.mock.calls[0]);
}

describe("what the coach knows about photos", () => {
  const knows = async (over?: Parameters<typeof told>[0]) => { const prompt = await told(over); return [prompt.includes(PHOTOS), prompt.includes(NO_PHOTOS)]; };

  it("is that they can send one here, where the chat takes photos", async () => {
    vi.stubEnv("CAPTURE_METHODS", "text,photo");
    expect(await knows()).toEqual([true, false]);
  });

  it("is that they cannot, everywhere else", async () => {
    vi.stubEnv("CAPTURE_METHODS", "text");
    expect(await knows()).toEqual([false, true]);
    vi.stubEnv("CAPTURE_METHODS", "text,photo");
    expect([await knows({ surface: "recipes" }), await knows({ connected: true })]).toEqual([[false, true], [false, true]]);
  });

  it("is that they cannot from a box or a chat that can attach none", async () => {
    vi.stubEnv("CAPTURE_METHODS", "text,photo");
    // The Avoids question box sends no surface, and no attachments either.
    expect([await knows({ showsMemory: undefined }), await knows({ surface: "plan" }), await knows({ scope: { kind: "component", slotId: "meal-1", date: "2026-09-11" } })])
      .toEqual([[false, true], [false, true], [false, true]]);
  });

  it("logs a meal that they are about to eat, and asks where their food rules turn on a part", async () => {
    const prompt = await told();
    expect(prompt).toContain("they asked for the log");
    // What they ate is never chosen from their food rules.
    expect(prompt).toContain("Never pick a part from YOUR CONSTRAINTS");
    expect(prompt).toContain("ask which one it was");
    expect(prompt).toContain("the dish is always made with");
  });
});
