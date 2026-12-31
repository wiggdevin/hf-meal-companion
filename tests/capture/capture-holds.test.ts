/** Capture drafts: each case here holds or blocks more, or keeps the person's own edit. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureItem, LabelNutrients } from "@/lib/ai/schemas";
import { applyEdits, swapEdit } from "@/lib/capture-client";
import type { ScoredHit } from "@/lib/capture/grounding";
import type { DraftItem } from "@/lib/capture/types";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { groundItem, labelFoodOf, proposeDraft } from "@/lib/server/capture";
import { markDraftSaved, savedDraftEntry } from "@/lib/server/capture-claim";
import { makeFakeSupabase, type DbRow } from "@/tests/server/_helpers";
import { deferred, rowsClient } from "@/tests/server/_ports_helpers";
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

describe("the same words after their meal was saved", () => {
  const AT = "2026-09-11T12:00:00+00:00", OFF = "2026-09-11T12:05:00+00:00";
  /** `capture_attempts` and `log_entries` as rows, with the claim function of migration 20270110140000. */
  function setup() {
    const attempts: DbRow[] = [], entries: DbRow[] = [];
    const base = makeProposeDb({ constraints: OPEN }).client as unknown as { from: (t: string) => unknown; rpc: (n: string, a?: DbRow) => Promise<unknown> };
    let hold: { reached: () => void; until: Promise<void> } | undefined, broken = false;
    const rows = makeFakeSupabase({ capture_attempts: attempts, log_entries: entries }, {
      onQuery: (s) => {
        if (s.table !== "log_entries") return undefined;
        if (broken) return { data: null, error: { message: "log down" } };
        if (!hold || s.mode !== "many") return undefined;
        const { reached, until } = hold;
        hold = undefined; reached(); return until.then(() => ({ data: [], error: null }));
      },
    });
    const claim = (a: DbRow) => {
      const held = attempts.find((r) => r.user_id === a.p_user_id && r.purpose === a.p_purpose && r.input_hash === a.p_input_hash);
      if (held) return { claimed: false, state: held.state, draft: held.draft };
      attempts.push({ user_id: a.p_user_id, purpose: a.p_purpose, input_hash: a.p_input_hash, claim_id: a.p_claim_id, state: "pending", draft: null });
      return { claimed: true, state: "pending", draft: null };
    };
    const client = {
      ...base, from: (t: string) => t === "capture_attempts" || t === "log_entries" ? rows.from(t) : base.from(t),
      rpc: async (n: string, a: DbRow = {}) => n === "capture_attempt_claim" ? { data: [claim(a)], error: null } : base.rpc(n, a),
    } as never;
    const type = (again?: string) => proposeDraft(client, client, "u1", { ...REQ, again } as never,
      { runCapture: capture, searchFoods: searchOf(CERTAIN) } as never);
    const meal = (id: string, food = "ref-egg"): DbRow =>
      ({ id, user_id: "u1", rev: 1, local_date: "2026-09-11", eaten_at: AT, deleted_at: null, items: [{ food_ref_id: food }] });
    return {
      type, meal, entries,
      /** The next request reads that the meal is off the log, and waits there until `go`. */
      holdNext: () => {
        const reached = deferred<void>(), until = deferred<void>();
        hold = { reached: () => reached.resolve(), until: until.promise };
        return { reached: reached.promise, go: () => until.resolve() };
      },
      breakLog: () => { broken = true; },
      save: async (draftId: string, id: string): Promise<string> => {
        const kept = await savedDraftEntry(client, client, "u1", { entry_id: id, draft_id: draftId });
        if (kept) return kept.id;
        entries.push(meal(id)); await markDraftSaved(client, "u1", draftId, id); return id;
      },
      remove: (id: string) => { entries.find((e) => e.id === id)!.deleted_at = OFF; },
      onLog: () => entries.filter((e) => e.deleted_at === null).map((e) => e.id),
    };
  }
  const [E1, E2, E3] = [uId(1), uId(2), uId(3)];
  const refused = (entryId?: string) => ({ status: 409, code: "duplicate_request", entryId });

  it("opens a new draft once the meal was removed", async () => {
    const t = setup(), first = await t.type();
    await t.save(first.draftId, E1); t.remove(E1);
    const second = await t.type();
    expect(second.draftId).not.toBe(first.draftId);
    await t.save(second.draftId, E2);
    expect(t.onLog()).toEqual([E2]);
    await expect(t.type()).rejects.toMatchObject(refused(E2));
  });
  it("names the meal that is still on the log, and opens a new draft when the person had it again", async () => {
    const t = setup(), first = await t.type();
    await t.save(first.draftId, E1);
    await expect(t.type()).rejects.toMatchObject({ ...refused(E1), message: "You logged this a few minutes ago." });
    const second = await t.type(E1);
    // Its answer was lost: the same tap, or the same words, bring the same draft.
    expect([(await t.type(E1)).draftId, (await t.type()).draftId]).toEqual([second.draftId, second.draftId]);
    await t.save(second.draftId, E2);
    // A late save of the first draft is still the first meal.
    expect([await t.save(first.draftId, E3), t.onLog()]).toEqual([E1, [E1, E2]]);
    // A late copy of the tap was about the first meal, so it opens nothing more.
    await expect(t.type(E1)).rejects.toMatchObject(refused(E2));
  });
  it.each([["the meal was removed", undefined], ["the person had it again", E1]])("makes one draft of two requests at once when %s", async (_, again) => {
    const t = setup();
    await t.save((await t.type()).draftId, E1);
    if (!again) t.remove(E1);
    capture.mockClear();
    const both = await Promise.allSettled([t.type(again), t.type(again)]);
    const drafts = both.flatMap((r) => r.status === "fulfilled" ? [r.value.draftId] : []);
    expect(both.flatMap((r) => r.status === "rejected" ? [r.reason.code] : [])).toEqual(["duplicate_request"]);
    expect([(await t.type(again)).draftId, capture.mock.calls.length]).toEqual([drafts[0], 1]);
  });
  it("refuses a retry while the first request still runs", async () => {
    const t = setup(), answer = await capture(), model = deferred<typeof answer>();
    await t.save((await t.type()).draftId, E1); t.remove(E1);
    capture.mockClear(); capture.mockImplementationOnce(() => model.promise);
    const running = t.type();
    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    await expect(t.type()).rejects.toMatchObject(refused());
    model.resolve(answer); const draft = await running;
    expect([(await t.type()).draftId, capture.mock.calls.length]).toEqual([draft.draftId, 1]);
  });
  it("a request that was overtaken does not open the meal that was saved in between", async () => {
    const t = setup();
    await t.save((await t.type()).draftId, E1); t.remove(E1);
    const held = t.holdNext(), slow = t.type();
    await held.reached;
    await t.save((await t.type()).draftId, E2);
    held.go();
    await expect(slow).rejects.toMatchObject({ code: "duplicate_request" });
    expect(t.onLog()).toEqual([E2]);
  });
  it("still refuses when Undo put the meal back under another id, but not for another meal at that time", async () => {
    const t = setup();
    await t.save((await t.type()).draftId, E1); t.remove(E1);
    t.entries.push(t.meal(E2));
    await expect(t.type()).rejects.toMatchObject(refused(E1));
    t.entries.splice(1, 1, t.meal(E3, "ref-toast"));
    expect((await t.type()).items).toHaveLength(1);
  });
  it("refuses and keeps the way on when the log cannot be read", async () => {
    const t = setup();
    await t.save((await t.type()).draftId, E1); t.remove(E1); t.breakLog();
    await expect(t.type()).rejects.toMatchObject(refused(E1));
    expect((await t.type(E1)).items).toHaveLength(1);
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
