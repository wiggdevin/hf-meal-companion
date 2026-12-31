/** Capture drafts: each case here holds or blocks more, or keeps the person's own edit. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureItem, LabelNutrients } from "@/lib/ai/schemas";
import { applyEdits, swapEdit } from "@/lib/capture-client";
import type { ScoredHit } from "@/lib/capture/grounding";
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
  it.each(["unreadable", "moving"] as const)("marks nothing allowed: %s", async (kind) => {
    const { fake, wrap } = unsettled(kind);
    expect((await run(fake, wrap(CERTAIN))).items[0].policy?.verdict).toBe("unverified");
    // The first version read is kept, so a rule change still drops the draft.
    expect(fake.attempts.at(-1)?.row?.draft).toMatchObject({ rulesVersion: kind === "moving" ? 4 : null });
    const pick = unsettled(kind);
    expect((await run(pick.fake, pick.wrap([HIT]))).items[0].alternatives[0].policy?.verdict).toBe("unverified");
    const scan = unsettled(kind);
    const draft = await labelRun(scan.fake, scan.wrap(CERTAIN));
    expect(draft.items[0].policy?.verdict).toBe("unverified");
  });
  it("repeats the draft once the reads recover, so only one meal can be saved", async () => {
    const opts: Parameters<typeof makeProposeDb>[0] = { ledger: true, constraints: OPEN, rulesRev: 4 };
    const fake = makeProposeDb(opts), search = searchOf(CERTAIN);
    const answer = await search();
    search.mockImplementationOnce(async () => { opts.rulesRev = "error"; return answer; });
    const first = await run(fake, search);
    expect(first.items[0].policy?.verdict).toBe("unverified");
    opts.rulesRev = 4;
    expect(await run(fake, search)).toEqual(first);
    expect(capture).toHaveBeenCalledTimes(1);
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

it("repeats a kept draft after a deploy while the food rules are the same, so only one meal can be saved", async () => {
  const fake = makeProposeDb({ ledger: true, constraints: OPEN });
  const first = await run(fake);
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "build-b");
  expect((await run(fake)).draftId).toBe(first.draftId);
  expect(capture).toHaveBeenCalledTimes(1);
});

describe("a kept draft after the shared food evidence or the app changed", () => {
  type Draft = { items: DraftItem[] };
  const said = (draft: Draft) => [draft.items[0].policy, ...draft.items[0].alternatives.map((a) => a.policy)].map((p) => p?.verdict);
  const search = (verdict: string, hits: object[] = CERTAIN) => searchOf(hits.map((hit) => ({ ...hit, policy: { verdict } })));
  const down = () => vi.fn(async () => { throw new Error("search down"); });
  const kept = async (first = search("allowed"), constraints: Record<string, unknown> = OPEN) => {
    const opts: Parameters<typeof makeProposeDb>[0] = { ledger: true, constraints }, fake = makeProposeDb(opts);
    return { opts, fake, draft: await run(fake, first) };
  };

  it("is judged again as the same draft, without the model", async () => {
    const { opts, fake, draft } = await kept();
    expect(said(draft)).toEqual(["allowed"]);
    opts.evidenceRev = 2;
    const again = await run(fake, search("blocked"));
    expect(said(again)).toEqual(["blocked"]);
    expect({ ...again, items: [], timings: null }).toEqual({ ...draft, items: [], timings: null });
    expect(said(await run(fake, search("allowed")))).toEqual(["allowed"]);
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("is judged again after a new build, and read back as it was while nothing changed", async () => {
    const { fake, draft } = await kept(), blocked = search("blocked");
    expect(await run(fake, blocked)).toEqual(draft);
    expect(blocked).not.toHaveBeenCalled();
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "build-b");
    expect(said(await run(fake, blocked))).toEqual(["blocked"]);
  });

  it("says not verified when the foods cannot be read, and keeps its match and every block", async () => {
    const { opts, fake, draft } = await kept();
    opts.evidenceRev = 2;
    const again = await run(fake, down());
    expect([said(again), again.draftId, again.items[0].foodRefId]).toEqual([["unverified"], draft.draftId, "ref-70"]);
    const egg = await kept(search("allowed", [HIT]), { ...RULES, avoid_allergens: ["egg"] });
    expect(said(egg.draft)).toEqual(["blocked", "allowed"]);
    egg.opts.evidenceRev = 2;
    expect(said(await run(egg.fake, down()))).toEqual(["blocked", "unverified"]);
  });

  it("says not verified when what the model read was not kept with it", async () => {
    const { draft } = await kept();
    const old = makeProposeDb({ constraints: OPEN, claim: { claimed: false, state: "ready", draft: { ...draft, rulesVersion: 1 } } });
    expect(said(await run(old, search("allowed")))).toEqual(["unverified"]);
  });
});

describe("the same words after their saved meal was removed and brought back", () => {
  type Row = Record<string, unknown>;
  const ENTRY = "99999999-9999-4999-8999-999999999999";
  /** A saved claim for the input; entries and the claim honour their filters. */
  function fakes(entries: Row[]) {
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
    let held = true;
    const claimRows = (): Row => {
      let removing = false;
      const c = chain(() => {
        const data = held ? { entry_id: ENTRY } : null;
        if (removing) held = false;
        return { data, error: null };
      });
      c.delete = () => { removing = true; return c; };
      c.update = () => chain(() => ({ error: null }));
      return c;
    };
    const client = {
      ...inner,
      from: (t: string) => t === "capture_attempts" ? claimRows() : t === "log_entries"
        ? chain((f) => ({ data: entries.find((e) => e.id === f.id && e.user_id === f.user_id) ?? null, error: null }))
        : inner.from(t),
      rpc: (n: string, a: Row = {}) => n === "capture_attempt_claim" && held
        ? Promise.resolve({ data: [{ claimed: false, state: "saved", draft: null }], error: null }) : inner.rpc(n, a),
    } as never;
    return proposeDraft(client, client, "u1", REQ as never, { runCapture: capture, searchFoods: searchOf(CERTAIN) } as never);
  }
  it("still refuses, since Undo puts the meal back under another id", async () => {
    // Coach delete, then Undo: the old row stays deleted and the copy has a new id the claim does not know.
    const entries = [{ id: ENTRY, user_id: "u1", deleted_at: "2026-09-11T12:00:00.000Z" },
      { id: "88888888-8888-4888-8888-888888888888", user_id: "u1", deleted_at: null }];
    await expect(fakes(entries)).rejects.toMatchObject({ code: "duplicate_request" });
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

it("keeps every size notice after an edit or a swap, since nothing judges the new amount", () => {
  const warnings = ["implausible", "far_too_large", "far_too_small", "tiny"].map((level) => ({ kind: "portion", level, itemId: "1", message: "m" }));
  const item = { seq: 1, label: "Stew", foodRefId: "f", grams: 600, qty: 1, unit: "g", portionId: null, confidence: 0.9,
    policy: { verdict: "unverified" }, autoResolved: true, sanity: { status: "warn", warnings },
    alternatives: [{ foodRefId: "g", label: "Soup", grams: 100 }] } as unknown as DraftItem;
  for (const patch of [{ grams: 599 }, { grams: 5000 }, swapEdit(item as never, item.alternatives[0])]) {
    expect((applyEdits([item], { 1: patch })[0] as unknown as { sanity: { warnings: unknown[] } }).sanity.warnings).toEqual(warnings);
  }
});

const thirty = Array.from({ length: 30 }, (_, i) => `custom${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`);
const EGG = { verdict: "blocked" as const, reason: "allergen:egg",
  allergens: [{ allergen: "egg", outcome: "present" as const, text: "Contains egg", checkable: false }] };

it("a tag only search found never takes the place of one of the label's own", async () => {
  const hit = { ...TOP, score: 0.97, policy: EGG };
  const ingredientsText = `Rice, ${thirty.join(", ")}.`;
  const draft = await run(makeProposeDb({ constraints: { ...RULES, avoid_allergens: [...thirty, "egg"] } }),
    searchOf([hit, { ...NEXT, score: 0.4 }]), {
      runCapture: async () => ({ name: "Rice crackers", servingGrams: 50, per100g: {}, ingredientsText }),
      fetchOwnedObject: async () => ({ bytes: sizedPng(10, 10), mimeType: "image/png" }),
    }, { method: "label", localDate: "2026-09-11", tz: "America/New_York", slot: "meal-1", mediaPath: `media/u1/${uId(2)}.png` });
  expect([...draft.labelFood!.allergenTags].sort()).toEqual([...thirty].sort());
  expect(draft.items[0].policy?.verdict).toBe("blocked");
  expect(draft.items[0].policy?.allergens).toContainEqual(expect.objectContaining({ allergen: "egg", outcome: "present" }));
});

it("what search found is added only up to the tags a save takes", async () => {
  const profile = { ...NONE, avoid_allergens: [...thirty, "egg", "peanut"] };
  const hit = { ...TOP, score: 0.97, policy: { ...EGG, allergens: [...EGG.allergens, { ...EGG.allergens[0], allergen: "peanut" }] } };
  for (const held of [30, 29]) {
    const rows = [{ seq: 1, name: "rice", raw_text: "rice", allergen_tags: thirty.slice(0, held) }];
    const res = await groundItem(rowsClient({ catalog_ingredients: rows }, async () => ({ data: "ref-1", error: null })), "u1",
      ITEM, LABEL, profile, find([hit, { ...NEXT, score: 0.4 }]));
    const card = labelFoodOf(LABEL, profile, res.storedEvidence, res.checkedAllergens, res.allergenTags)!;
    expect(card.allergenTags).toHaveLength(30);
    expect(card.allergenTags).toEqual(expect.arrayContaining(thirty.slice(0, held)));
    expect(res.verdict.verdict).toBe("blocked");
  }
});
