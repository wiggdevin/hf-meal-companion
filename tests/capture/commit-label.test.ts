import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyEdits, canSave, commitDraft } from "@/lib/capture-client";
import { labelItemSeq } from "@/lib/capture/label-food";
import { projectedCaptureMacros } from "@/lib/capture/preview";
import type { ProposeResponse } from "@/lib/capture/types";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { mergedItems } from "@/lib/log/card-items";
import type { LogCommitRequest } from "@/lib/log/contract";
import { labelFoodIdFor } from "@/lib/log/op-id";
import { applyLogEntry } from "@/lib/server/log";
import {
  commitLabelFood, LABEL_FOOD_PLACEHOLDER_REF, labelKey, sameLabelFood, type LabelFoodInput,
} from "@/lib/server/log-label-food";
import type { LoggedFood } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";
import { DRAFT_ID, ENTRY_ID, fakeClient, ITEM_ID, PER_100G, REF_A, req } from "@/tests/helpers/log-fake-client";
import { syntheticJpeg, syntheticJpegWithExif } from "@/tests/helpers/synthetic-images";
import { nullPer100g, uId } from "./_helpers";

const P100 = nullPer100g({ energy_kcal: 60, protein: 0.4 });
const [E1, DRAFT_UUID, I3, OTHER_REF, THUMB_UUID] = [1, 2, 3, 4, 5].map(uId);
const E2 = "11111111-1111-4111-8111-222222222222";
const E3 = "11111111-1111-4111-8111-333333333333";
const COMMIT_REQ = {
  entry_id: E1, eaten_at: "2026-09-11T16:00:00.000Z", tz: "UTC", local_date: "2026-09-11",
  slot: "meal-1", method: "label", draft_id: DRAFT_UUID, save_label_as_food: true,
  items: [{ id: I3, seq: 0, food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, qty: 1, unit: "whole", grams: 90 }],
};
const LABEL = { name: "Pear pouch", brand: "Serenity", per100g: P100, ingredientsText: "pear", allergenTags: [] };
const CLEAR = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] };

function fakeCommitDb(opts: { media?: { path: string }[]; existing?: boolean;
  profile?: Record<string, unknown> | null; stored?: Uint8Array } = {}) {
  const uploads: { key: string; bytes: Uint8Array }[] = [];
  const writes: { table: string; row: unknown }[] = [];
  const updates: { table: string; patch: unknown; filters: string[] }[] = [];
  const removed: string[] = [];
  const rpc = vi.fn(async (name: string) => name === "get_or_create_food_ref"
    ? { data: "ref-new", error: null } : { data: { status: opts.existing ? "duplicate" : "applied", rev: 1 }, error: null });
  const from = vi.fn((table: string) => {
    const c: Record<string, unknown> = {};
    for (const m of ["eq", "order", "like", "match"]) c[m] = vi.fn(() => c);
    c.limit = vi.fn(async () => ({ data: [], error: null }));
    c.select = vi.fn(() => table === "media_objects"
      ? { ...c, eq: vi.fn(() => ({ ...c, like: vi.fn(async () => ({ data: opts.media ?? [], error: null })) })) } : c);
    c.in = vi.fn(async (_c: string, ids: string[]) => ({ data: ids.map((id) => ({ id })), error: null }));
    c.insert = vi.fn((row: unknown) => ({ select: () => ({ single: async () => {
      writes.push({ table, row }); return { data: { id: "uf-1" }, error: null }; } }) }));
    c.update = vi.fn((patch: unknown) => {
      const filters: string[] = []; updates.push({ table, patch, filters });
      const link: Record<string, unknown> = { then: (r: (v: { error: null }) => unknown) => Promise.resolve({ error: null }).then(r) };
      for (const m of ["eq", "is", "lte", "match"]) link[m] = (col: string, v: unknown) => {
        filters.push(`${m}:${col}=${String(v)}`); return link; };
      return link;
    });
    c.maybeSingle = vi.fn(async () => table === "constraint_profiles" ? { data: opts.profile ?? null, error: null }
      : opts.existing && table === "log_entries" ? { data: { id: E1 }, error: null }
      : opts.existing && table === "log_items" ? { data: { food_ref_id: "ref-existing" }, error: null } : { data: null, error: null });
    return c;
  });
  const storage = { from: () => ({
    remove: vi.fn(async (keys: string[]) => { removed.push(...keys); return { error: null }; }),
    download: vi.fn(async () => ({ data: new Blob([(opts.stored ?? syntheticJpeg()).slice()], { type: "image/jpeg" }), error: null })),
    upload: vi.fn(async (key: string, body: Blob) => {
      uploads.push({ key, bytes: new Uint8Array(await body.arrayBuffer()) }); return { error: null }; }),
  }) };
  return { writes, updates, removed, uploads, rpc, client: { rpc, from, storage } as never };
}
const apply = (db: ReturnType<typeof fakeCommitDb>, body: unknown, opts: Record<string, unknown> = {}) =>
  applyLogEntry(db.client, "u1", body, { admin: db.client, ...opts });

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });

describe("applyLogEntry label capture and plate thumbnail (W125)", () => {
  const PHOTO = { ...COMMIT_REQ, method: "photo", save_label_as_food: undefined,
    items: [{ ...COMMIT_REQ.items[0], food_ref_id: OTHER_REF }] };
  const THUMB = `media/u1/${THUMB_UUID}.jpg`;
  const linked = (db: ReturnType<typeof fakeCommitDb>) =>
    db.updates.some((u) => u.table === "media_objects" && (u.patch as { entry_id?: string }).entry_id);
  it("creates label food, deletes media, enforces validation, unions allergen tags, and ignores replays/searches", async () => {
    const db = fakeCommitDb({ media: [{ path: `media/u1/${DRAFT_UUID}.jpg` }] });
    const out = await apply(db, COMMIT_REQ, { labelFood: LABEL });
    const id = labelFoodIdFor("u1", E1);
    expect(out.status === "ok" && out.user_food_id).toBe(id);
    expect(db.rpc).toHaveBeenCalledWith("get_or_create_food_ref",
      { p_user_id: "u1", p_kind: "user", p_catalog_food_id: null, p_user_food_id: id });
    expect(db.removed).toEqual([`u1/${DRAFT_UUID}.jpg`]);
    const short = Object.fromEntries(Object.entries(P100).filter(([c]) => c !== "energy_kcal_calc"));
    for (const [body, labelFood] of [
      [COMMIT_REQ, undefined], [COMMIT_REQ, { ...LABEL, per100g: short }],
      [{ ...COMMIT_REQ, items: [{ ...COMMIT_REQ.items[0], food_ref_id: OTHER_REF }] }, LABEL],
    ] as const) {
      const bad = fakeCommitDb();
      expect(await apply(bad, body, { labelFood })).toMatchObject({ status: "invalid" });
      expect(bad.writes).toEqual([]);
    }
    const appleDb = fakeCommitDb({ profile: CLEAR });
    await apply(appleDb, COMMIT_REQ, { labelFood: { ...LABEL, ingredientsText: "apple, water", allergenTags: [] } });
    expect((appleDb.writes.find((w) => w.table === "user_foods")?.row as { allergen_tags: string[] }).allergen_tags).toEqual(["apple"]);
    const nutDb = fakeCommitDb({ profile: CLEAR });
    await apply(nutDb, COMMIT_REQ, { labelFood: { ...LABEL, ingredientsText: "peanuts, raisins, almonds", allergenTags: [] } });
    expect((nutDb.writes.find((w) => w.table === "user_foods")?.row as { allergen_tags: string[] }).allergen_tags).toContain("peanut");
    const replayDb = fakeCommitDb({ existing: true });
    const replay = await apply(replayDb, COMMIT_REQ, { labelFood: LABEL });
    expect(replay).toMatchObject({ status: "ok" });
    expect(replay.status === "ok" && "user_food_id" in replay).toBe(false);
    expect(replayDb.rpc).not.toHaveBeenCalledWith("get_or_create_food_ref", expect.anything());
    expect(replayDb.writes).toEqual([]);
    const searchDb = fakeCommitDb();
    expect((await apply(searchDb, { ...COMMIT_REQ, method: "search", draft_id: undefined, save_label_as_food: undefined,
      items: [{ ...COMMIT_REQ.items[0], food_ref_id: OTHER_REF }] })).status).toBe("ok");
    expect(searchDb.removed).toEqual([]);
  });
  it("links own thumbnail, rejects foreign/full-size/label/replay, strips EXIF, and skips corrupt bytes", async () => {
    const ok = fakeCommitDb();
    await apply(ok, PHOTO, { thumbnailPath: THUMB });
    expect(ok.updates.find((u) => u.table === "media_objects" && (u.patch as { entry_id?: string }).entry_id)?.filters)
      .toEqual([`eq:path=${THUMB}`, "eq:user_id=u1", "eq:kind=image", "is:entry_id=null", "is:deleted_at=null", "lte:bytes=262144"]);
    for (const [path, body, opts] of [
      [`media/u2/${THUMB_UUID}.jpg`, PHOTO, {}], [`media/u1/${DRAFT_UUID}.jpg`, PHOTO, {}],
      [THUMB, COMMIT_REQ, {}], [THUMB, PHOTO, { existing: true }],
    ] as const) {
      const db = fakeCommitDb(opts); await apply(db, body, { labelFood: LABEL, thumbnailPath: path });
      expect(linked(db)).toBe(false);
    }
    const exif = fakeCommitDb({ stored: syntheticJpegWithExif() });
    await apply(exif, PHOTO, { thumbnailPath: THUMB });
    expect(exif.uploads).toHaveLength(1); expect(exif.uploads[0].key).toBe(THUMB.replace(/^media\//, ""));
    const text = Buffer.from(exif.uploads[0].bytes).toString("latin1");
    expect(text).not.toContain("Exif"); expect(text).not.toContain("GPS_LAT_LONG"); expect(linked(exif)).toBe(true);
    const bad = fakeCommitDb({ stored: new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 1, 0, 1]) });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await apply(bad, PHOTO, { thumbnailPath: THUMB });
    expect([bad.uploads, linked(bad)]).toEqual([[], false]); spy.mockRestore();
  });
});

describe("label save as my food, validation, preview, confirm sheet, and dedupe (A030, A036, W124, W125)", () => {
  const LABEL_DRAFT: ProposeResponse = {
    draftId: DRAFT_ID, method: "label", notes: [], spend: { usedToday: 1, softCap: 30 },
    items: [{ seq: 1, label: "Seeded crackers", foodRefId: null, catalogFoodRevisionId: null, grams: 30, qty: 1,
      unit: "whole", portionId: null, confidence: 0.9, policy: { verdict: "unverified" }, alternatives: [], autoResolved: false }],
    labelFood: { name: "Seeded crackers", brand: "Acme", per100g: PER_100G, ingredientsText: "rice flour, seeds, salt",
      allergenTags: [], allergenWarnings: [{ allergen: "sesame", outcome: "unknown", text: "Check the label" }] },
  };
  async function bodyFor(draft: ProposeResponse, ctx: Partial<Parameters<typeof commitDraft>[2]>) {
    let sent: Record<string, unknown> | null = null;
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ status: "ok", entry_id: "e", rev: 1, items: [],
        totals: { local_date: "2026-09-11", nutrients: [], micro_coverage_pct: 0 } }),
      { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const out = await commitDraft(draft, {}, { entryId: ENTRY_ID, tz: "UTC", slot: "meal-2",
      eatenAt: new Date("2026-09-11T16:00:00.000Z"), fetchImpl, ...ctx });
    return { out, sent: sent as Record<string, unknown> | null };
  }
  const LABEL_BODY = { name: "Seeded crackers", per100g: PER_100G, allergenTags: [] };
  const LABEL_ITEM = { id: ITEM_ID, seq: 1, food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, qty: 30, unit: "g", grams: 30 };
  const PINNED = { id: "10000000-0000-4000-8000-000000000002", seq: 2, food_ref_id: REF_A,
    qty: 1, unit: "g", grams: 50, food_revision_id: 99 };
  const lReq = (items: Record<string, unknown>[]) => req(items, { method: "label", draft_id: DRAFT_ID, save_label_as_food: true });
  it("gates ungrounded save, commits placeholder+label_food, validates before insert, and handles preview/sheet", async () => {
    const items = applyEdits(LABEL_DRAFT.items, {});
    expect([canSave(items, labelItemSeq(LABEL_DRAFT, {}, true)), canSave(items, labelItemSeq(LABEL_DRAFT, {}, false))])
      .toEqual([true, false]);
    const { out, sent } = await bodyFor(LABEL_DRAFT, { saveLabelAsFood: true });
    expect(out).toMatchObject({ status: "ok" });
    expect(sent).toMatchObject({ method: "label", save_label_as_food: true,
      items: [{ food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, food_revision_id: null, portion_id: null, grams: 30, qty: 30, unit: "g" }],
      label_food: { name: "Seeded crackers", brand: "Acme", allergenTags: [], ingredientsText: "rice flour, seeds, salt" } });
    expect((sent?.label_food as Record<string, unknown>).allergenWarnings).toBeUndefined();
    const okDb = fakeClient({ tables: { food_refs: [{ id: "ref-for-label", kind: "user", user_food_id: "uf" }] },
      rpc: { apply_sync_op: { status: "applied", rev: 1 }, get_or_create_food_ref: "ref-for-label" } });
    expect((await applyLogEntry(okDb.client, "u1", sent, { labelFood: sent?.label_food })).status).toBe("ok");
    const op = okDb.rpc.mock.calls.find((c) => c[0] === "apply_sync_op")?.[1] as
      { p_op: { payload: { items: { food_ref_id: string }[] } } };
    expect(op.p_op.payload.items[0].food_ref_id).toBe("ref-for-label");
    const grounded: ProposeResponse = { ...LABEL_DRAFT, items: [{ ...LABEL_DRAFT.items[0], foodRefId: REF_A, catalogFoodRevisionId: 7 }] };
    const off = (await bodyFor(grounded, { saveLabelAsFood: false })).sent;
    expect([off?.save_label_as_food, off?.label_food, labelItemSeq(grounded, { 1: { foodRefId: "other" } }, true),
      labelItemSeq(grounded, { 1: { removed: true } }, true)]).toEqual([undefined, undefined, null, null]);
    const staleDb = fakeClient({ tables: { food_refs: [{ id: REF_A, kind: "catalog", user_food_id: null, catalog_food_id: 7 }],
      catalog_food_revisions: [{ id: 99, catalog_food_id: 7, is_active: false }] },
    rpc: { apply_sync_op: { status: "applied", rev: 1 }, get_or_create_food_ref: "ref-x" } });
    expect((await applyLogEntry(staleDb.client, "u1", lReq([LABEL_ITEM, PINNED]), { labelFood: LABEL_BODY })).status)
      .toBe("stale_revision");
    expect(staleDb.inserted.some((i) => i.table === "user_foods")).toBe(false);
    const badRefDb = fakeClient({ rpc: { get_or_create_food_ref: "ref-x" } });
    expect(await applyLogEntry(badRefDb.client, "u1", lReq([LABEL_ITEM, { ...PINNED, food_revision_id: null }]),
      { labelFood: LABEL_BODY })).toMatchObject({ status: "invalid",
      issues: [{ path: "items.1.food_ref_id", message: "unknown food_ref_id" }] });
    expect(badRefDb.inserted.some((i) => i.table === "user_foods")).toBe(false);
    const id = labelFoodIdFor("u1", ENTRY_ID);
    const dupDb = fakeClient({ tables: { user_foods: [{ id }], food_refs: [{ id: "ref-x", kind: "user", user_food_id: id }] },
      rpc: { apply_sync_op: { status: "applied", rev: 1 }, get_or_create_food_ref: "ref-x" },
      insertError: { user_foods: { code: "23505", message: "duplicate key" } } });
    const dup = await applyLogEntry(dupDb.client, "u1", lReq([LABEL_ITEM]), { labelFood: LABEL_BODY });
    expect([dup.status, dupDb.inserted.find((i) => i.table === "user_foods")?.row.id,
      (dup as { user_food_id?: string }).user_food_id]).toEqual(["ok", id, undefined]);
    expect(dupDb.rpc.mock.calls.find((c) => c[0] === "get_or_create_food_ref")?.[1]).toMatchObject({ p_user_food_id: id });
    const heldDb = fakeClient({ tables: { log_items: [{ entry_id: ENTRY_ID, id: ITEM_ID, seq: 1, food_ref_id: "ref-held" }],
      food_refs: [{ id: "ref-held", kind: "user", user_food_id: "uf" }] }, rpc: { apply_sync_op: { status: "applied", rev: 1 } } });
    expect((await applyLogEntry(heldDb.client, "u1", lReq([LABEL_ITEM]), { labelFood: LABEL_BODY })).status).toBe("ok");
    expect(heldDb.inserted.some((i) => i.table === "user_foods")).toBe(false);
    const per100g = { ...PER_100G, energy_kcal: 500, protein: 10, carbohydrate: 60, fat_total: 20 };
    expect(projectedCaptureMacros(items, { proposal: LABEL_DRAFT }, { seq: 1, per100g }))
      .toMatchObject({ kcal: 150, protein: 3, carbs: 18, fat: 6 });
    expect(projectedCaptureMacros(items, { proposal: LABEL_DRAFT }, { seq: null, per100g })).toBeNull();
    const entry = { id: ENTRY_ID, foodId: "f", name: "Seeded crackers", portionLabel: "30 g", qty: 1, grams: 30,
      macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, at: "2026-09-11T16:00:00.000Z",
      items: [{ id: ITEM_ID, seq: 1, food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, grams: 30, qty: 30, unit: "g", snapshot: {},
        foodId: "catalog:0", name: "Seeded crackers", portionLabel: "30 g", macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 } }],
    } as LoggedFood;
    expect(mergedItems(entry, [{ id: ITEM_ID, seq: 1, food_ref_id: "ref-real", grams: 30, qty: 30, unit: "g", snapshot: {} }])[0])
      .toMatchObject({ name: "Seeded crackers", food_ref_id: "ref-real" });
    expect((await bodyFor(LABEL_DRAFT, { saveLabelAsFood: true, title: "Crackers (seeded)", labelName: "Crackers (seeded)" })).sent)
      .toMatchObject({ title: "Crackers (seeded)", label_food: { name: "Crackers (seeded)", brand: "Acme" } });
    const photo: ProposeResponse = { ...LABEL_DRAFT, method: "photo", labelFood: undefined,
      items: [{ ...LABEL_DRAFT.items[0], foodRefId: REF_A, policy: { verdict: "allowed" } }] };
    const path = `media/${TEST_USER}/${THUMB_UUID}.jpg`;
    expect((await bodyFor(photo, { thumbnailPath: path })).sent).toMatchObject({ thumbnail_path: path });
    const labelSent = (await bodyFor(LABEL_DRAFT, { saveLabelAsFood: true, thumbnailPath: path })).sent;
    expect(labelSent && "thumbnail_path" in labelSent).toBe(false);
  });
  it("dedupes rounded rescans, splits products/allergens/ingredients, and checks core codes", async () => {
    const p100 = (over: Record<string, number | null>) => nullPer100g(over) as LabelFoodInput["per100g"];
    const BAR: LabelFoodInput = { name: "Peanut Butter Bar", brand: "Trail Co",
      per100g: p100({ energy_kcal: 450, protein: 20, carbohydrate: 45, fat_total: 22 }),
      ingredientsText: "oats, peanuts, honey", allergenTags: [] };
    const labelDb = () => {
      const foods: Record<string, unknown>[] = []; const inserts: Record<string, unknown>[] = [];
      const from = vi.fn((table: string) => {
        const c: Record<string, unknown> = { limit: async () => ({ data: table === "user_foods" ? foods : [], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
          insert: (row: Record<string, unknown>) => ({ select: () => ({ single: async () => {
            inserts.push(row); foods.push({ ...row, deleted_at: null }); return { data: { id: row.id }, error: null }; } }) }) };
        for (const m of ["select", "eq", "is", "order"]) c[m] = () => c; return c;
      });
      const rpc = vi.fn(async (_n: string, a: { p_user_food_id: string }) => ({ data: `ref-${a.p_user_food_id}`, error: null }));
      return { inserts, client: { from, rpc } as unknown as SupabaseClient };
    };
    const scanReq = (entryId: string) => ({ entry_id: entryId, eaten_at: "2026-10-17T12:00:00.000Z", tz: "UTC",
      local_date: "2026-10-17", slot: "meal-1", method: "label", draft_id: DRAFT_UUID, save_label_as_food: true,
      items: [{ id: `${entryId.slice(0, 35)}9`, seq: 1, food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, qty: 40, unit: "g",
        grams: 40, portion_id: null, food_revision_id: null, was_edited: false }] }) as LogCommitRequest;
    const s1 = labelDb(); const r1 = scanReq(E1); const r2 = scanReq(E2);
    const one = await commitLabelFood(s1.client, "u1", r1, BAR);
    const two = await commitLabelFood(s1.client, "u1", r2, { ...BAR, name: "peanut  butter bar", brand: "TRAIL CO",
      per100g: p100({ energy_kcal: 452, protein: 20.2, carbohydrate: 45, fat_total: 22 }) });
    expect([s1.inserts.length, one.userFoodId, two.userFoodId, r2.items[0].food_ref_id])
      .toEqual([1, s1.inserts[0].id, undefined, r1.items[0].food_ref_id]);
    const [s2, s3, s4] = [labelDb(), labelDb(), labelDb()];
    await commitLabelFood(s2.client, "u1", scanReq(E1), BAR);
    await commitLabelFood(s2.client, "u1", scanReq(E2), { ...BAR,
      per100g: p100({ energy_kcal: 380, protein: 20, carbohydrate: 45, fat_total: 22 }) });
    await commitLabelFood(s2.client, "u1", scanReq(E3), { ...BAR, brand: "Other Co" });
    await commitLabelFood(s3.client, "u1", scanReq(E1), { ...BAR, ingredientsText: "oats, honey" });
    await commitLabelFood(s3.client, "u1", scanReq(E2), BAR);
    await commitLabelFood(s4.client, "u1", scanReq(E1), BAR);
    await commitLabelFood(s4.client, "u1", scanReq(E2), { ...BAR, ingredientsText: "oats, peanuts, honey, gelatin" });
    expect([s2.inserts.length, s3.inserts.length, s4.inserts.length]).toEqual([3, 2, 2]);
    // Without an ingredients list, two products or two recipes may share the brand, the name and the numbers.
    const [plain, listed, branded] = [labelDb(), labelDb(), labelDb()];
    const PLAIN: LabelFoodInput = { name: "Protein bar", per100g: BAR.per100g, allergenTags: [] };
    const [p1, p2] = [scanReq(E1), scanReq(E2)];
    await commitLabelFood(plain.client, "u1", p1, PLAIN);
    await commitLabelFood(plain.client, "u1", p2, { ...PLAIN, brand: " ", ingredientsText: "" });
    expect([plain.inserts.length, p1.items[0].food_ref_id === p2.items[0].food_ref_id]).toEqual([2, false]);
    for (const e of [E1, E2]) {
      await commitLabelFood(listed.client, "u1", scanReq(e), { ...PLAIN, ingredientsText: "oats, honey" });
      await commitLabelFood(branded.client, "u1", scanReq(e), { ...PLAIN, brand: "Trail Co" });
    }
    expect([listed.inserts.length, branded.inserts.length]).toEqual([1, 2]);
    const [stated, s5, s6] = [labelDb(), scanReq(E1), scanReq(E2)];
    for (const req of [s5, s6]) await commitLabelFood(stated.client, "u1", req, { ...PLAIN, ingredientsText: "Contains: milk" });
    expect([stated.inserts.length, s5.items[0].food_ref_id === s6.items[0].food_ref_id]).toEqual([2, false]);
    const row = { id: "f1", name: BAR.name, brand: BAR.brand ?? null, allergen_tags: ["peanut"],
      ingredients_text: BAR.ingredientsText, per_100g: { ...BAR.per100g, protein: null } as Record<string, number | null> };
    expect([sameLabelFood(BAR, ["peanut"], row),
      sameLabelFood(BAR, ["peanut"], { ...row, per_100g: BAR.per100g as never }), labelKey("  Ｔrail\tCo ")])
      .toEqual([false, true, "trail co"]);
  });
});
