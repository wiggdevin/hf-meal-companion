import { beforeEach, expect, it, vi } from "vitest";
import type { FoodHit } from "@/lib/coach/executors";
const generateGrounded = vi.fn();
vi.mock("@/lib/ai/gemini-grounded", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/gemini-grounded")>()), generateGrounded,
}));
const { runLookup } = await import("@/lib/server/lookup-lane");
const admin = {} as never;
const hit = (over: Partial<FoodHit> = {}): FoodHit => ({
  foodRefId: "food-1", name: "Wheat Thins", brand: null, kcalPer100g: 480, prefStatus: null,
  catalogFoodRevisionId: 11, ...over,
});
const okText = (text: string) => ({ text, groundingMetadata: null, inputTokens: 1, outputTokens: 1, webSearchQueries: 0 });
beforeEach(() => { generateGrounded.mockReset(); });
it.each([
  ["first_person subject", "my sore stomach", {}, null, "first_person"],
  ["allergen context", "peanut butter cups", { allergens: ["peanut"] }, null, "allergy"],
  ["no hits", "some random snack nobody sells", {}, [] as FoodHit[], "unresolved"],
  ["non-catalog hit", "Wheat Thins", {}, [hit({ foodRefId: null, brand: null, catalogFoodRevisionId: null })], "unresolved"],
  ["user-authored food", "Wheat Thins", {},
    [hit({ foodRefId: "user-ref", name: "Wheat Thins", brand: "Sam kidney diet", catalogFoodRevisionId: null })], "unresolved"],
])("refuses %s without a model call", async (_l, subject, ctx, hits, refusal) => {
  const searchFoods = vi.fn(async () => hits ?? []);
  expect(await runLookup(admin, "u1", subject, { searchFoods }, ctx)).toEqual({ ok: false, subject, refusal });
  if (hits === null) expect(searchFoods).not.toHaveBeenCalled();
  else if (hits.length === 0) expect(searchFoods).toHaveBeenCalledWith("u1", subject, 2);
  expect(generateGrounded).not.toHaveBeenCalled();
});
it("skips user-authored hits, sends only catalog name, and accepts catalog brand without food ref", async () => {
  generateGrounded.mockResolvedValue(okText("A wheat cracker."));
  const hits = [hit({ foodRefId: "user-ref", name: "wheat thins for my IBS", catalogFoodRevisionId: null }),
    hit({ foodRefId: "food-1", name: "Wheat Thins, Original", catalogFoodRevisionId: 11 })];
  expect(await runLookup(admin, "u1", "wheat thins", { searchFoods: vi.fn(async () => hits) }))
    .toMatchObject({ ok: true, resolvedName: "Wheat Thins, Original", foodRefId: "food-1" });
  const call = generateGrounded.mock.calls[0][0];
  expect([call.payload.parts.at(-1)?.text, call.timeoutMs]).toEqual(["Wheat Thins, Original", 8_000]);
  generateGrounded.mockResolvedValue(okText("A grilled sandwich."));
  expect(await runLookup(admin, "u1", "Chick-fil-A sandwich",
    { searchFoods: vi.fn(async () => [hit({ foodRefId: null, brand: "Chick-fil-A" })]) }))
    .toMatchObject({ ok: true, foodRefId: null, brand: "Chick-fil-A" });
});
it("returns unavailable on rejection/timeout and forwards signal while capping evidence", async () => {
  const searchFoods = vi.fn(async () => [hit()]);
  generateGrounded.mockRejectedValue(new Error("the provider did not answer within 8000ms"));
  expect(await runLookup(admin, "u1", "Wheat Thins", { searchFoods }))
    .toEqual({ ok: false, subject: "Wheat Thins", refusal: "unavailable" });
  generateGrounded.mockImplementation(() => new Promise((_r, reject) =>
    setTimeout(() => reject(Object.assign(new Error("timed out"), { name: "AbortError" })), 5)));
  const started = Date.now();
  expect(await runLookup(admin, "u1", "Wheat Thins", { searchFoods }))
    .toEqual({ ok: false, subject: "Wheat Thins", refusal: "unavailable" });
  expect(Date.now() - started).toBeLessThan(200);
  generateGrounded.mockResolvedValue(okText("This snack is peanut-free."));
  const turn = new AbortController();
  const out = await runLookup(admin, "u1", "Wheat Thins", { searchFoods }, {}, { signal: turn.signal });
  expect(generateGrounded.mock.calls.at(-1)![0].signal).toBe(turn.signal);
  expect(out).toMatchObject({ ok: true, answer: "This snack is peanut-free." });
  if (out.ok) expect(out.evidence).toEqual({ level: "no_evidence", labelComplete: false });
});
