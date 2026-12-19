import { describe, expect, it } from "vitest";
import { getProfile, getRuleReviewStatus, putProfile } from "./constraints";
import { HttpError } from "@/lib/server/auth";
import { constraintsPutSchema } from "@/lib/coach/types";
import { err, ok, stubClient, type Row } from "@/tests/helpers/coloc/lib/server/_harness";

const ROW = { rev: 2, conditions: [], notes: null, avoid_allergens: ["gluten"], avoid_food_ref_ids: [],
  banned_categories: [], custom_rules: [], rule_review_required: true, rule_reviewed_at: null };
const ABORT = err({ message: "AbortError", code: "20", details: "", hint: "" });
const readClient = (res: ReturnType<typeof ok> | ReturnType<typeof err>,
  onAbortSignal: false | ((s: AbortSignal) => void) = () => {}) => stubClient(() => res, { onAbortSignal }) as never;

describe("getProfile", () => {
  it.each([
    ["applies the caller's abort signal when given", true],
    ["reads with no abort signal when omitted", false],
  ])("%s", async (_l, pass) => {
    let seen: AbortSignal | undefined; const ac = new AbortController();
    await getProfile(readClient(ok(ROW), (s) => { seen = s; }), "u1", pass ? ac.signal : undefined);
    expect(seen).toBe(pass ? ac.signal : undefined);
  });
  it("still reads, unbounded, when the client has no abortSignal method", async () => {
    await expect(getProfile(readClient(ok(ROW), false), "u1")).resolves.toMatchObject({ rev: 2 });
  });
  it.each([
    ["throws AbortError once the caller's signal fired", true, { name: "AbortError" }],
    ["throws generic 500 for a real failure without abort", false, { status: 500 }],
  ])("%s", async (_l, aborted, exp) => {
    const ac = new AbortController(); if (aborted) ac.abort();
    await expect(getProfile(readClient(ABORT), "u1", aborted ? ac.signal : undefined)).rejects.toMatchObject(exp);
  });
});
describe("getRuleReviewStatus", () => {
  it.each([
    ["not required once reviewed", { ...ROW, rule_reviewed_at: "2026-09-25T00:00:00Z" }, false],
    ["required for a flagged unreviewed account", ROW, true],
  ])("is %s", async (_l, row, required) => expect((await getRuleReviewStatus(readClient(ok(row)), "u1")).required).toBe(required));
  it("passes its signal through to the read", async () => {
    let seen: AbortSignal | undefined; const ac = new AbortController();
    await getRuleReviewStatus(readClient(ok(ROW), (s) => { seen = s; }), "u1", ac.signal);
    expect(seen).toBe(ac.signal);
  });
});
describe("putProfile: one-line rule names", () => {
  const LEGACY = "sesame\nsecond line";
  const stored = { ...ROW, rule_review_required: false, avoid_allergens: [LEGACY], banned_categories: ["sweets\nanother line"] };
  const writable = (row: Row) => {
    const writes: Row[] = [];
    const client = stubClient(() => ok(row), { onUpdate: (_t, p) => { writes.push(p); },
      single: (_t, p) => ok(p ? { ...row, ...p } : row) }) as never;
    return { client, writes };
  };
  it("keeps a stored multi-line value resent unchanged alongside a new one", async () => {
    const { client, writes } = writable(stored);
    const body = constraintsPutSchema.parse({ baseRev: 2, avoidAllergens: [LEGACY, "peanut"],
      bannedCategories: ["sweets\nanother line", "beans"] });
    expect((await putProfile(client, "u1", body)).status).toBe("ok");
    expect(writes[0]).toMatchObject({ avoid_allergens: [LEGACY, "peanut"], banned_categories: ["sweets\nanother line", "beans"] });
  });
  it("refuses a new or changed value spanning lines or carrying control chars", async () => {
    for (const body of [{ avoidAllergens: [LEGACY, "peanut\nmore"] }, { avoidAllergens: ["pea\u0007nut"] },
      { bannedCategories: ["beans\u2028x"] }, { avoidAllergens: ["sesame\nother line"] }]) {
      const { client, writes } = writable(stored);
      await expect(putProfile(client, "u1", { baseRev: 2, ...body })).rejects.toBeInstanceOf(HttpError);
      expect(writes).toEqual([]);
    }
  });
  it("answers a stale editor with conflict for a name another tab removed", async () => {
    const { client, writes } = writable({ ...stored, avoid_allergens: ["peanut"] });
    expect((await putProfile(client, "u1", { baseRev: 1, avoidAllergens: [LEGACY, "peanut"] })).status).toBe("conflict");
    expect(writes).toEqual([]);
  });
  it("accepts ordinary names with spaces and hyphens", async () => {
    const { client } = writable({ ...stored, avoid_allergens: [], banned_categories: [] });
    await expect(putProfile(client, "u1", { baseRev: 2, avoidAllergens: ["tree-nut"],
      bannedCategories: ["added sugar"] })).resolves.toMatchObject({ status: "ok" });
  });
});
