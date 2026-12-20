import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUDIO_MIME_TYPES, CAPTURE_LABELS, PROPOSE_URL, SIGN_URL, applyEdits, canSave, captureActions,
  captureMedia, captureMetaFrom, captureText, commitDraft, mapCaptureError, pickAudioMimeType,
  policyCopy, slotForNow, spendNote, swapEdit, type DraftEdit, type EditedItem,
} from "@/lib/capture-client";
import {
  captureInputKey, clearDraft, draftForInput, draftPrefix, draftSaveWarning, loadDraft, saveDraft, type DraftStore,
} from "@/lib/capture/drafts";
import type { ProposeResponse } from "@/lib/capture/types";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { logCommitRequestSchema } from "@/lib/log/contract";
import { DEFAULT_RESIZE, targetSize } from "@/lib/media/resize";
import { ACCEPTED_AUDIO_TYPES } from "@/lib/media/validate";
import { commitNutritionUnchecked } from "@/lib/nutrition-display";
import { TEST_USER } from "@/tests/helpers/account";

const REF_A = "11111111-1111-4111-8111-111111111111", REF_B = "22222222-2222-4222-8222-222222222222";
const CTX = { localDate: "2026-09-11", tz: "America/New_York", slot: "meal-2" as const };
const AT = { eatenAt: new Date("2026-09-11T18:30:00.000Z"), tz: "UTC", slot: "meal-2" as const };
const SIGNED = {
  path: "media/9f1c/clip.m4a", expiresInSeconds: 60 as const,
  uploadUrl: "https://example.supabase.co/storage/v1/object/upload/signed/media/9f1c/clip.m4a",
};
const mkDraft = (draftId = "3b1f0c62-3d2c-4a52-9a1e-0c2f5d8a7b10", note?: string): ProposeResponse => ({
  draftId, method: "text", notes: note ? [note] : [], spend: { usedToday: 4, softCap: 30 },
  items: [{
    seq: 1, label: "Egg, whole, raw", foodRefId: REF_A, catalogFoodRevisionId: 910, grams: 100, qty: 2,
    unit: "each", portionId: 3, confidence: 0.82, policy: { verdict: "allowed" }, alternatives: [], autoResolved: true,
  }],
});
const DRAFT = mkDraft();
const twoItem = (): ProposeResponse => ({
  ...DRAFT, method: "photo",
  items: [DRAFT.items[0], {
    seq: 2, label: "White rice", foodRefId: null, catalogFoodRevisionId: null, grams: 180, qty: 1,
    unit: "portion", portionId: null, confidence: 0.41, policy: { verdict: "unverified" }, autoResolved: false,
    alternatives: [{ foodRefId: REF_B, label: "Rice, white, long-grain, cooked", score: 0.72 }],
  }],
});
const bodyOf = (init: RequestInit) => JSON.parse(String(init.body)) as Record<string, unknown>;
const jRes = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body),
  { status, headers: body === undefined ? undefined : { "content-type": "application/json" } });
const jFetch = (status: number, body: unknown) => vi.fn(async () => jRes(status, body)) as unknown as typeof fetch;
const seq = (steps: { status: number; body?: unknown }[]) => {
  const calls: { url: string; init: RequestInit }[] = []; let i = 0;
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return jRes(steps[Math.min(i, steps.length - 1)].status, steps[Math.min(i++, steps.length - 1)].body);
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
};
const okCommit = (extra: Record<string, unknown> = {}, sent?: Record<string, unknown>[]) =>
  (async (_u: string, init: RequestInit) => {
    sent?.push(bodyOf(init));
    return jRes(200, { status: "ok", entry_id: "e", rev: 1, items: [],
      totals: { local_date: "2026-09-11", nutrients: [], micro_coverage_pct: 0 }, ...extra });
  }) as unknown as typeof fetch;
describe("capture methods, audio, policy, meta, slot, and resize", () => {
  it("offers enabled methods (text, photo, scan, label), nothing with flag off, exclamation-free copy, and audio containers", () => {
    expect([
      captureActions({}), captureActions({ CAPTURE_METHODS: "text" }),
      captureActions({ NEXT_PUBLIC_CAPTURE_METHODS: "photo,text" }).map((a) => a.method),
      Object.keys(CAPTURE_LABELS).sort(), AUDIO_MIME_TYPES,
    ]).toEqual([[], [{ method: "text", label: CAPTURE_LABELS.text }], ["text", "photo"],
      ["label", "photo", "text", "voice"], ["audio/mp4", "audio/aac"]]);
    for (const label of Object.values(CAPTURE_LABELS)) expect(label).not.toMatch(/!/);
    for (const t of AUDIO_MIME_TYPES) expect(ACCEPTED_AUDIO_TYPES).toContain(t);
    expect([pickAudioMimeType(() => true), pickAudioMimeType((t) => t !== "audio/mp4"),
      pickAudioMimeType((t) => t === "audio/webm"), pickAudioMimeType(() => false)])
      .toEqual(["audio/mp4", "audio/aac", null, null]);
  });
  it("formats policyCopy, spendNote, captureMetaFrom, slotForNow, and targetSize", () => {
    for (const [policy, want] of [
      [{ verdict: "allowed" as const }, null], [{ verdict: "blocked" as const, reason: "allergen:gluten" }, "Has gluten"],
      [{ verdict: "blocked" as const, reason: "avoid_list" }, "On your avoid list"],
      [{ verdict: "blocked" as const, reason: "category:simple_sugars" }, "Simple sugars"],
      [{ verdict: "blocked" as const }, "Blocked"], [{ verdict: "blocked" as const, reason: "facet:meat" }, "Meat"],
      [{ verdict: "blocked" as const, reason: "facet:pork" }, "Contains pork"], [{ verdict: "unverified" as const }, "Not checked"],
    ] as const) expect(policyCopy(policy)).toBe(want);
    expect([
      spendNote({ usedToday: 4, softCap: 30 }), spendNote({ usedToday: 0, softCap: 0 }),
      captureMetaFrom({ method: "search", items: [] }), captureMetaFrom(undefined),
      captureMetaFrom({ method: "voice", items: [{ confidence: 0.9 }, { confidence: 0.41 }] }),
      captureMetaFrom({ method: "voice", items: [{ confidence: 0.9 }] }),
      captureMetaFrom({ method: "text", items: [{ confidence: null }, {}] }),
      captureMetaFrom({ method: "voice", items: [null, { confidence: 0.9 }] }),
    ]).toEqual(["4 of 30 today", undefined, null, null, { method: "voice", lowConfidence: true },
      { method: "voice", lowConfidence: false }, { method: "text", lowConfidence: false }, { method: "voice", lowConfidence: false }]);
    const day = [{ slot: "coffee" as const, time: "07:00" }, { slot: "meal-1" as const, time: "12:00" },
      { slot: "meal-2" as const, time: "16:00" }];
    expect([slotForNow(day, 13 * 60), slotForNow(day, 16 * 60), slotForNow(day, 6 * 60), slotForNow([], 9 * 60),
      slotForNow([{ slot: "coffee", time: "??" }, { slot: "meal-1", time: "08:00" }], 9 * 60)])
      .toEqual(["meal-1", "meal-2", "coffee", "meal-1", "meal-1"]);
    for (const [w, h, out] of [
      [4032, 3024, { width: 1600, height: 1200 }], [3024, 4032, { width: 1200, height: 1600 }],
      [800, 600, { width: 800, height: 600 }], [1600, 1600, { width: 1600, height: 1600 }],
      [10000, 1, { width: 1600, height: 1 }], [3000, 1999, { width: 1600, height: 1066 }],
      [Number.NaN, 100, { width: 1, height: 1 }],
    ] as const) expect(targetSize(w, h, 1600)).toEqual(out);
    expect(DEFAULT_RESIZE).toEqual({ longEdge: 1600, quality: 0.8 });
  });
});

describe("capture client", () => {
  const BLOCKED: ProposeResponse = { ...DRAFT, items: [{ ...DRAFT.items[0], policy: { verdict: "blocked", reason: "allergen:gluten" } }] };
  beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });

  it("handles captureText, status table errors, and captureMedia flows", async () => {
    const fn = jFetch(200, DRAFT);
    const out = await captureText("  two eggs and rice  ", { ...CTX, fetchFn: fn });
    expect(out).toMatchObject({ kind: "draft", draft: DRAFT });
    expect(out.kind === "draft" && out.run?.path).toBe("text");
    const [url, init] = (fn as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect([url, bodyOf(init as RequestInit)]).toEqual([PROPOSE_URL, { method: "text", ...CTX, text: "two eggs and rice" }]);

    const unused = jFetch(200, DRAFT);
    expect(await captureText("   ", { ...CTX, fetchFn: unused })).toMatchObject({ kind: "error", status: 0 });
    expect(unused).not.toHaveBeenCalled();
    const down = vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
    await expect(captureText("rice", { ...CTX, fetchFn: down }))
      .resolves.toMatchObject({ kind: "error", status: 0, message: "Capture did not answer. Try search." });

    expect(mapCaptureError(429, "spend_cap")).toEqual({ kind: "error", status: 429, message: "Daily capture limit reached" });
    expect(mapCaptureError(503, "provider_unavailable"))
      .toEqual({ kind: "error", status: 503, message: "Capture is resting, try search" });
    expect([mapCaptureError(422, "schema_invalid").kind, mapCaptureError(409, "duplicate_request").kind])
      .toEqual(["empty", "duplicate"]);
    for (const [st, err] of [
      [401, "unauthorized"], [403, "media_not_owned"], [413, "too_large"],
      [415, "unsupported_media"], [429, "rate_limited"], [404, "not_found"],
    ] as const) {
      const m = mapCaptureError(st, err);
      expect(m.kind).toBe("error");
      if (m.kind === "error") expect(m.message).not.toBe("Capture did not answer. Try search.");
    }
    expect(mapCaptureError(500, "kaboom"))
      .toEqual({ kind: "error", status: 500, message: "Capture did not answer. Try search." });

    const ok = seq([{ status: 200, body: SIGNED }, { status: 200 }, { status: 200, body: { ...DRAFT, method: "voice" } }]);
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mp4" });
    expect((await captureMedia("voice", blob, { ...CTX, fetchFn: ok.fetchFn })).kind).toBe("draft");
    expect(ok.calls.map((c) => c.url)).toEqual([SIGN_URL, SIGNED.uploadUrl, PROPOSE_URL]);
    expect(bodyOf(ok.calls[0].init)).toEqual({ kind: "audio", contentType: "audio/mp4", bytes: 3 });
    expect([ok.calls[1].init.method, ok.calls[1].init.body]).toEqual(["PUT", blob]);
    expect((ok.calls[1].init.headers as Record<string, string>)["content-type"]).toBe("audio/mp4");
    expect(bodyOf(ok.calls[2].init)).toEqual({ method: "voice", ...CTX, mediaPath: SIGNED.path });

    const lbl = seq([{ status: 200, body: SIGNED }, { status: 200 }, { status: 200, body: { ...DRAFT, method: "label" } }]);
    await captureMedia("label", new Blob(["x"], { type: "image/jpeg" }), { ...CTX, fetchFn: lbl.fetchFn });
    expect(bodyOf(lbl.calls[0].init).kind).toBe("image");

    const badSign = seq([{ status: 415, body: { error: "unsupported_media", message: "no" } }]);
    expect(await captureMedia("photo", new Blob(["x"], { type: "image/heic" }), { ...CTX, fetchFn: badSign.fetchFn }))
      .toMatchObject({ kind: "error", status: 415 });
    expect(badSign.calls).toHaveLength(1);
    const badPut = seq([{ status: 200, body: SIGNED }, { status: 403 }]);
    expect(await captureMedia("photo", new Blob(["x"], { type: "image/jpeg" }), { ...CTX, fetchFn: badPut.fetchFn }))
      .toMatchObject({ kind: "error", status: 403, message: "The upload did not finish. Try again." });
    expect(badPut.calls).toHaveLength(2);
  });

  it("applies edits, swaps, verdicts, and save guards", () => {
    const picked = { grams: 50, qty: 1, unit: "portion" as const, portionId: 3 };
    const nudged = { grams: 120, qty: 120, unit: "g" as const, portionId: null };
    const ed = (items: ProposeResponse["items"], patch: Record<number, DraftEdit>) => applyEdits(items, patch);
    expect(ed(DRAFT.items, {})[0].wasEdited).toBe(false);
    expect(ed(DRAFT.items, { 1: { grams: 120 } })[0]).toMatchObject({ ...nudged, wasEdited: true });
    expect(ed(DRAFT.items, { 1: picked })[0]).toMatchObject({ ...picked, wasEdited: true });
    expect(ed(DRAFT.items, { 1: { ...picked, grams: 120 } })[0]).toMatchObject({ ...picked, grams: 120 });
    expect(ed(DRAFT.items, { 1: { ...picked, ...nudged } })[0]).toMatchObject(nudged);
    expect(ed(twoItem().items, { 2: { foodRefId: REF_B, label: "Rice, white" } })[1]).toMatchObject({
      foodRefId: REF_B, label: "Rice, white", catalogFoodRevisionId: null, wasEdited: true, policy: { verdict: "unverified" },
    });
    const withPol = twoItem();
    withPol.items[1].alternatives = [{ foodRefId: REF_B, label: "Rice, white, long-grain, cooked", score: 0.72,
      policy: { verdict: "blocked", reason: "avoid_list" } }];
    expect(ed(withPol.items, { 2: { foodRefId: REF_B, label: "Rice, white" } })[1].policy)
      .toEqual({ verdict: "blocked", reason: "avoid_list" });
    const rice = twoItem();
    rice.items[1] = { ...rice.items[1], foodRefId: "ref-raw", grams: 185, qty: 1, unit: "cup", portionId: 13, alternatives: [
      { foodRefId: REF_B, label: "Rice, white, cooked", score: 0.46, grams: 158 },
      { foodRefId: "ref-c", label: "Rice, parboiled", score: 0.4 },
    ] };
    const edit = (...ps: ((it: EditedItem) => DraftEdit)[]) => {
      let cur: DraftEdit = {};
      for (const p of ps) cur = { ...cur, ...p(ed(rice.items, { 2: cur })[1]) };
      return ed(rice.items, { 2: cur })[1];
    };
    const swapTo = (i: number) => (it: EditedItem) => swapEdit(it, it.alternatives[i]);
    expect(edit(swapTo(0))).toMatchObject({ foodRefId: REF_B, grams: 158, qty: 158, unit: "g", portionId: null, wasEdited: true });
    expect(edit(() => ({ grams: 370, qty: 2, unit: "portion", portionId: 13 }), swapTo(0)))
      .toMatchObject({ grams: 158, qty: 158, unit: "g", portionId: null });
    expect(edit(swapTo(1))).toMatchObject({ grams: 185, qty: 185, unit: "g", portionId: null });
    expect(edit(() => ({ grams: 200, qty: 200, unit: "g", portionId: null }), swapTo(0)))
      .toMatchObject({ foodRefId: REF_B, grams: 200, qty: 200, unit: "g", portionId: null });
    expect(edit(swapTo(0), (it) => swapEdit(it, { foodRefId: "ref-raw", label: "Rice, white, raw", score: 1 })))
      .toMatchObject({ grams: 185, qty: 1, unit: "cup", portionId: 13 });
    expect(ed(DRAFT.items, { 1: { foodRefId: REF_B, catalogFoodRevisionId: 80, label: "Banana, raw" } })[0])
      .toMatchObject({ foodRefId: REF_B, catalogFoodRevisionId: 80, qty: 100, unit: "g", portionId: null,
        policy: { verdict: "unverified" }, wasEdited: true });
    expect([canSave(ed(twoItem().items, {})), canSave(ed(twoItem().items, { 2: { removed: true } })),
      canSave(ed(BLOCKED.items, {})), canSave(ed(BLOCKED.items, { 1: { removed: true } }))]).toEqual([false, true, true, false]);
  });
  it("commits drafts with unchecked flag, revisions, schema, label flag, empty guard, and blocked items", async () => {
    expect([
      commitNutritionUnchecked(await commitDraft(DRAFT, {}, { ...AT, fetchImpl: okCommit({ nutrition_unchecked: true }) })),
      commitNutritionUnchecked(await commitDraft(DRAFT, {}, { ...AT, fetchImpl: okCommit() })),
    ]).toEqual([true, false]);
    const bodies: Record<string, unknown>[] = [], fetchImpl = okCommit({}, bodies), two = twoItem();
    await commitDraft(DRAFT, { 1: { foodRefId: REF_B, catalogFoodRevisionId: 80, label: "Banana, raw" } }, { ...AT, fetchImpl });
    expect(bodies[0]).toMatchObject({ items: [{ food_ref_id: REF_B, food_revision_id: 80, qty: 100, unit: "g", portion_id: null }] });
    expect(await commitDraft(two, { 1: { grams: 120 }, 2: { removed: true } }, { ...AT, fetchImpl })).toMatchObject({ status: "ok" });
    expect(logCommitRequestSchema.safeParse(bodies[1]).success).toBe(true);
    expect(bodies[1]).toMatchObject({ method: "photo", draft_id: two.draftId, tz: "UTC", slot: "meal-2",
      items: [{ seq: 1, food_ref_id: REF_A, grams: 120, qty: 120, unit: "g", food_revision_id: 910, was_edited: true }] });
    const labelFood = { name: "Crackers", per100g: {}, allergenTags: [] };
    await commitDraft({ ...DRAFT, method: "label", labelFood }, {}, { ...AT, saveLabelAsFood: true, fetchImpl });
    await commitDraft({ ...DRAFT, method: "photo", labelFood }, {}, { ...AT, saveLabelAsFood: true, fetchImpl });
    expect([bodies[2].save_label_as_food, bodies[3].save_label_as_food]).toEqual([true, undefined]);
    const unused = vi.fn() as unknown as typeof fetch;
    expect(await commitDraft(DRAFT, { 1: { removed: true } }, { tz: "UTC", slot: "meal-2", fetchImpl: unused }))
      .toMatchObject({ status: "invalid" });
    expect(unused).not.toHaveBeenCalled();
    const bFetch = vi.fn(okCommit({ flagged: [{ path: "items.0", message: "blocked:allergen:gluten" }] })) as unknown as typeof fetch;
    expect(await commitDraft(BLOCKED, {}, { tz: "UTC", slot: "meal-2", fetchImpl: bFetch })).toMatchObject({ status: "ok" });
    expect(bFetch).toHaveBeenCalledTimes(1);
  });
});
describe("draft storage per account", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  let prefix = "";
  const fakeStore = (onSet?: () => void): DraftStore & { map: Map<string, string> } => {
    const map = new Map<string, string>();
    return { map, get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null,
      getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { onSet?.(); map.set(k, v); },
      removeItem: (k) => { map.delete(k); } };
  };
  beforeEach(() => { unbindAccount(); bindAccount(A); prefix = draftPrefix()!; });
  it("isolates per account, round-trips, validates errors/size, indexes by input, and formats warnings", async () => {
    const store = fakeStore(), s2 = fakeStore(), empty = fakeStore(), byIn = fakeStore();
    expect(prefix).toBe(`smc:u:${A}:draft:`);
    saveDraft(mkDraft("d1", "two eggs"), store, new Date(), "text:two eggs");
    bindAccount(B);
    expect([loadDraft("d1", store), draftForInput("text:two eggs", store)]).toEqual([null, null]);
    unbindAccount();
    expect(saveDraft(mkDraft("d1", "two eggs"), fakeStore())).toBe("unavailable");
    bindAccount(A);
    expect([saveDraft(mkDraft("d1", "two eggs"), s2), [...s2.map.keys()]]).toEqual(["ok", [`${prefix}d1`]]);
    expect([loadDraft("d1", s2)?.items[0].grams, loadDraft("nope", fakeStore())]).toEqual([100, null]);
    s2.setItem(`${prefix}bad`, "{not json");
    saveDraft(mkDraft("d2", "two eggs"), s2);
    clearDraft("d1", s2);
    expect([loadDraft("bad", s2), loadDraft("d1", s2), loadDraft("d2", s2) !== null]).toEqual([null, null, true]);
    expect([saveDraft(mkDraft("d1", "x".repeat(70_000)), empty), empty.map.size]).toEqual(["too_large", 0]);
    expect(saveDraft(mkDraft("d1", "two eggs"), fakeStore(() => { throw new Error("QuotaExceededError"); }))).toBe("unavailable");
    saveDraft(mkDraft("mine", "two eggs"), byIn, new Date("2026-09-11T10:00:00.000Z"), "text:black coffee");
    saveDraft(mkDraft("other", "two eggs"), byIn, new Date("2026-09-11T10:04:00.000Z"), "text:toast");
    saveDraft(mkDraft("unkeyed", "two eggs"), byIn, new Date("2026-09-11T10:05:00.000Z"));
    expect(draftForInput("text:black coffee", byIn)?.draftId).toBe("mine");
    clearDraft("mine", byIn);
    expect([draftForInput("text:black coffee", byIn), draftForInput(null, byIn)]).toEqual([null, null]);
    expect(await captureInputKey({ method: "text", text: " Black coffee " }))
      .toBe(await captureInputKey({ method: "text", text: "black coffee" }));
    const k1 = await captureInputKey({ method: "photo", blob: new Blob(["one"]) });
    expect([k1 === await captureInputKey({ method: "photo", blob: new Blob(["one"]) }),
      k1 === await captureInputKey({ method: "photo", blob: new Blob(["two"]) })]).toEqual([true, false]);
    expect([saveDraft(mkDraft("d1"), null), loadDraft("d1", null), draftForInput("text:x", null),
      draftSaveWarning("ok"), draftSaveWarning("too_large"), draftSaveWarning("unavailable")])
      .toEqual(["unavailable", null, null, null, expect.any(String), expect.any(String)]);
  });
});
