/** Capture drafts: each case here holds or blocks more, or keeps the person's own edit. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureItem, LabelNutrients } from "@/lib/ai/schemas";
import { applyEdits, swapEdit } from "@/lib/capture-client";
import type { ScoredHit } from "@/lib/capture/grounding";
import { deterministicSanity } from "@/lib/log/sanity-deterministic";
import type { DraftItem } from "@/lib/capture/types";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { groundItem, labelFoodOf, proposeDraft } from "@/lib/server/capture";
import { rowsClient } from "@/tests/server/_ports_helpers";
import { BASE_HIT as HIT, BASE_REQ as REQ, BASE_RULES as RULES, makeProposeDb, sizedPng, uId } from "./_helpers";

const ITEM: CaptureItem = { label: "Rice crackers", grams: 40, qty: 1, unit: "whole", confidence: 0.9 };
const TOP: ScoredHit = { catalogFoodId: 7, revisionId: 70, description: "Rice crackers", brand: null, score: 0.7 };
const NEXT: ScoredHit = { ...TOP, catalogFoodId: 8, revisionId: 80, description: "Corn crackers", score: 0.69 };
const LABEL = { name: "Rice crackers", servingGrams: 40, per100g: { energy_kcal: 200 }, ingredientsText: "Rice, salt." } as LabelNutrients;
const NONE: ConstraintProfile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [] };
const db = () => rowsClient({}, async () => ({ data: "ref-1", error: null }));
const find = (hits: ScoredHit[], extra: object = {}) =>
  (async () => ({ hits, queryClass: "generic" as const, catalogVersion: "v1", autoResolve: null, ...extra })) as never;
const ground = (profile: ConstraintProfile, hits: ScoredHit[], label: LabelNutrients | null = LABEL, item = ITEM, extra: object = {}) =>
  groundItem(db(), "u1", item, label, profile, find(hits, extra));

const capture = vi.fn(async () => ({ items: [{ label: "eggs", grams: 100, qty: 2, unit: "whole", confidence: 0.8 }], notes: [] }));
const searchOf = (hits: unknown[]) => vi.fn(async () => ({ hits, queryClass: "generic", autoResolve: null, catalogVersion: "v1" }));
const CERTAIN = [{ ...HIT, score: 0.96 }, { ...HIT, catalogFoodId: 8, revisionId: 80, description: "Egg, white, raw", score: 0.6 }];
const run = (fake: ReturnType<typeof makeProposeDb>, searchFoods: unknown = searchOf(CERTAIN), deps: object = {}, req: unknown = REQ) =>
  proposeDraft(fake.client, fake.client, "u1", req as never, { runCapture: capture, searchFoods, ...deps } as never);
const OPEN = { ...RULES, avoid_allergens: [] };
const labelRun = (fake: ReturnType<typeof makeProposeDb>, searchFoods: unknown) => run(fake, searchFoods, {
  runCapture: async () => ({ name: "Eggs", servingGrams: 50, per100g: {}, ingredientsText: "Egg." }),
  fetchOwnedObject: async () => ({ bytes: sizedPng(10, 10), mimeType: "image/png" }),
}, { method: "label", localDate: "2026-09-11", tz: "America/New_York", slot: "meal-1", mediaPath: `media/u1/${uId(2)}.png` });

beforeEach(() => {
  vi.unstubAllEnvs(); vi.stubEnv("CAPTURE_METHODS", "text,label"); capture.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it("an uncertain label match says not verified when the Avoid list was not read", async () => {
  expect((await ground(NONE, [TOP, NEXT])).verdict.verdict).toBe("allowed");
  expect((await ground(NONE, [TOP, NEXT], LABEL, ITEM, { avoidUnread: true })).verdict.verdict).toBe("unverified");
});

it("a lower hit with the top hit's name that is on Avoid blocks the food", async () => {
  const same = { ...NEXT, description: "rice  Crackers", prefStatus: "avoid" } as ScoredHit;
  for (const label of [LABEL, null]) {
    expect((await ground(NONE, [TOP, same], label)).verdict).toMatchObject({ verdict: "blocked", reason: "avoid_list" });
  }
  expect((await ground(NONE, [TOP, { ...NEXT, prefStatus: "avoid" } as ScoredHit])).verdict.verdict).toBe("allowed");
});

describe("food rules whose version does not settle", () => {
  const unsettled = (kind: "unreadable" | "moving") => {
    const opts: Parameters<typeof makeProposeDb>[0] = { constraints: OPEN, rulesRev: kind === "moving" ? 4 : "error" };
    const wrap = (hits: unknown[]) => vi.fn(async () => {
      if (kind === "moving") opts.rulesRev = Number(opts.rulesRev) + 1;
      return { hits, queryClass: "generic", autoResolve: null, catalogVersion: "v1" };
    });
    return { fake: makeProposeDb(opts), wrap };
  };
  it.each(["unreadable", "moving"] as const)("marks nothing allowed and keeps no rules version: %s", async (kind) => {
    const { fake, wrap } = unsettled(kind);
    expect((await run(fake, wrap(CERTAIN))).items[0].policy?.verdict).toBe("unverified");
    expect(fake.attempts.at(-1)?.row?.draft).toMatchObject({ rulesVersion: null });
    const pick = unsettled(kind);
    expect((await run(pick.fake, pick.wrap([HIT]))).items[0].alternatives[0].policy?.verdict).toBe("unverified");
    const scan = unsettled(kind);
    const draft = await labelRun(scan.fake, scan.wrap(CERTAIN));
    expect(draft.items[0].policy?.verdict).toBe("unverified");
  });
  it("leaves a block standing", async () => {
    const fake = makeProposeDb({ constraints: { ...RULES, avoid_allergens: ["egg"] }, rulesRev: "error" });
    expect((await run(fake)).items[0].policy?.verdict).toBe("blocked");
  });
  it("keeps a re-judged draft under the version it was judged with, so the repeat calls no model", async () => {
    const opts: Parameters<typeof makeProposeDb>[0] = { ledger: true, constraints: OPEN, rulesRev: 4 };
    const fake = makeProposeDb(opts), search = searchOf(CERTAIN);
    const answer = await search();
    search.mockImplementationOnce(async () => { opts.rulesRev = 5; return answer; });
    const first = await run(fake, search);
    expect(await run(fake, search)).toEqual(first);
    expect(capture).toHaveBeenCalledTimes(1);
  });
});

it("a label's other suggestion keeps a block, and only a block", async () => {
  const blocked = { ...HIT, catalogFoodId: 8, revisionId: 80, score: 0.89, policy: { verdict: "blocked", reason: "allergen:egg" } };
  const [item] = (await labelRun(makeProposeDb({ constraints: OPEN }), searchOf([HIT, blocked]))).items;
  expect(item.alternatives.map((a) => a.policy?.verdict)).toEqual([undefined, "blocked"]);
});

it("never repeats a kept draft that another build judged", async () => {
  const fake = makeProposeDb({ ledger: true, constraints: OPEN });
  await run(fake); // judged by a build that recorded no id
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "build-b");
  await run(fake);
  expect(capture).toHaveBeenCalledTimes(2);
  const kept = await run(fake);
  expect(capture).toHaveBeenCalledTimes(2);
  expect(kept).not.toHaveProperty("build");
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "build-c");
  await run(fake);
  expect(capture).toHaveBeenCalledTimes(3);
});

describe("the same words after the meal they were saved as", () => {
  type Row = Record<string, unknown>;
  const ENTRY = "99999999-9999-4999-8999-999999999999";
  /** Two accounts each hold a saved claim for the same input; entries and claims honour their filters. */
  function fakes(userId: string, claims: Set<string>, entries: Row[], readFails = false) {
    const base = makeProposeDb({ constraints: OPEN });
    const inner = base.client as unknown as { from: (t: string) => Row; rpc: (n: string, a?: Row) => Promise<unknown> };
    const chain = (answer: (filters: Row) => unknown) => {
      const filters: Row = {}, c: Row = {};
      c.select = () => c; c.delete = () => c;
      c.eq = (k: string, v: unknown) => { filters[k] = v; return c; };
      c.match = (m: Row) => { Object.assign(filters, m); return c; };
      c.maybeSingle = async () => answer(filters);
      c.then = (resolve: (v: unknown) => void) => resolve(answer(filters));
      return c;
    };
    const claimRows = (): Row => {
      let removing = false;
      const c = chain((f) => {
        const held = claims.has(String(f.user_id));
        if (removing && held) claims.delete(String(f.user_id));
        return { data: held ? { entry_id: ENTRY } : null, error: null };
      });
      c.delete = () => { removing = true; return c; };
      c.update = () => chain(() => ({ error: null }));
      return c;
    };
    const client = {
      ...inner,
      from: (t: string) => t === "capture_attempts" ? claimRows() : t === "log_entries"
        ? chain((f) => (readFails ? { data: null, error: { message: "down" } }
          : { data: entries.find((e) => e.id === f.id && e.user_id === f.user_id) ?? null, error: null }))
        : inner.from(t),
      rpc: (n: string, a: Row = {}) => n === "capture_attempt_claim" && claims.has(String(a.p_user_id))
        ? Promise.resolve({ data: [{ claimed: false, state: "saved", draft: null }], error: null }) : inner.rpc(n, a),
    } as never;
    return proposeDraft(client, client, userId, REQ as never, { runCapture: capture, searchFoods: searchOf(CERTAIN) } as never);
  }
  const live = (user_id: string, deleted_at: string | null = null) => ({ id: ENTRY, user_id, deleted_at });

  it("captures again once that meal is removed, for this account only", async () => {
    const claims = new Set(["u1", "u2"]);
    // Removed on the phone but not yet synced: the server still holds the meal.
    await expect(fakes("u1", claims, [live("u1")])).rejects.toMatchObject({ code: "duplicate_request" });
    // The queued removal has replayed.
    const entries = [live("u1", "2026-09-11T12:00:00.000Z"), live("u2")];
    expect((await fakes("u1", claims, entries)).items).toHaveLength(1);
    expect([...claims]).toEqual(["u2"]);
    await expect(fakes("u2", claims, entries)).rejects.toMatchObject({ code: "duplicate_request" });
  });
  it("still refuses when the meal cannot be read", async () => {
    await expect(fakes("u1", new Set(["u1"]), [], true)).rejects.toMatchObject({ code: "duplicate_request" });
    expect(capture).not.toHaveBeenCalled();
  });
});

it("a label card lists what search's block found", async () => {
  const profile = { ...NONE, avoid_allergens: ["egg", "peanut"] };
  const hit = { ...TOP, score: 0.97, policy: { verdict: "blocked" as const, reason: "allergen:egg",
    allergens: [{ allergen: "egg", outcome: "present" as const, text: "Contains egg", checkable: false }] } };
  for (const ingredientsText of ["Rice, salt.", "Rice, peanuts."]) {
    const label = { ...LABEL, ingredientsText };
    const res = await ground(profile, [hit, { ...NEXT, score: 0.4 }], label);
    const card = labelFoodOf(label, profile, res.storedEvidence, res.checkedAllergens, res.allergenTags);
    expect(res.verdict.allergens).toContainEqual(expect.objectContaining({ allergen: "egg", outcome: "present" }));
    expect(card?.allergenWarnings).toContainEqual({ allergen: "egg", outcome: "present", text: "Contains egg" });
  }
});

it("a doubtful match cannot hide a banned group in the person's own words", async () => {
  const profile = { ...NONE, banned_categories: ["beans"] };
  const hummus = [{ ...TOP, description: "Hummus, commercial", policyCategories: [] } as ScoredHit];
  const say = async (label: string) => (await ground(profile, hummus, null, { ...ITEM, label })).verdict;
  expect(await say("Black beans")).toMatchObject({ verdict: "blocked", reason: "category:beans" });
  expect((await say("Hummus")).verdict).toBe("unverified");
});

it("drops a portion size notice once the grams change, and keeps the others", () => {
  const warning = (kind: string, level: string) => ({ kind, level, itemId: "1", message: "m" });
  const item = { seq: 1, label: "Rice", foodRefId: "f", grams: 2500, qty: 1, unit: "g", portionId: null, confidence: 0.9,
    policy: { verdict: "unverified" }, alternatives: [], autoResolved: true,
    sanity: { status: "warn", warnings: [warning("portion", "implausible"), warning("not_food", "not_food")] } } as unknown as DraftItem;
  const levels = (grams?: number) => (applyEdits([item], grams === undefined ? {} : { 1: { grams } })[0] as unknown as
    { sanity: { warnings: { level: string }[] } }).sanity.warnings.map((w) => w.level);
  expect(levels()).toEqual(["implausible", "not_food"]);
  expect(levels(150)).toEqual(["not_food"]);
  expect(levels(2400)).toEqual(["implausible", "not_food"]);
});

it("keeps a portion size notice that is still true after an edit or a swap", () => {
  const kcal = deterministicSanity({ itemId: "1", food: { name: "Stew" }, amounts: { gramsPerServing: 500, kcalPerServing: 3500 } }).warnings;
  const heavy = deterministicSanity({ itemId: "1", food: { name: "Stew" }, amounts: { gramsPerServing: 2500, kcalPerServing: null } }).warnings;
  const tiny = deterministicSanity({ itemId: "1", food: { name: "Salt" }, amounts: { gramsPerServing: 1, kcalPerServing: null } }).warnings;
  const base = { seq: 1, label: "Stew", foodRefId: "f", qty: 1, unit: "g", portionId: null, confidence: 0.9,
    policy: { verdict: "unverified" }, autoResolved: true };
  const kept = (grams: number, warnings: unknown[], edit: Record<string, unknown>, swapGrams = 100) => {
    const item = { ...base, grams, sanity: { status: "warn", warnings },
      alternatives: [{ foodRefId: "g", label: "Soup", grams: swapGrams }] } as unknown as DraftItem;
    const patch = "swap" in edit ? swapEdit(item as never, item.alternatives[0]) : edit;
    return (applyEdits([item], { 1: patch })[0] as unknown as { sanity: { warnings: unknown[] } }).sanity.warnings.length;
  };
  expect(kept(500, kcal, { grams: 490 })).toBe(1);
  expect(kept(500, kcal, { swap: true })).toBe(0);
  expect(kept(2500, heavy, { swap: true }, 2500)).toBe(1);
  expect(kept(2500, heavy, { swap: true }, 100)).toBe(0);
  expect(kept(2500, heavy, { grams: 150 })).toBe(0);
  expect(kept(1, tiny, { grams: 1.5 })).toBe(1);
  expect(kept(1, tiny, { grams: 20 })).toBe(0);
});
