import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { searchCatalog } from "@/lib/recipe-catalog/repository";
import type { RecipeSearch } from "@/lib/recipe-catalog/types";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import { seedPilotCatalog } from "@/lib/server/recipe-catalog-seed";
import { aggregateShopping } from "@/lib/shopping/aggregate";
import {
  createLine, createPeriod, getPeriod, listPantry, patchLine, patchPeriod, patchPurchaseWindow, putPantry,
} from "@/lib/shopping/repository";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, runSql, userClient, type TestUser } from "../helpers/supabase";

const manual = (note: string | null, checked = false) => ({
  origin: "manual" as const, name: "Soap", identity: null, category: "manual" as const, needGrams: null,
  confirmedStockGrams: null, buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown" as const,
  sources: [], pinned: false, checked, note,
});
const breadId = (tag: string) => ({ foodRefId: null, foodDbId: "whole-wheat-bread", catalogFoodRevisionId: null,
  purchaseState: "as_purchased" as const, variantKey: `${tag}-${crypto.randomUUID()}` });
const rej = (p: Promise<unknown>, status: number, code?: string) =>
  expect(p).rejects.toMatchObject(code ? { status, code } : { status });

describe.skipIf(!HAS_BRANCH || !HAS_DB)("recipe catalog and shopping local DB", () => {
  let a: TestUser; let b: TestUser;
  let aClient: SupabaseClient; let bClient: SupabaseClient;
  let periodId: string; let lineId: string;
  const pantryIds: string[] = [];
  const adminPatch = async (tbl: string, id: string, patch: Record<string, unknown>) =>
    expect((await adminClient().from(tbl).update(patch).eq("id", id)).error).toBeNull();
  const hiddenWin = async (c: SupabaseClient, id: string) =>
    expect((await c.from("shopping_purchase_windows").select("id").eq("id", id)).data).toEqual([]);

  beforeAll(async () => {
    [a, b] = [await ensureUser("a"), await ensureUser("b")];
    [aClient, bClient] = [await userClient(a), await userClient(b)];
  });
  afterAll(async () => {
    if (!periodId) return;
    const admin = adminClient();
    if (pantryIds.length) await admin.from("shopping_pantry").delete().in("id", pantryIds);
    await admin.from("shopping_lines").delete().eq("period_id", periodId);
    await admin.from("shopping_periods").delete().eq("id", periodId);
  });

  it("seeds once; published content is readable and immutable to authenticated users", async () => {
    const size = pilotRecipes().length;
    const first = await seedPilotCatalog(adminClient());
    expect([first.created + first.skipped, await seedPilotCatalog(adminClient())]).toEqual([size, { created: 0, skipped: size }]);
    const read = await aClient.from("recipe_catalog").select("id,slug").eq("slug", "lentil-carrot-tomato-stew").single();
    expect(read.error).toBeNull();
    const blocked = await aClient.from("recipe_catalog").update({ author: "tampered" }).eq("id", read.data!.id).select("id");
    expect([blocked.error, blocked.data]).toEqual([null, []]);
    expect((await aClient.from("recipe_catalog").select("author").eq("id", read.data!.id).single()).data?.author).toBe("Meal Companion");
    const revs = await aClient.from("recipe_catalog_revisions").select("id,nutrition_per_serving").eq("recipe_id", read.data!.id);
    expect([revs.data?.length, revs.data![0].nutrition_per_serving.kcal.status]).toEqual([1, "estimated"]);
  });

  it("seals a published revision and permanently withdraws it", () => {
    const s = `test-seal-${crypto.randomUUID().slice(0, 12)}`;
    const g = (q: string, msg: string) => `begin ${q}; raise exception '${msg}'; exception when check_violation then null; end;`;
    const rec = "'Meal Companion','original','Original test content; app use permitted; not kitchen-tested','test-v1'";
    const sql = [
      "begin;",
      `do $do$ begin ${g(`insert into recipe_catalog ` +
        `(slug,author,rights_kind,rights_record,source_revision,publication_state) ` +
        `values ('${s}-direct',${rec},'published')`, "direct published insert was accepted")} end $do$;`,
      `insert into recipe_catalog (slug,author,rights_kind,rights_record,source_revision) values ('${s}',${rec});`,
      `insert into recipe_catalog_revisions (recipe_id,rev,name,effort,servings,yield_status)` +
        ` select id,1,'Test sealed stew','minimal',2,'unknown' from recipe_catalog where slug='${s}';`,
      `insert into recipe_catalog_items (recipe_revision_id,seq,name,food_db_id,quantity,unit,` +
        `grams,state,purchase_grams,purchase_conversion_status) select r.id,1,'water','water',` +
        `100,'g',100,'as_purchased',100,'known' from recipe_catalog_revisions r` +
        ` join recipe_catalog c on c.id=r.recipe_id where c.slug='${s}';`,
      `insert into recipe_catalog_steps (recipe_revision_id,seq,instruction) select r.id,1,` +
        `'Measure the water and serve it.' from recipe_catalog_revisions r` +
        ` join recipe_catalog c on c.id=r.recipe_id where c.slug='${s}';`,
      `update recipe_catalog c set current_revision_id=r.id,publication_state='published'` +
        ` from recipe_catalog_revisions r where r.recipe_id=c.id and c.slug='${s}';`,
      `do $do$ begin`,
      `  ${g(`insert into recipe_catalog_steps (recipe_revision_id,seq,instruction) select current_revision_id,2,` +
        `'Late alteration is forbidden.' from recipe_catalog where slug='${s}'`, "late append was accepted")}`,
      `  ${g(`update recipe_catalog set author='tampered' where slug='${s}'`, "provenance rewrite was accepted")}`,
      `  ${g(`update recipe_catalog set publication_state='draft' where slug='${s}'`, "return to draft was accepted")}`,
      `end $do$;`,
      `update recipe_catalog set publication_state='withdrawn', withdrawal_reason='rights correction' where slug='${s}';`,
      `do $do$ begin ${g(`update recipe_catalog set publication_state='published' where slug='${s}'`,
        "withdrawn content republished")} end $do$;`,
      "rollback;",
    ].join("\n");
    expect(() => runSql(sql)).not.toThrow();
  });

  it("enforces owner RLS, CAS, idempotency, catalog ranking, pantry uniqueness, and purchase windows", async () => {
    const pDraft = { startDate: "2026-10-01", endDate: "2026-10-07", timezone: "America/Denver",
      people: 1, mealCoverage: ["dinner"], mode: "simple" as const, effort: "minimal" as const,
      maxActiveMinutes: 25, variety: "repeat_friendly" as const, budgetAmount: null, currency: null,
      locale: null, lockMode: "none" as const };
    const pReq = crypto.randomUUID();
    const created = await createPeriod(aClient, a.id, pDraft, pReq);
    periodId = created.id;
    expect((await createPeriod(aClient, a.id, pDraft, pReq)).id).toBe(periodId);
    expect((await bClient.from("shopping_periods").select("id").eq("id", periodId)).data).toEqual([]);
    const entry = await createLine(aClient, a.id, periodId, manual("Keep checked", true), crypto.randomUUID());
    lineId = entry.id;
    expect((await patchPeriod(aClient, a.id, periodId, created.revision, crypto.randomUUID(), { mode: "balanced" })).revision)
      .toBe(created.revision + 1);
    await rej(patchPeriod(aClient, a.id, periodId, created.revision, crypto.randomUUID(), { mode: "simple" }), 409);
    const eReq = crypto.randomUUID();
    const line2 = await patchLine(aClient, a.id, periodId, lineId, entry.revision, eReq, { note: "Still checked" });
    expect((await patchLine(aClient, a.id, periodId, lineId, entry.revision, eReq, { note: "Still checked" })).revision)
      .toBe(line2.revision);
    expect((await getPeriod(aClient, a.id, periodId)).lines.find((r) => r.id === lineId))
      .toMatchObject({ checked: true, origin: "manual", note: "Still checked" });
    expect((await bClient.from("shopping_lines").update({ checked: false }).eq("id", lineId).select("id")).data).toEqual([]);

    const match = (rows: Awaited<ReturnType<typeof searchCatalog>>, s: RecipeSearch) =>
      findRecipeCandidates(rows, { ...s, limit: 64 }, { profile: EMPTY_PROFILE }).candidates.map((r) => r.name);
    const natural = await searchCatalog(aClient, { query: "find me a stew recipe", limit: 25 });
    expect([natural.length, match(natural, { query: "find me a stew recipe" }).slice(0, 3).every((n) => /stew/i.test(n))])
      .toEqual([pilotRecipes().length, true]);
    const filtered = await searchCatalog(aClient, { query: "show me a stew recipe", cuisine: "Mediterranean", maxMinutes: 30, limit: 25 });
    expect(match(filtered, { query: "show me a stew recipe", cuisine: "Mediterranean", maxMinutes: 30 })[0])
      .toBe("Chickpea and spinach stew");
    expect(match(natural, { query: "zxqnotfood recipe" })).toEqual(match(natural, { query: "" }));

    const lDraft = manual(null);
    const lKey = crypto.randomUUID();
    const lAdd = () => createLine(aClient, a.id, periodId, lDraft, lKey);
    const [l1, l2] = await Promise.all([lAdd(), lAdd()]);
    expect(l1.id).toBe(l2.id);
    await rej(createLine(aClient, a.id, periodId, { ...lDraft, name: "Different" }, lKey), 409, "idempotency_conflict");
    const lEd = await patchLine(aClient, a.id, periodId, l1.id, l1.revision, crypto.randomUUID(), { note: "Edited after create" });
    expect(await lAdd()).toMatchObject({ id: l1.id, revision: lEd.revision, note: "Edited after create" });
    expect((await aClient.from("shopping_lines").update({ create_fingerprint: "0".repeat(64) }).eq("id", l1.id)).error?.code).toBe("23514");
    await rej(createLine(aClient, a.id, periodId, { ...lDraft, name: "Different" }, lKey), 409, "idempotency_conflict");

    const id1 = breadId("audit");
    const d1 = { name: "Whole wheat bread", identity: id1, confirmedGrams: 500 };
    const k1 = crypto.randomUUID();
    const [p1, p1r] = await Promise.all([putPantry(aClient, a.id, d1, null, k1), putPantry(aClient, a.id, d1, null, k1)]);
    expect(p1.id).toBe(p1r.id); pantryIds.push(p1.id);
    await rej(putPantry(aClient, a.id, { ...d1, confirmedGrams: 400 }, null, k1), 409, "idempotency_conflict");
    const id2 = breadId("audit");
    const race = await Promise.allSettled([
      putPantry(aClient, a.id, { ...d1, identity: id2 }, null, crypto.randomUUID()),
      putPantry(aClient, a.id, { ...d1, identity: id2 }, null, crypto.randomUUID()),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    for (const o of race) {
      if (o.status === "fulfilled") pantryIds.push(o.value.id);
      else expect(o.reason).toMatchObject({ status: 409, code: "pantry_identity_exists" });
    }
    const allStock = await listPantry(aClient, a.id);
    const stock = allStock.filter((r) => r.identity.variantKey === id1.variantKey);
    expect([stock.length, allStock.filter((r) => r.identity.variantKey === id2.variantKey).length]).toEqual([1, 1]);
    const rec = pilotRecipes().find((r) => r.ingredients.some((i) => i.foodDbId === "whole-wheat-bread"))!;
    const itm = rec.ingredients.find((i) => i.foodDbId === "whole-wheat-bread")!;
    const period = (await getPeriod(aClient, a.id, periodId)).period;
    const basket = aggregateShopping(period, [{ recipe: { ...rec, ingredients: [{ ...itm, purchaseGrams: 900 }] },
      localDate: period.startDate, slotId: "dinner", servingsConsumed: rec.servings, batchId: null }],
      { pantry: stock, packages: [{ identity: id1, grams: 100 }], identityFor: () => id1 });
    expect([basket.lines[0].confirmedStockGrams, basket.lines[0].buyGrams]).toEqual([500, 400]);
    const pEd = await putPantry(aClient, a.id, { ...d1, id: p1.id, confirmedGrams: 300 }, p1.revision, crypto.randomUUID());
    expect(await putPantry(aClient, a.id, d1, null, k1)).toMatchObject({ id: p1.id, revision: pEd.revision, confirmedGrams: 300 });
    const badFp = await aClient.from("shopping_pantry").update({ create_fingerprint: "0".repeat(64) }).eq("id", p1.id);
    expect(badFp.error?.code).toBe("23514");
    await rej(putPantry(aClient, a.id, { ...d1, confirmedGrams: 400 }, null, k1), 409, "idempotency_conflict");

    const wId = breadId("window");
    const planLine = await createLine(aClient, a.id, periodId, {
      ...manual(null), origin: "plan", name: "Whole wheat bread", identity: wId, category: "core",
      needGrams: 900, confirmedStockGrams: 500, buyGrams: 400, packageGrams: 100, purchaseConversionStatus: "known",
    }, crypto.randomUUID());
    const ins = await adminClient().from("shopping_purchase_windows").insert({
      user_id: a.id, period_id: periodId, line_id: planLine.id, window_start_date: "2026-10-01",
      window_end_date: "2026-10-07", need_grams: 900, confirmed_stock_grams: 500, buy_grams: 400,
    }).select("id").single();
    expect(ins.error).toBeNull();
    const wid = ins.data!.id;
    expect((await getPeriod(aClient, a.id, periodId)).purchaseWindows).toContainEqual(
      expect.objectContaining({ id: wid, lineId: planLine.id, needGrams: 900, buyGrams: 400, checked: false }));
    await hiddenWin(bClient, wid);
    await rej(patchPurchaseWindow(bClient, b.id, periodId, wid, 1, crypto.randomUUID(), { checked: true }), 404);
    const wReq = crypto.randomUUID();
    expect(await patchPurchaseWindow(aClient, a.id, periodId, wid, 1, wReq, { checked: true }))
      .toMatchObject({ checked: true, revision: 2, buyGrams: 400 });
    await rej(patchPurchaseWindow(aClient, a.id, periodId, wid, 1, crypto.randomUUID(), { note: "late" }), 409);
    const noted = await patchPurchaseWindow(aClient, a.id, periodId, wid, 2, crypto.randomUUID(), { note: "Bought on Monday" });
    expect(await patchPurchaseWindow(aClient, a.id, periodId, wid, 1, wReq, { checked: true }))
      .toMatchObject({ revision: noted.revision, checked: true, note: "Bought on Monday" });
    await rej(patchPurchaseWindow(aClient, a.id, periodId, wid, 1, wReq, { checked: false }), 409, "idempotency_conflict");
    expect((await aClient.from("shopping_purchase_windows").update({ buy_grams: 0 }).eq("id", wid)).error).not.toBeNull();
    expect((await getPeriod(aClient, a.id, periodId)).purchaseWindows.find((r) => r.id === wid)?.buyGrams).toBe(400);

    const expectGone = async () => {
      await hiddenWin(aClient, wid);
      await rej(patchPurchaseWindow(aClient, a.id, periodId, wid, 1, wReq, { checked: true }), 404);
      await rej(patchPurchaseWindow(aClient, a.id, periodId, wid, noted.revision, crypto.randomUUID(), { checked: false }), 404);
    };
    await adminPatch("shopping_lines", planLine.id, { origin: "manual", category: "manual" });
    expect((await getPeriod(aClient, a.id, periodId)).purchaseWindows).not.toContainEqual(expect.objectContaining({ id: wid }));
    await expectGone();
    await adminPatch("shopping_lines", planLine.id, { origin: "plan", category: "core" });
    await adminPatch("shopping_lines", planLine.id, { deleted_at: new Date().toISOString() });
    await hiddenWin(aClient, wid);
    await adminPatch("shopping_lines", planLine.id, { deleted_at: null });
    await adminPatch("shopping_periods", periodId, { deleted_at: new Date().toISOString() });
    await expectGone();
    await rej(getPeriod(aClient, a.id, periodId), 404);
  });
});
