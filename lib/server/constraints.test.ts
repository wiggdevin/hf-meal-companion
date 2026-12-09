import { describe, expect, it, vi } from "vitest";
import { getProfile, getRuleReviewStatus, putProfile } from "./constraints";
import { HttpError } from "@/lib/server/auth";
import { constraintsPutSchema } from "@/lib/coach/types";

const ROW = {
  rev: 2, conditions: [], notes: null, avoid_allergens: ["gluten"], avoid_food_ref_ids: [],
  banned_categories: [], custom_rules: [], rule_review_required: true, rule_reviewed_at: null,
};

/** A minimal `constraint_profiles` query chain that records whether `.abortSignal` was applied. */
function client(row: Record<string, unknown> | null, calls: { signal?: AbortSignal } = {}) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = vi.fn(self);
  chain.eq = vi.fn(self);
  chain.abortSignal = vi.fn((signal: AbortSignal) => { calls.signal = signal; return chain; });
  chain.maybeSingle = vi.fn(async () => ({ data: row, error: null }));
  return { from: vi.fn(() => chain) } as never;
}

/** No `.abortSignal` method at all — an older postgrest-js build. The read must still run,
 *  unbounded, rather than throw. */
function clientWithoutAbortSignal(row: Record<string, unknown> | null) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = vi.fn(self);
  chain.eq = vi.fn(self);
  chain.maybeSingle = vi.fn(async () => ({ data: row, error: null }));
  return { from: vi.fn(() => chain) } as never;
}

/** A query that resolves the way postgrest-js resolves an aborted fetch: `{ data: null, error }`,
 *  never a thrown/rejected promise. */
function abortedClient() {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = vi.fn(self);
  chain.eq = vi.fn(self);
  chain.abortSignal = vi.fn(self);
  chain.maybeSingle = vi.fn(async () => (
    { data: null, error: { message: "AbortError", code: "20", details: "", hint: "" } }));
  return { from: vi.fn(() => chain) } as never;
}

describe("getProfile", () => {
  it("applies the caller's abort signal to the query when one is given", async () => {
    const calls: { signal?: AbortSignal } = {};
    const controller = new AbortController();
    await getProfile(client(ROW, calls), "u1", controller.signal);
    expect(calls.signal).toBe(controller.signal);
  });

  it("reads with no abort signal when none is given", async () => {
    const calls: { signal?: AbortSignal } = {};
    await getProfile(client(ROW, calls), "u1");
    expect(calls.signal).toBeUndefined();
  });

  it("still reads, unbounded, when the client has no abortSignal method", async () => {
    await expect(getProfile(clientWithoutAbortSignal(ROW), "u1")).resolves.toMatchObject({ rev: 2 });
  });

  // 2026-10-03 round-2 audit (Grok MAJOR): postgrest-js resolves an aborted fetch as
  // `{ data: null, error }`, not a rejected promise — wrapping every such `error` in a generic
  // 500 turned a budget cancel into "Could not read the constraint profile."
  it("throws an AbortError, not a generic 500, once the caller's signal has fired", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(getProfile(abortedClient(), "u1", controller.signal))
      .rejects.toMatchObject({ name: "AbortError" });
  });

  it("still throws the generic internal error for a real failure with no abort in play", async () => {
    await expect(getProfile(abortedClient(), "u1")).rejects.toMatchObject({ status: 500 });
  });
});

describe("getRuleReviewStatus", () => {
  it("is not required once the flagged account has already been reviewed", async () => {
    const reviewed = { ...ROW, rule_review_required: true, rule_reviewed_at: "2026-09-25T00:00:00Z" };
    const status = await getRuleReviewStatus(client(reviewed), "u1");
    expect(status.required).toBe(false);
  });

  it("is required for a flagged account that has never been reviewed", async () => {
    const status = await getRuleReviewStatus(client(ROW), "u1");
    expect(status.required).toBe(true);
  });

  it("passes its signal through to the read", async () => {
    const calls: { signal?: AbortSignal } = {};
    const controller = new AbortController();
    await getRuleReviewStatus(client(ROW, calls), "u1", controller.signal);
    expect(calls.signal).toBe(controller.signal);
  });
});

/**
 * AI-4 follow-up (review of #301): new allergen and category values must be one line, but a
 * value already stored before that rule existed is resent unchanged by the editor (it sends the
 * whole list), so it is accepted as it is and never dropped.
 */
describe("putProfile: one-line rule names", () => {
  const LEGACY = "sesame\nsecond line";
  const stored = { ...ROW, rule_review_required: false, avoid_allergens: [LEGACY],
    banned_categories: ["sweets\nanother line"] };

  function writable(row: Record<string, unknown>) {
    const writes: Record<string, unknown>[] = [];
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    let pendingWrite: Record<string, unknown> | null = null;
    chain.select = vi.fn(self);
    chain.eq = vi.fn(self);
    chain.update = vi.fn((next: Record<string, unknown>) => { pendingWrite = next; writes.push(next); return chain; });
    chain.maybeSingle = vi.fn(async () => {
      const data = pendingWrite ? { ...row, ...pendingWrite } : row;
      pendingWrite = null;
      return { data, error: null };
    });
    return { client: { from: vi.fn(() => chain) } as never, writes };
  }

  it("keeps a stored multi-line value the editor resends unchanged, alongside a new one", async () => {
    const { client: c, writes } = writable(stored);
    // The route parses the body first (app/api/constraints/route.ts), so the schema must pass it.
    const body = constraintsPutSchema.parse({ baseRev: 2, avoidAllergens: [LEGACY, "peanut"],
      bannedCategories: ["sweets\nanother line", "beans"] });
    const result = await putProfile(c, "u1", body);
    expect(result.status).toBe("ok");
    expect(writes[0]?.avoid_allergens).toEqual([LEGACY, "peanut"]);
    expect(writes[0]?.banned_categories).toEqual(["sweets\nanother line", "beans"]);
  });

  it("refuses a new or changed value that spans lines or carries control characters", async () => {
    for (const body of [
      { avoidAllergens: [LEGACY, "peanut\nmore"] },
      { avoidAllergens: ["pea\u0007nut"] },
      { bannedCategories: ["beans\u2028x"] },
      { avoidAllergens: ["sesame\nother line"] },
    ]) {
      const { client: c, writes } = writable(stored);
      await expect(putProfile(c, "u1", { baseRev: 2, ...body })).rejects.toBeInstanceOf(HttpError);
      expect(writes).toEqual([]);
    }
  });

  it("answers a stale editor with a conflict, not an error, for a name another tab removed", async () => {
    const { client: c, writes } = writable({ ...stored, avoid_allergens: ["peanut"] });
    const result = await putProfile(c, "u1", { baseRev: 1, avoidAllergens: [LEGACY, "peanut"] });
    expect(result.status).toBe("conflict");
    expect(writes).toEqual([]);
  });

  it("accepts ordinary names with spaces and hyphens", async () => {
    const { client: c } = writable({ ...stored, avoid_allergens: [], banned_categories: [] });
    await expect(putProfile(c, "u1", { baseRev: 2, avoidAllergens: ["tree-nut"],
      bannedCategories: ["added sugar"] })).resolves.toMatchObject({ status: "ok" });
  });
});
