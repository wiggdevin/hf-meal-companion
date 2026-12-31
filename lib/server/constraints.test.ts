import { describe, expect, it, vi } from "vitest";
import { getProfile, getRuleReviewStatus, putProfile } from "./constraints";
import { HttpError } from "@/lib/server/auth";
import { constraintsPutSchema } from "@/lib/coach/types";
import { settleChoices } from "@/lib/profile/choice-rules";
import { rulesAccount } from "@/tests/constraints/_rules-account";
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
describe("putProfile: rules that a diet choice added", () => {
  const add = (rule: string, ...on: string[]) => [{ avoidAllergens: [rule] }, { on }] as const;

  it("takes them off with the choice, both lists alike, and leaves the person's own rules", async () => {
    const a = rulesAccount({ avoid_allergens: ["egg"], banned_categories: ["simple_sugars"] });
    await a.put({ avoidAllergens: ["egg", "peanut"], bannedCategories: ["simple_sugars", "onion_garlic", "beans"] }, { on: ["no_peanuts", "low_fodmap", "no_eggs"] });
    await a.put({ conditions: ["IBS"] }, {}); // another edit in the app in between
    await a.put({}, { off: ["no_peanuts", "no_eggs"], on: ["low_fodmap"] });
    expect(a.rules()).toEqual(["egg", "simple_sugars", "onion_garlic", "beans"]);
    await a.put({}, { off: ["low_fodmap"] });
    expect(a.rules()).toEqual(["egg", "simple_sugars"]);
  });
  it("keeps a rule from before the record, and one the person took off and added again", async () => {
    const old = rulesAccount({ avoid_allergens: ["peanut"] });
    await old.put({}, { on: ["no_peanuts"] }); await old.put({}, { off: ["no_peanuts"] });
    expect(old.rules()).toEqual(["peanut"]);
    const again = rulesAccount();
    await again.put(...add("peanut", "no_peanuts")); await again.put({ avoidAllergens: [] }, {}); await again.put({ avoidAllergens: ["peanut"] }, {});
    await again.put({}, { off: ["no_peanuts"] });
    expect(again.rules()).toEqual(["peanut"]);
    const cased = rulesAccount({ avoid_allergens: ["Peanut"] });
    await cased.put({}, { on: ["no_peanuts"] }); await cased.put({}, { off: ["no_peanuts"] });
    expect(cased.rules()).toEqual(["peanut"]);
  });
  it("keeps what another choice still needs", () => {
    const by = { peanut: ["no_peanuts", "a_later_choice"] };
    expect(settleChoices(["peanut"], ["peanut"], by, { on: [], off: ["no_peanuts"] })).toEqual({ gone: [], sources: { peanut: ["a_later_choice"] } });
    expect(settleChoices(["peanut"], ["peanut"], { peanut: ["a_later_choice"] }, { on: ["no_peanuts"], off: ["a_later_choice"] }))
      .toEqual({ gone: [], sources: { peanut: ["no_peanuts"] } });
  });
  it("counts a list written for the person as the person's own", async () => {
    const a = rulesAccount();
    await a.put(...add("peanut", "no_peanuts"));
    await a.put({ avoidAllergens: ["peanut", "sesame"] }); // an outside client: whole lists, no choices
    await a.put({}, { off: ["no_peanuts"] });
    expect(a.rules()).toEqual(["peanut", "sesame"]);
  });
  it("takes nothing off when the save only asks, and nothing by itself later", async () => {
    const a = rulesAccount();
    await a.put(...add("peanut", "no_peanuts")); await a.put({}, { off: ["no_peanuts"], ask: true });
    expect(a.rules()).toEqual(["peanut"]);
    await a.put({}, { on: ["no_peanuts"] }); await a.put({}, { off: ["no_peanuts"] });
    expect(a.rules()).toEqual(["peanut"]);
  });
  it("takes nothing off for a phone that read the rules before somebody else wrote them", async () => {
    const a = rulesAccount();
    await a.put(...add("peanut", "no_peanuts")); const seen = a.at.row.rev;
    await a.put({}, { off: ["no_peanuts"] }); await a.put(...add("peanut", "no_peanuts"));
    expect(await a.put({ baseRev: seen }, { off: ["no_peanuts"] })).toMatchObject({ status: "conflict", value: { avoid_allergens: ["peanut"] } });
    expect(a.rules()).toEqual(["peanut"]);
  });
  it("does not trust the record after a write that left it out", async () => {
    const a = rulesAccount();
    await a.put(...add("peanut", "no_peanuts"));
    a.at.row = { ...a.at.row, rev: a.at.row.rev + 2 }; // an older server took the rule off and added it again
    await a.put({}, { off: ["no_peanuts"] });
    expect(a.rules()).toEqual(["peanut"]);
  });
  it("keeps everything while older rules wait for a review", async () => {
    const a = rulesAccount({ rule_review_required: true });
    await a.put({ bannedCategories: ["beans"] }, { on: ["low_fodmap"] });
    expect(await a.put({}, { off: ["low_fodmap"] })).toMatchObject({ status: "ok" });
    expect(a.rules()).toEqual(["beans"]);
  });
  it("still saves without the column, and then keeps the rule", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined), a = rulesAccount({}, false);
    await a.put(...add("peanut", "no_peanuts")); await a.put({}, { off: ["no_peanuts"] });
    expect([a.rules(), "choice_rules" in a.at.row]).toEqual([["peanut"], false]);
    log.mockRestore();
  });
});
