import { beforeEach, describe, expect, it } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { fetchTargets } from "@/lib/estimator-client";
import { TEST_USER } from "@/tests/helpers/account";

const macros = (kcal: number) => ({ kcal, protein: 135, fat: 70, carbs: 200 });
const targets = { id: "t1", mode: "grams" as const, raisedToFloor: false,
  resolved: { training: macros(2400), rest: macros(2100) } };
const answer = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });

describe("fetchTargets envelope", () => {
  it("unwraps a ready answer", async () => {
    expect(await fetchTargets(answer({ status: "ready", target: targets }))).toEqual(targets);
  });
  it("resolves null for needs_profile", async () => {
    expect(await fetchTargets(answer({ status: "needs_profile", target: null }))).toBeNull();
  });
  it("still reads the legacy bare shape", async () => {
    expect(await fetchTargets(answer(targets))).toEqual(targets);
  });
  it("rejects a malformed answer instead of returning it", async () => {
    await expect(fetchTargets(answer({ status: "ready", target: { id: "x" } }))).rejects.toThrow();
    await expect(fetchTargets(answer({ status: "other", target: null }))).rejects.toThrow();
    await expect(fetchTargets(answer({}))).rejects.toThrow();
  });
});
