import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { baseTurnPorts, fakeTurnDb, TURN_REQ, type Writes } from "./_w4c3_reply_harness";

const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
afterEach(() => vi.unstubAllEnvs());

const PHOTOS = "They can send you a photo of the food";
async function told(over: { surface?: "recipes"; connected?: boolean } = {}) {
  resetRateLimits();
  const writes: Writes = { rows: [] }, generate = vi.fn().mockResolvedValue({ kind: "final", text: "Hello." }), { connected, ...req } = over;
  await runTurn(fakeTurnDb({}, writes), fakeTurnDb({}, writes), "u1", { ...TURN_REQ, text: "Should I send you a photo of my oats?", ...req },
    { generate: generate as never, ports: baseTurnPorts, now: () => 0, newId: () => crypto.randomUUID(), ...(connected ? { connected } : {}) });
  return JSON.stringify(generate.mock.calls[0]);
}

describe("what the coach knows about photos", () => {
  it("is that they can send one here, where the chat takes photos", async () => {
    vi.stubEnv("CAPTURE_METHODS", "text,photo");
    expect(await told()).toContain(PHOTOS);
  });

  it("is nothing where they cannot send one", async () => {
    vi.stubEnv("CAPTURE_METHODS", "text");
    expect(await told()).not.toContain(PHOTOS);
    vi.stubEnv("CAPTURE_METHODS", "text,photo");
    expect([(await told({ surface: "recipes" })).includes(PHOTOS), (await told({ connected: true })).includes(PHOTOS)]).toEqual([false, false]);
  });

  it("logs a meal that they are about to eat, by parts that their food rules allow", async () => {
    const prompt = await told();
    expect(prompt).toContain("they asked for the log");
    expect(prompt).toContain("have to guess is one that YOUR CONSTRAINTS allow");
  });
});
