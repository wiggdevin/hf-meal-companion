import { describe, expect, it, vi } from "vitest";
import type { CustomRule } from "@/lib/policy/custom-rules";
import { HttpError } from "@/lib/server/auth";
import { refreshBarcode, resolveBarcode } from "@/lib/server/barcode";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { fakeClient } from "./fake-client";
import { emptyBarcodeTables, FDC_POUCH, GTIN, NOW, NOW_ISO, REF_ID, RULES } from "./_helpers";

const profileWith = (avoid_allergens: string[]) => [{ user_id: "user-a", ...TEST_PROFILE, avoid_allergens }];
const ing = (seq: number, name: string, allergen_tags: string[] = [], raw_text: string | null = null) =>
  ({ seq, name, allergen_tags, raw_text });
const rev = (id: number, catalog_food_id: number, overrides: Record<string, unknown> = {}) => ({
  id, catalog_food_id, description: "Mixed berry pouch", brand: "Ella's Kitchen", quality_class: "crowd",
  quality_flags: [], is_active: true, catalog_versions: { version_label: "off-2026-09-01", imported_at: "2026-09-01T00:00:00Z" },
  catalog_food_nutrients: [{ nutrient_code: "energy_kcal", amount_per_100g: 60 }],
  catalog_portions: [{ id: 5, description: "1 pouch (90 g)", gram_weight: 90, is_default: true, seq: 1 }],
  catalog_ingredients: [ing(1, "Apple juice concentrate", ["apple"], "Apple juice concentrate, blueberry puree")],
  ...overrides,
});
const cached = (overrides = {}, prefs: Record<string, unknown>[] = [], constraints = RULES, extra = {}) => fakeClient({
  catalog_barcodes: [{ gtin14: GTIN, catalog_food_id: 12, source: "off", published_at: "2026-09-01T00:00:00Z" }],
  catalog_food_revisions: [rev(34, 12, overrides)], // name avoids apple/gluten/dairy so title escalation doesn't mask checks
  constraint_profiles: constraints, user_food_prefs: prefs, catalog_barcode_lookups: [], ...extra,
}, { get_or_create_food_ref: REF_ID });
const stub = (v: unknown) => vi.fn().mockResolvedValue(v);
const ok = async (client: never, opts: Parameters<typeof resolveBarcode>[4] = {}) => {
  const res = await resolveBarcode(client, client, "user-a", { gtin: GTIN }, { now: () => NOW, ...opts });
  expect(res.status).toBe("resolved");
  if (res.status !== "resolved") throw new Error(`expected resolved, got ${res.status}`);
  return res;
};

describe("resolveBarcode", () => {
  it("400s on bad check digit before I/O and serves cached hits with stale refresh hook", async () => {
    const fetchOff = vi.fn();
    await expect(resolveBarcode(cached().client, cached().client, "user-a", { gtin: "4006381333932" }, { fetchOff }))
      .rejects.toMatchObject({ status: 400, code: "invalid_gtin" });
    expect(fetchOff).not.toHaveBeenCalled();

    const hit = await ok(cached().client, { fetchOff });
    expect([hit.cached, hit.match]).toEqual([true, expect.objectContaining({
      revisionId: 34, attribution: "Data from Open Food Facts (ODbL)", allergenTags: ["apple"],
      ingredientsText: "Apple juice concentrate, blueberry puree",
      policy: expect.objectContaining({ verdict: "blocked", reason: "allergen:apple" }),
      portions: [{ id: 5, description: "1 pouch (90 g)", gramWeight: 90, isDefault: true }],
    })]);
    const scheduleRefresh = vi.fn();
    await ok(cached({ catalog_versions: { version_label: "off-2026-01-01", imported_at: "2026-01-01T00:00:00Z" } }).client,
      { fetchOff, scheduleRefresh });
    expect(scheduleRefresh).toHaveBeenCalledWith(GTIN);
    expect(fetchOff).not.toHaveBeenCalled();
  });

  it("keeps miss, unbranded, and nonverbatim rows unverified; blocks later parsed ingredient name", async () => {
    const text = "Farine de blé, lait, beurre, pomme";
    const miss = await ok(cached({ quality_flags: ["allergens_text_unconfirmed"], catalog_ingredients: [ing(1, text, [], text)] }).client);
    expect([miss.match.allergenTags, miss.match.policy]).toEqual([[], expect.objectContaining({ verdict: "unverified" })]);

    const unbranded = await ok(cached({ description: "Chicken breast", brand: null, catalog_ingredients: [] },
      [], profileWith(["dairy"])).client);
    expect(unbranded.match.policy.allergens).toContainEqual(
      expect.objectContaining({ allergen: "dairy", outcome: "unknown", text: "Check the label for dairy" }),
    );
    const nonVerb = await ok(cached({ catalog_ingredients: ["Water", "rice", "salt."].map((n, i) => ing(i + 1, n)) },
      [], profileWith(["peanut"])).client);
    expect(nonVerb.match.policy.verdict).toBe("unverified");
    expect(nonVerb.match.policy.allergens).toContainEqual(
      expect.objectContaining({ allergen: "peanut", outcome: "unknown", text: "Check the label for peanut" }),
    );
    const later = await ok(cached({ catalog_ingredients: [ing(1, "Water, rice, salt", [], "Water, rice, salt."), ing(2, "peanut")] },
      [], profileWith(["peanut"])).client);
    expect(later.match.policy).toMatchObject({ verdict: "blocked", reason: "allergen:peanut" });
  });

  it("handles recent miss cache, OFF/FDC fallthrough, error non-caching, and dual outage 503", async () => {
    const fetchOff = vi.fn();
    const recent = fakeClient({
      ...emptyBarcodeTables(),
      catalog_barcode_lookups: [{ gtin14: GTIN, status: "miss", attempts: 1, last_fetched_at: "2026-09-15T00:00:00Z" }],
    }).client;
    expect(await resolveBarcode(recent, recent, "user-a", { gtin: GTIN, hint: { brand: "Ella's" } }, { fetchOff, now: () => NOW }))
      .toEqual({ status: "not_found", gtin14: GTIN, searchHint: { brand: "Ella's" } });
    expect(fetchOff).not.toHaveBeenCalled();

    for (const [off, fdc, rows] of [
      [{ status: 404 }, { status: 404 }, { status: "miss", source: null, http_status: 404, attempts: 1, last_fetched_at: NOW_ISO }],
      [{ status: "timeout" }, { status: 404 }, { status: "error" }],
    ] as const) {
      const { client, upserts } = fakeClient(emptyBarcodeTables());
      const onOutbound = stub(undefined);
      const res = await resolveBarcode(client, client, "user-a", { gtin: GTIN },
        { fetchOff: stub(off), fetchFdc: stub(fdc), onOutbound, now: () => NOW });
      expect([res.status, onOutbound.mock.calls.length]).toEqual(["not_found", 1]);
      expect(upserts[0]).toMatchObject({ table: "catalog_barcode_lookups", rows: { gtin14: GTIN, ...rows } });
    }

    const tables = emptyBarcodeTables();
    const wrote = fakeClient(tables, {
      catalog_write_provider_revision: () => {
        tables.catalog_barcodes.push({ gtin14: GTIN, catalog_food_id: 12, source: "fdc_branded", published_at: NOW_ISO });
        tables.catalog_food_revisions.push(rev(34, 12, {
          description: "POUCH", brand: null, quality_class: "label", catalog_portions: [], catalog_ingredients: [],
          catalog_versions: { version_label: "fdc_branded-2026-09-19", imported_at: NOW_ISO },
        }));
        return { catalog_food_id: 12, revision_id: 34, version_label: "fdc_branded-2026-09-19" };
      },
      get_or_create_food_ref: REF_ID,
    });
    const fallback = await ok(wrote.client, { fetchOff: stub({ status: "timeout" }), fetchFdc: stub(FDC_POUCH) });
    expect([fallback.cached, fallback.match.source]).toEqual([false, "fdc_branded"]);
    expect(wrote.rpc).toHaveBeenCalledWith("catalog_write_provider_revision",
      expect.objectContaining({ p_source: "fdc_branded", p_gtin14: GTIN }));

    const down = fakeClient(emptyBarcodeTables()).client;
    await expect(resolveBarcode(down, down, "user-a", { gtin: GTIN },
      { fetchOff: stub({ status: "timeout" }), fetchFdc: stub({ status: 503 }), now: () => NOW }))
      .rejects.toMatchObject({ status: 503, code: "upstream_unavailable" });
  });

  it("enforces category, avoid list, derived/clean policy_categories, no-profile, quality_flags, and evidence", async () => {
    for (const [overrides, prefs, policy] of [
      [{ category: "Sweets", policy_categories: ["simple_sugars"], catalog_ingredients: [] }, [],
        { verdict: "blocked", reason: "category:simple_sugars" }],
      [{ catalog_ingredients: [ing(1, "Water", [], "Water")] },
        [{ user_id: "user-a", food_ref_id: REF_ID, status: "avoid" }], { verdict: "blocked", reason: "avoid_list" }],
      [{ description: "Onions, raw", category: "Vegetables and Vegetable Products", policy_categories: null,
        catalog_ingredients: [ing(1, "Onion", [], "Onion")] }, [], { verdict: "blocked", reason: "category:onion_garlic" }],
    ] as const) expect((await ok(cached(overrides, [...prefs]).client)).match.policy).toMatchObject(policy);

    const clean = await ok(cached({
      description: "Onions, raw", category: "Vegetables and Vegetable Products", policy_categories: [],
      catalog_ingredients: [ing(1, "Vegetable", [], "Vegetable, water, salt.")],
    }).client);
    expect(clean.match.policy.verdict).toBe("unverified");
    // The stored categories clear the name. They do not clear an ingredient list that names a banned food.
    const listed = await ok(cached({ description: "Onions, raw", policy_categories: [],
      catalog_ingredients: [ing(1, "Onion", [], "Onion, water, salt.")] }).client);
    expect(listed.match.policy).toMatchObject({ verdict: "blocked", reason: "category:onion_garlic" });
    expect(clean.match.policy.allergens?.map((f) => f.outcome)).toEqual(["unknown", "absent", "unknown"]);
    expect(clean.match.policy.allergens?.[1].text).toBe("No dairy listed on the label");
    expect(clean.match.policy.allergens?.[0].text).toMatch(/^No gluten listed, but labels need not/);

    const none = await ok(cached({}, [], []).client);
    expect([none.match.allergenTags, none.match.policy]).toEqual([["apple"], { verdict: "allowed" }]);
    expect((await ok(cached({ quality_flags: ["energy_mismatch"] }).client)).match.qualityFlags).toEqual(["energy_mismatch"]);

    const ev = await ok(cached({
      description: "Snack bar", brand: "Acme", catalog_food_nutrients: [], catalog_portions: [],
      catalog_ingredients: [ing(1, "Rice, mixed seasoning", [], "Rice, mixed seasoning, oil, salt.")],
    }, [], [{ user_id: "user-a", avoid_allergens: ["sesame"], avoid_food_ref_ids: [], banned_categories: [] }], {
      food_allergen_evidence: [{ food_key: "catalog_revision:34", allergen: "sesame", level: "listed", label_complete: true }],
    }).client);
    expect(ev.match.policy).toMatchObject({
      verdict: "blocked", reason: "allergen:sesame", allergens: [{ allergen: "sesame", outcome: "present" }],
    });
  });

  it("ranks ambiguous candidates, reads allergen evidence concurrently, and fails closed on profile error", async () => {
    const amb = fakeClient({
      catalog_barcodes: [
        { gtin14: GTIN, catalog_food_id: 1, source: "off", published_at: "2026-09-10T00:00:00Z" },
        { gtin14: GTIN, catalog_food_id: 2, source: "fdc_branded", published_at: "2026-01-01T00:00:00Z" },
      ],
      catalog_food_revisions: [
        rev(10, 1, { quality_class: "crowd", catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: [] }),
        rev(20, 2, { quality_class: "label", catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: [] }),
      ],
      constraint_profiles: [], catalog_barcode_lookups: [],
    }, { get_or_create_food_ref: REF_ID }).client;
    const ambRes = await resolveBarcode(amb, amb, "user-a", { gtin: GTIN }, { now: () => NOW });
    expect(ambRes.status).toBe("ambiguous");
    if (ambRes.status === "ambiguous") expect(ambRes.matches.map((m) => m.revisionId)).toEqual([20, 10]);

    const { client, from, rpc } = cached();
    await resolveBarcode(client, client, "user-a", { gtin: GTIN }, { now: () => NOW });
    const [refIdx, prefIdx, evIdx] = [
      rpc.mock.calls.findIndex(([n]) => n === "get_or_create_food_ref"),
      from.mock.calls.findIndex(([t]) => t === "user_food_prefs"),
      from.mock.calls.findIndex(([t]) => t === "user_allergen_checks"),
    ];
    expect([refIdx, prefIdx, evIdx].every((i) => i >= 0)).toBe(true);
    expect(rpc.mock.invocationCallOrder[refIdx]).toBeLessThan(from.mock.invocationCallOrder[prefIdx]);
    expect(from.mock.invocationCallOrder[evIdx]).toBeLessThan(from.mock.invocationCallOrder[prefIdx]);

    const broken = { from: (t: string) => {
      const c: Record<string, unknown> = {};
      return Object.assign(c, {
        select: () => c, eq: () => c, in: () => c,
        maybeSingle: async () => ({ data: null, error: t === "constraint_profiles" ? { message: "read timed out" } : null }),
        then: (r: (v: { data: unknown[]; error: null }) => unknown) => Promise.resolve({ data: [], error: null }).then(r),
      });
    } } as never;
    await expect(resolveBarcode(broken, broken, "user-a", { gtin: GTIN })).rejects.toBeInstanceOf(HttpError);
    await expect(resolveBarcode(broken, broken, "user-a", { gtin: GTIN })).rejects.toMatchObject({ status: 500, code: "policy_failed" });
  });
});

describe("refreshBarcode", () => {
  it("writes stale hit, records dual-404 miss, and never rejects on transport errors", async () => {
    const hit = fakeClient(emptyBarcodeTables(), {
      catalog_write_provider_revision: { catalog_food_id: 12, revision_id: 34, version_label: "fdc_branded-2026-09-19" },
    });
    const onOutbound = stub(undefined);
    await refreshBarcode(hit.client, "user-a", GTIN,
      { onOutbound, now: () => NOW, fetchOff: stub({ status: "timeout" }), fetchFdc: stub(FDC_POUCH) });
    expect(onOutbound).toHaveBeenCalledTimes(1);
    expect(hit.rpc).toHaveBeenCalledWith("catalog_write_provider_revision", expect.objectContaining({ p_gtin14: GTIN }));
    expect(hit.upserts.at(-1)).toMatchObject({
      table: "catalog_barcode_lookups", rows: { gtin14: GTIN, status: "hit", source: "fdc_branded" },
    });
    const miss = fakeClient(emptyBarcodeTables());
    await refreshBarcode(miss.client, "user-a", GTIN,
      { now: () => NOW, fetchOff: stub({ status: 404 }), fetchFdc: stub({ status: 404 }) });
    expect(miss.rpc).not.toHaveBeenCalled();
    expect(miss.upserts[0]).toMatchObject({ table: "catalog_barcode_lookups", rows: { status: "miss" } });
    const fail = fakeClient({ catalog_barcode_lookups: [] }).client;
    await expect(refreshBarcode(fail, "user-a", GTIN, {
      now: () => NOW, fetchOff: vi.fn().mockRejectedValue(new Error("hang")), fetchFdc: vi.fn().mockRejectedValue(new Error("hang")),
    })).resolves.toBeUndefined();
  });
});

describe("resolveBarcode under a rule change", () => {
  it("judges a scanned product by the rules in force after the lookup, not by those read before it", async () => {
    const tables = { ...emptyBarcodeTables(), constraint_profiles: profileWith(["sesame"]) };
    const { client } = fakeClient(tables, {
      catalog_write_provider_revision: () => {
        tables.catalog_food_revisions.push(rev(34, 12, {
          description: "Pouch", catalog_versions: { version_label: "fdc_branded-2026-09-19", imported_at: NOW_ISO },
        }));
        return { catalog_food_id: 12, revision_id: 34, version_label: "fdc_branded-2026-09-19" };
      },
      get_or_create_food_ref: REF_ID,
    });
    // The rule is saved on another screen while the providers are still answering.
    const fetchOff = vi.fn(async () => { tables.constraint_profiles = profileWith(["apple"]); return { status: 404 } as const; });
    const res = await ok(client, { fetchOff, fetchFdc: stub(FDC_POUCH) });
    expect(res.match.policy).toMatchObject({ verdict: "blocked", reason: "allergen:apple" });
  });
});

describe("resolveBarcode with only a custom ingredient rule", () => {
  const list = "Rice flour, sunflower oil, sugar, salt.";
  const judged = async (extra: Record<string, unknown[]> = {}) => (await ok(cached({
    description: "Snack bar", brand: "Acme", catalog_ingredients: [ing(1, "Rice flour", [], list)],
  }, [], [{ user_id: "user-a", avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [],
    custom_rules: [{ id: "11111111-1111-4111-8111-111111111111", kind: "ingredient", text: "sesame" }] }], extra).client)).match.policy.verdict;

  it("holds a product whose stored evidence lists the ingredient that its label does not", async () => {
    expect(await judged()).toBe("allowed");
    expect(await judged({
      food_allergen_evidence: [{ food_key: "catalog_revision:34", allergen: "sesame", level: "listed", label_complete: true }],
    })).toBe("unverified");
  });
  it("does not let an unrelated custom rule clear a diet choice from stored evidence when the revision has no list", async () => {
    const held = async (custom_rules: CustomRule[]) => (await ok(cached({ description: "Snack bar", brand: "Acme", catalog_ingredients: [] },
      [], [{ user_id: "user-a", avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], custom_rules }], {
        user_settings: [{ user_id: "user-a", diet_prefs: { flags: ["no_peanuts"] } }],
        food_allergen_evidence: [{ food_key: "catalog_revision:34", allergen: "peanut", level: "not_listed", label_complete: true }],
      }).client)).match.policy.verdict;
    expect(await held([])).toBe("unverified");
    expect(await held([{ id: "11111111-1111-4111-8111-111111111111", kind: "guidance", text: "light meals" }])).toBe("unverified");
  });
});
