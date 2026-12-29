/** Route tests for GET/PUT/DELETE /api/profile/instances (RLS-scoped, confirmation merge, pace holds). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectErr, jsonReq } from "./_helpers";

const requireUser = vi.fn();
const enforceRateLimit = vi.fn();
const readAccountProfileInstances = vi.fn();
const mergeAccountProfileInstance = vi.fn();
const deleteAccountProfileInstance = vi.fn();
const legacyBackedProfileIds = vi.fn();
const recomputeAfterHoldChange = vi.fn();
const stored = { value: null as unknown };
const built: { input: Record<string, unknown> & { rules: Record<string, unknown>[] } }[] = [];
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: (req: Request) => requireUser(req),
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...a: unknown[]) => enforceRateLimit(...a) }));
vi.mock("@/lib/server/dietary-profiles", () => ({
  readAccountProfileInstances: (...a: unknown[]) => readAccountProfileInstances(...a),
  mergeAccountProfileInstance: (...a: unknown[]) => mergeAccountProfileInstance(...a),
  deleteAccountProfileInstance: (...a: unknown[]) => deleteAccountProfileInstance(...a),
  legacyBackedProfileIds: (...a: unknown[]) => legacyBackedProfileIds(...a),
}));
vi.mock("@/lib/server/target-recompute", () => ({
  recomputeAfterHoldChange: (...a: unknown[]) => recomputeAfterHoldChange(...a),
}));
const { GET, PUT, DELETE } = await import("@/app/api/profile/instances/route");
const { HttpError } = await import("@/lib/server/auth");

const NOW = "2026-09-24T00:00:00.000Z";
const getReq = () => GET(new Request("https://app.test/api/profile/instances"));
const putReq = (body: unknown) => PUT(jsonReq("/api/profile/instances", body, "PUT"));
const delReq = (id?: string) => DELETE(new Request(
  `https://app.test/api/profile/instances${id ? `?profileId=${id}` : ""}`, { method: "DELETE" },
));
const putFood = (foodName: string, strength: string, confirmed = true) =>
  putReq({ foodPreference: { foodName, strength, confirmed } });

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.useFakeTimers().setSystemTime(new Date(NOW));
  enforceRateLimit.mockReset().mockResolvedValue(undefined);
  requireUser.mockReset().mockResolvedValue({ userId: "u1", client: {} });
  readAccountProfileInstances.mockReset().mockResolvedValue([]);
  stored.value = null;
  built.length = 0;
  mergeAccountProfileInstance.mockReset().mockImplementation(
    async (_c, _u, _p, build: (s: unknown) => typeof built[0]["input"]) => {
      const input = build(stored.value);
      built.push({ input });
      return input;
    });
  deleteAccountProfileInstance.mockReset().mockResolvedValue(undefined);
  legacyBackedProfileIds.mockReset().mockResolvedValue(new Set());
  recomputeAfterHoldChange.mockReset().mockResolvedValue(undefined);
});

describe("/api/profile/instances", () => {
  it("keeps the end date of a dated rule, also when the next rule is confirmed, and never brings it earlier", async () => {
    vi.stubEnv("CONDITION_PACKS_ENABLED", "1");
    const until = "2026-10-01T23:59:59.999Z", put = (facet: string, expiresAt?: string) => putReq({
      profileId: "disulfiram", confirmations: [{ facet, confirmed: true, ...(expiresAt ? { expiresAt } : {}) }] });
    const alcohol = () => built.at(-1)!.input.rules.find((r) => r.facet === "alcohol");
    await put("alcohol", until);
    expect(alcohol()).toMatchObject({ confirmation: "confirmed", expiresAt: until });
    stored.value = built[0].input;
    await put("contains_ingredient:vinegar", "2026-09-30T23:59:59.999Z");
    expect(alcohol()).toMatchObject({ confirmation: "confirmed", expiresAt: until });
    await put("alcohol", "2026-09-25T23:59:59.999Z");
    expect(alcohol()).toMatchObject({ expiresAt: until });
    await put("alcohol");
    expect(alcohol()).toMatchObject({ confirmation: "confirmed", expiresAt: until });
    await put("alcohol", "2026-10-09T23:59:59.999Z");
    expect(alcohol()).toMatchObject({ expiresAt: "2026-10-09T23:59:59.999Z" });
  });

  it("stores no end date for a permanent rule, and refuses a past end date for a dated one", async () => {
    vi.stubEnv("CONDITION_PACKS_ENABLED", "1");
    const put = async (profileId: string, facet: string, expiresAt: string) =>
      (await putReq({ profileId, confirmations: [{ facet, confirmed: true, expiresAt }] })).status;
    for (const expiresAt of ["2000-01-01T00:00:00.000Z", "2026-10-01T23:59:59.999Z"]) {
      expect(await put("allergy_peanut", "contains_peanut", expiresAt)).toBe(200);
      expect(built.at(-1)!.input.rules.find((r) => r.facet === "contains_peanut"))
        .toMatchObject({ confirmation: "confirmed", expiresAt: null });
    }
    const writes = built.length;
    expect(await put("disulfiram", "alcohol", "2026-09-23T23:59:59.999Z")).toBe(400);
    expect(built.length).toBe(writes);
  });

  it("enforces auth, validates flags/body/options/facets, merges confirmations/variants, and handles food/delete/holds", async () => {
    const putSt = async (b: unknown) => (await putReq(b)).status;
    const delSt = async (id?: string) => (await delReq(id)).status;
    requireUser.mockRejectedValueOnce(new HttpError(401, "unauthorized"));
    expect((await getReq()).status).toBe(401);
    readAccountProfileInstances.mockResolvedValue([{ profileId: "vegan" }]);
    legacyBackedProfileIds.mockResolvedValue(new Set(["halal"]));
    vi.stubEnv("CONDITION_PACKS_ENABLED", "1");
    const on = await (await getReq()).json() as { catalog: { id: string; category: string }[] };
    expect([readAccountProfileInstances.mock.calls[0], on.catalog.length > 100, on.catalog.some((p) => p.id === "vegan"),
      on.catalog.some((p) => p.id === "g6pd_deficiency")]).toEqual([[[{}, "u1"][0], "u1"], true, true, true]);
    expect(on).toMatchObject({ instances: [{ profileId: "vegan" }], legacyProfileIds: ["halal"] });
    vi.stubEnv("CONDITION_PACKS_ENABLED", "");
    const off = await (await getReq()).json() as { catalog: { id: string; category: string }[] };
    expect([off.catalog.some((p) => p.id === "g6pd_deficiency"),
      off.catalog.some((p) => ["medical_condition", "clinician_directive"].includes(p.category))]).toEqual([false, false]);

    requireUser.mockRejectedValueOnce(new HttpError(401, "unauthorized"));
    expect([await putSt({ profileId: "vegan", confirmations: [] }),
      await putSt({ profileId: "not_a_real_profile", confirmations: [] }),
      await putSt({ profileId: "g6pd_deficiency", confirmations: [{ facet: "fava_bean", confirmed: true }] })])
      .toEqual([401, 404, 404]);
    for (const bad of [
      { profileId: "halal", confirmations: [], options: { not_an_option: true } },
      { profileId: "halal", confirmations: [], options: { gelatin_rule: true } },
      { profileId: "vegan", confirmations: [{ facet: "not_a_real_facet", confirmed: true }] },
    ]) expect(await putSt(bad)).toBe(400);
    expect(mergeAccountProfileInstance).not.toHaveBeenCalled();

    expect([await putSt({ profileId: "allergy_peanut", confirmations: [{ facet: "contains_peanut", confirmed: true }] }),
      mergeAccountProfileInstance.mock.calls[0].slice(1, 3), built[0].input]).toEqual([200, ["u1", "allergy_peanut"],
      expect.objectContaining({ profileId: "allergy_peanut", confirmedAt: NOW,
        rules: [expect.objectContaining({ facet: "contains_peanut", confirmation: "confirmed" })] })]);
    vi.stubEnv("CONDITION_PACKS_ENABLED", "1");
    await putReq({ profileId: "g6pd_deficiency", confirmations: [] });
    for (const r of built[1].input.rules) {
      if (r.strength === "never" && r.hardBasis === "user_confirmed_safety") expect(r.confirmation).not.toBe("confirmed");
    }
    stored.value = { profileId: "pregnancy", rules: [
      { facet: "alcohol", confirmation: "confirmed" }, { facet: "high_mercury_fish", confirmation: "declined" },
    ] };
    await putReq({ profileId: "pregnancy", confirmations: [{ facet: "unpasteurized", confirmed: true }] });
    const byFacet = new Map(built[2].input.rules.map((r) => [r.facet, r.confirmation]));
    expect(["alcohol", "unpasteurized", "high_mercury_fish", "high_listeria_risk"].map((k) => byFacet.get(k)))
      .toEqual(["confirmed", "confirmed", "declined", "unconfirmed"]);
    stored.value = { profileId: "pregnancy", rules: [{ facet: "alcohol", confirmation: "confirmed" }] };
    await putReq({ profileId: "pregnancy", confirmations: [{ facet: "alcohol", confirmed: false }] });
    expect(built[3].input.rules.find((r) => r.facet === "alcohol")?.confirmation).toBe("declined");
    stored.value = { profileId: "halal", rules: [], options: { no_non_fish_seafood: true } };
    expect([await putSt({ profileId: "halal", confirmations: [], options: { no_carmine: true } }), built[4].input.options])
      .toEqual([200, { zabiha_meat_only: true, no_non_fish_seafood: true, no_carmine: true }]);

    mergeAccountProfileInstance.mockClear();
    built.length = 0;
    stored.value = null;
    expect((await putFood("Salmon", "prefer")).status).toBe(200);
    expect([mergeAccountProfileInstance.mock.calls[0].slice(1, 3), built[0].input.rules]).toEqual([["u1", "food_preferences"],
      [expect.objectContaining({ facet: "food_named:salmon", strength: "prefer", hardBasis: null, confirmation: "confirmed" })]]);
    await putFood("cilantro", "avoid");
    expect(built[1].input.rules[0]).toMatchObject({ facet: "food_named:cilantro", strength: "avoid", hardBasis: null });
    const rule = (food: string, strength: string) => ({
      id: `food_preferences::food_named:${food}`, profileId: "food_preferences", facet: `food_named:${food}`,
      strength, hardBasis: null, evidenceStrength: "user_rule", confirmation: "confirmed", expiresAt: null,
    });
    stored.value = { profileId: "food_preferences", source: "user_stated", confirmedAt: NOW, options: {},
      rules: [rule("cilantro", "avoid"), rule("olives", "avoid")] };
    await putFood("cilantro", "prefer");
    expect(built[2].input.rules).toEqual([expect.objectContaining({ facet: "food_named:olives", strength: "avoid" }),
      expect.objectContaining({ facet: "food_named:cilantro", strength: "prefer" })]);
    stored.value = null;
    await putFood("olives", "avoid", false);
    expect(built[3].input.rules[0]).toMatchObject({ confirmation: "declined" });

    recomputeAfterHoldChange.mockClear();
    requireUser.mockRejectedValueOnce(new HttpError(401, "unauthorized"));
    expect([await delSt("vegan"), await delSt()]).toEqual([401, 400]);
    legacyBackedProfileIds.mockResolvedValueOnce(new Set(["halal"]));
    await expectErr(await delReq("halal"), 409, "legacy_flag");
    expect([legacyBackedProfileIds.mock.calls[0], deleteAccountProfileInstance.mock.calls.length]).toEqual([[{}, "u1"], 0]);
    expect([await delSt("vegan"), deleteAccountProfileInstance.mock.calls[0], recomputeAfterHoldChange.mock.calls.length])
      .toEqual([200, [{}, "u1", "vegan"], 0]);
    expect([await delSt("pregnancy"), recomputeAfterHoldChange.mock.calls[0]]).toEqual([200, [{}, "u1", "instances"]]);
    recomputeAfterHoldChange.mockClear();
    legacyBackedProfileIds.mockResolvedValue(new Set());
    expect([await delSt("halal"), recomputeAfterHoldChange.mock.calls.length]).toEqual([200, 0]);
  });
});
