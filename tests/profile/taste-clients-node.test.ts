/** Node client tests: taste/prefs local safety, local flag suggester, taste-enabled probe, and instances client. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCEPTANCE_LOCAL, HEALTH_CORPUS, REDTEAM_CORPUS } from "@/tests/fixtures/taste-safety-corpus";
import type { Profile } from "@/lib/constraints-client";
import { expectJson, jsonRes } from "./_helpers";

const mocked = vi.hoisted(() => ({ fetch: vi.fn(), requireUser: vi.fn() }));
vi.mock("@/lib/device/account", async (orig) => ({
  ...(await orig<typeof import("@/lib/device/account")>()),
  accountFetch: (...a: unknown[]) => mocked.fetch(...a),
}));
vi.mock("@/lib/server/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: mocked.requireUser,
}));
const { bindAccount } = await import("@/lib/device/account");
const { HttpError } = await import("@/lib/server/auth");
const { GET } = await import("@/app/api/profile/taste/enabled/route");
const { readTasteChipsEnabled, TASTE_ENABLED_PATH } = await import("@/lib/profile/taste-enabled-client");
const {
  classifyDietaryPreferences, createPreferenceClassifier, localDietSuggestion, requestTasteChips, suggestTasteChips,
} = await import("@/lib/profile/prefs-client");
const {
  confirmFoodPreference, confirmProfileInstance, fetchProfileInstances, removeProfileInstance,
} = await import("@/lib/profile/instances-client");
const { tasteTextRoute } = await import("@/lib/profile/taste-safety");
const { constraintPatchForFlags, createOnboardingState, onboardingReducer } = await import("@/lib/profile/onboarding-state");
const { defaultSettings } = await import("@/lib/store");

const USER = "11111111-1111-4111-8111-111111111111";
let handle: ReturnType<typeof bindAccount>;
const next = (r: Response) => mocked.fetch.mockResolvedValueOnce(r);
const nextFail = (e = "offline") => mocked.fetch.mockRejectedValueOnce(new Error(e));
beforeEach(() => {
  mocked.fetch.mockReset();
  mocked.requireUser.mockReset().mockResolvedValue({ client: {}, userId: USER });
  handle = bindAccount("u1");
});
afterEach(() => { vi.unstubAllEnvs(); });
const LOCAL_FLAGS: readonly [string, string[], (string | null)?][] = [
  ["Vegetarian", ["vegetarian"]], ["I'm vegetarian", ["vegetarian"]], ["vegan", ["vegan"]], ["I'm vegan", ["vegan"]],
  ["Plant-based", ["vegan"]], ["No meat", ["vegetarian"]], ["I don't eat meat", ["vegetarian"]],
  ["Pescatarian", ["pescatarian"]], ["I only eat fish, no other meat", ["pescatarian"]], ["No shellfish", ["no_shellfish"]],
  ["I'm allergic to shrimp", ["no_shellfish"]], ["No pork", ["no_pork"]], ["I don't eat pork or bacon", ["no_pork"]],
  ["No beef", ["no_beef"]], ["I avoid beef", ["no_beef"]], ["No eggs", ["no_eggs"]], ["Egg allergy", ["no_eggs"]],
  ["Soy-free", ["no_soy"]], ["No tofu or soy", ["no_soy"]], ["Peanut allergy", ["no_peanuts"]],
  ["I'm allergic to peanuts", ["no_peanuts"]], ["Low FODMAP", ["low_fodmap"]], ["Halal", ["halal"]],
  ["I eat halal only", ["halal"]], ["Kosher", ["kosher"]], ["I keep kosher", ["kosher"]],
  ["Vegetarian, no eggs", ["vegetarian", "no_eggs"]], ["Halal and no shellfish", ["halal", "no_shellfish"]],
  ["Vegan and soy-free", ["vegan", "no_soy"]], ["I only do quick cooking", [], "minimal"],
  ["Quick and easy meals only", [], "minimal"], ["I don't cook", [], "none"], ["No cooking please", [], "none"],
  ["Vegetarian, only quick cooking", ["vegetarian"], "minimal"], ["No shellfish; I eat eggs", ["no_shellfish"]],
  ["No shellfish; I love egg-free cake", ["no_shellfish"]], ["I buy egg-free pasta sometimes", []],
  ["Egg-free", ["no_eggs"]], ["I'm egg-free and soy-free", ["no_eggs", "no_soy"]],
  ["Peanut-free household", ["no_peanuts"]], ["No shellfish, but I eat eggs", ["no_shellfish"]],
  ["No pork. I love bacon though", ["no_pork"]], ["I eat eggs and tofu, no beef", ["no_beef"]],
  ["Halal, and I eat shrimp", ["halal"]], ["No eggs but soy is fine", ["no_eggs"]],
  ["Without pork, beef is fine", ["no_pork"]], ["I avoid pork; eggs are fine", ["no_pork"]],
  ["Peanut-free, I do eat eggs", ["no_peanuts"]], ["I can't have shellfish, I eat pork", ["no_shellfish"]],
  ["Skip the tofu, keep the eggs", ["no_soy"]], ["Kosher, no shellfish or pork", ["kosher", "no_shellfish", "no_pork"]],
  ["Vegan, but I only eat tofu sometimes", ["vegan"]], ["Allergic to peanuts and I eat soy", ["no_peanuts"]],
  ["I only eat beef and pork", []],
  ["I'm allergic to eggs and peanuts", ["no_eggs", "no_peanuts"]], ["No eggs, soy, peanuts", ["no_eggs", "no_soy", "no_peanuts"]],
  ["Avoid pork, shellfish, and eggs", ["no_pork", "no_shellfish", "no_eggs"]],
  ["I don't eat pork, beef or shellfish", ["no_pork", "no_beef", "no_shellfish"]],
  ["Allergic to milk, tree nuts & eggs", ["no_eggs"]], ["No eggs/soy\nNo beef", ["no_eggs", "no_soy", "no_beef"]],
  ["Peanut and egg allergy", ["no_peanuts", "no_eggs"]], ["I have soy, egg and peanut allergies", ["no_soy", "no_eggs", "no_peanuts"]],
  ["No beef, eggs and tofu are fine", ["no_beef"]], ["No eggs, soy, quick meals", ["no_eggs", "no_soy"], "minimal"],
  ["I eat eggs, tofu and pork, no beef", ["no_beef"]], ["No beef, eggs, tofu, beans are fine", ["no_beef"]],
  ["No pork, chicken, eggs, quinoa and rice are fine", ["no_pork"]], ["Allergic to eggs, peanuts or mango", ["no_eggs", "no_peanuts"]],
  ["Allergic to eggs and peanuts too", ["no_eggs", "no_peanuts"]], ["Egg, soy, peanut allergies", ["no_eggs", "no_soy", "no_peanuts"]],
  ["I love eggs and tofu\nNo meat", ["vegetarian"]], ["I love tofu and eggs because I'm vegetarian", ["vegetarian"]],
  ["Eggs, tofu, peanut allergy", ["no_peanuts"]], ["I eat eggs and tofu, peanut allergy", ["no_peanuts"]],
  ["No beef, just eggs and tofu", ["no_beef"]], ["No cooking, eggs and tofu", [], "none"], ["No pork; eggs and tofu", ["no_pork"]],
  // A denied list is not joined, and a food the text calls fine is never added by a list.
  ["I'm not allergic to milk and eggs, only peanuts", []], ["Not allergic to milk, eggs, or peanuts", []],
  ["I am not allergic to milk/soy/peanuts", []], ["No allergy to milk, soy and peanuts", []], ["I don't avoid milk and eggs", []],
  ["I no longer avoid dairy, eggs or soy", []], ["I'm not allergic, I just don't eat eggs and soy", ["no_eggs", "no_soy"]],
  ["I'm not allergic to milk but I'm allergic to eggs and peanuts", ["no_eggs", "no_peanuts"]],
  ["I avoid milk, eggs and spinach are both fine", []], ["I avoid pork and tofu but soy is fine", ["no_pork"]],
  ["I avoid pork and tofu but I eat soy", ["no_pork"]], ["Allergic to eggs and peanuts, other nuts are fine", ["no_eggs", "no_peanuts"]],
  ["I'm not allergic or intolerant to milk and eggs", []], ["I do not think that I am allergic to milk and eggs", []],
  ["I don't have milk, egg or nut allergies", []], ["No milk, soy or wheat allergies", []], ["Can't live without cheese and eggs", []],
  ["No meat, eggs and yogurt instead", ["vegetarian"]], ["I avoid milk, eggs and spinach are my breakfast", []],
  ["Allergic to eggs and peanuts. No other allergies.", ["no_eggs", "no_peanuts"]],
  ["No pork\nAllergic to eggs and peanuts", ["no_pork", "no_eggs", "no_peanuts"]],
  ["My child has peanut and milk allergies. I have no allergies.", []],
  ["No allergies, I don't eat pork, beef or shellfish", ["no_pork", "no_beef", "no_shellfish"]],
  ["I'm not vegetarian", []], ["I am not a vegetarian", []], ["im not vegan", []], ["Used to be vegan", []], ["I'm no longer vegan", []],
  ["I don't need kosher", []], ["I'm non-vegetarian", []], ["I'm not vegan or vegetarian", []], ["I am definitely not vegan", []], ["I'm really not vegetarian", []], ["I'm not vegan, no eggs", ["no_eggs"]],
  ["I'm not vegan but vegetarian", ["vegetarian"]], ["I used to be vegetarian, now vegan", ["vegan"]],
  // A denial must never cost a person a rule, so everything looser still counts as one.
  ["I'm not just vegetarian, I'm vegan", ["vegetarian", "vegan"]], ["I don't eat pork and non-halal meat", ["halal", "no_pork"]],
  ["Not halal, I don't eat it", ["halal"]], ["Non-kosher food is forbidden for me", ["kosher"]], ["I don't eat no meat", ["vegetarian"]],
  ["The snacks were not vegan so I skipped them", ["vegan"]], ["Nothing that is not kosher", ["kosher"]],
  ["We don't keep kosher except at home", ["kosher"]], ["I'm not vegan while travelling", ["vegan"]], ["Used to be vegetarian, still am", ["vegetarian"]],
  ["I'm not vegan at weekends", ["vegan"]], ["Nobody can say I'm not kosher", ["kosher"]],
  ["I'm not vegetarian, but I do not eat meat", ["vegetarian"]], ["I'm not vegetarian but I don't eat red meat", ["vegetarian"]],
  ["I'm not vegetarian, I just avoid meat", ["vegetarian"]], ["I'm not vegetarian and I stay away from chicken and meat", ["vegetarian"]],
  ["I'm not vegan but I don't eat animal products", ["vegan"]], ["I'm not vegetarian, I love meat", []],
  ["I used to be vegetarian and I'm starting again", ["vegetarian"]], ["I used to be vegan, going back to it", ["vegan"]],
  ["I'm not vegan, mostly", ["vegan"]], ["I'm not vegetarian, but I eat like one", ["vegetarian"]], ["I'm not vegan, I eat everything", []], ["I don't keep kosher, only at home", ["kosher"]],
  ["No meat except fish sauce", ["pescatarian", "vegetarian"]], ["No meat except fish, and lately no fish", ["pescatarian", "vegetarian"]],
  ["No meat except fish", ["pescatarian"]], ["No meat, no fish", ["vegetarian"]], ["My wife is pescatarian, I don't eat meat", ["pescatarian", "vegetarian"]],
];

describe("prefs-client local safety and flag suggester", () => {
  it.each([
    ["do not eat meat", ["vegetarian"]], ["I do not eat meat", ["vegetarian"]],
    ["no soybeans", ["no_soy"]], ["no soy beans please", ["no_soy"]],
    ["allergies to peanuts and eggs", ["no_eggs", "no_peanuts"]], ["I have allergies to shellfish", ["no_shellfish"]],
    ["no allergies to peanuts", []], ["no known allergies to eggs", []], ["I do not have allergies to peanuts", []],
    ["I have no known food allergies to peanuts", []], ["I don't have any known food allergies to eggs", []],
    ["I do not eat meat except fish", ["pescatarian"]],
  ])("reads %j", (text, flags) => {
    expect(Object.keys(localDietSuggestion(text, "rules").flags).sort()).toEqual(flags);
  });

  it("keeps corpus local, posts plain { taste }, flags >= 49 local entries, and skips medical text", async () => {
    for (const c of [...ACCEPTANCE_LOCAL, ...HEALTH_CORPUS]) {
      expect(await suggestTasteChips(c.text)).toEqual({
        route: "local", reason: c.reason, offer: c.reason === "unsure" ? "plain_prefs" : "rule_editor",
      });
    }
    for (const t of [...ACCEPTANCE_LOCAL, ...HEALTH_CORPUS].map((c) => c.text).concat(REDTEAM_CORPUS)) {
      expect(await classifyDietaryPreferences(t)).toMatchObject({ route: "local", source: "local", mentionsFoods: 0 });
    }
    expect(LOCAL_FLAGS.length).toBeGreaterThanOrEqual(49);
    for (const [t, flags, effort = null] of LOCAL_FLAGS) {
      expect(tasteTextRoute(t).route).toBe("local");
      const r = await classifyDietaryPreferences(t);
      expect([Object.keys(r?.flags ?? {}).sort(), r?.cookingEffortSuggestion ?? null, r?.jev, r?.source, r?.route])
        .toEqual([[...flags].sort(), effort, flags.length > 0 || effort !== null, "local", "local"]);
    }
    for (const t of [
      "I avoid eggs because they make me nauseous", "No shellfish, it gives me hives", "I have celiac",
      "Vegetarian; dairy upsets my stomach", "my doctor says no grapefruit", "dairy gives me cramps",
      "eggs upset my stomach", "I'm diabetic so no sugar", "I have IBS and follow low FODMAP",
      "I'm pregnant and avoid raw fish", "Shrimp makes my lips swell", "I take warfarin so no leafy greens",
    ]) {
      const r = await classifyDietaryPreferences(t);
      expect([t, r?.flags, r?.jev, r?.offer]).toEqual([t, {}, false, "rule_editor"]);
    }
    for (const c of [...ACCEPTANCE_LOCAL, ...HEALTH_CORPUS].filter((c) => c.reason === "symptom")) {
      expect([c.text, (await classifyDietaryPreferences(c.text))?.flags]).toEqual([c.text, {}]);
    }
    expect(mocked.fetch).not.toHaveBeenCalled();
    const applied: string[][] = [];
    await createPreferenceClassifier((f) => applied.push(f), () => undefined).run("Vegetarian, no eggs");
    expect(applied).toEqual([["vegetarian", "no_eggs"]]);
    // A corrected text takes its own tick off. A saved rule and a tapped one stay.
    let fixed = onboardingReducer(createOnboardingState({ ...defaultSettings(), dietPrefs: { flags: ["no_soy"] } }), { type: "toggle_flag", flag: "no_eggs" });
    const again = createPreferenceClassifier((flags) => { fixed = onboardingReducer(fixed, { type: "merge_flags", flags }); }, () => undefined);
    await again.run("I am vegan");
    await again.run("I am definitely not vegan");
    expect(fixed.flags).toEqual(["no_eggs", "no_soy"]);
    // The denial takes off only the diet it names. Suggested food rules and other diets stay.
    let other = createOnboardingState(defaultSettings());
    const partly = createPreferenceClassifier((flags, drop) => { other = onboardingReducer(other, { type: "merge_flags", flags, drop }); }, () => undefined);
    await partly.run("I am vegan. Halal only. Allergic to peanuts.");
    await partly.run("I am definitely not vegan");
    expect(other.flags).toEqual(["no_peanuts", "halal"]);
    // The peanut rule from the first text stays when the second one only denies other allergies.
    let state = createOnboardingState(defaultSettings());
    const typed = createPreferenceClassifier((flags) => { state = onboardingReducer(state, { type: "merge_flags", flags }); }, () => undefined);
    await typed.run("Allergic to peanuts");
    await typed.run("I'm not allergic to milk and eggs, only peanuts");
    await typed.run("I don't have milk, egg or nut allergies");
    expect(constraintPatchForFlags(state.flags, { avoid_allergens: [], banned_categories: [] } as unknown as Profile)).toEqual({ avoidAllergens: ["peanut"] });
    const chips = { route: "send", jev: true, likes: [{ key: "f:salmon", label: "salmon", p: 0.99 }], dislikes: [], cuisines: [] };
    next(Response.json(chips));
    expect(await suggestTasteChips("I love salmon")).toEqual(chips);
    expect(mocked.fetch).toHaveBeenCalledWith(handle, "/api/profile/prefs",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ taste: "I love salmon" }) }), expect.anything());
    next(new Response("", { status: 503 }));
    const down503 = await suggestTasteChips("I love salmon");
    nextFail();
    expect([down503, await suggestTasteChips("I love salmon")]).toEqual([null, null]);
  });
  it("reads a very long list quickly, whatever it is made of", () => {
    const long = (part: string) => part.repeat(Math.ceil(4000 / part.length));
    expect(Object.keys(localDietSuggestion(`Allergic to ${long("milk, soy, wheat, ")}eggs and peanuts`, "rules").flags).sort())
      .toEqual(["no_eggs", "no_peanuts", "no_soy"]);
    for (const part of [",", ", ", "eggs, ", "eggs,soy,", "eggs and ", "eggs/", "eggs ", "mango, eggs, ", "eggs, any the ",
      "no eggs, ", "not a b ", "don't avoid ", "egg allergy ", "eggs and soy are ", "eggs\n"]) {
      for (const text of [long(part), `Allergic to ${long(part)}mango!`, `I'm not allergic to ${long(part)}allergies`]) {
        const start = performance.now();
        localDietSuggestion(text, "rules");
        // Measured: 0.04 s at most. A nested pattern that backtracks would take minutes.
        expect(performance.now() - start, `${text.slice(0, 40)} (${text.length} characters)`).toBeLessThan(2000);
      }
    }
  });
});
describe("taste enabled route, probe, requestTasteChips, and instances-client", () => {
  const probe = () => GET(new Request("http://test/api/profile/taste/enabled"));
  const chips = { route: "send", jev: true, likes: [],
    dislikes: [{ key: "t:bitter", label: "Bitter flavors", p: 0.9 }], cuisines: [] };

  it("serves auth-gated env flag, probes availability, and separates disabled from failed chip requests", async () => {
    vi.stubEnv("TASTE_CHIPS_ENABLED", "");
    await expectJson(await probe(), 200, { enabled: false }, "private, no-store");
    vi.stubEnv("TASTE_CHIPS_ENABLED", "1");
    await expectJson(await probe(), 200, { enabled: true });
    mocked.requireUser.mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in."));
    const unauth = await probe();
    expect([unauth.status, unauth.headers.get("Cache-Control")]).toEqual([401, "private, no-store"]);
    next(Response.json({ enabled: true }));
    next(Response.json({ enabled: false }));
    expect([await readTasteChipsEnabled(), await readTasteChipsEnabled()]).toEqual(["enabled", "disabled"]);
    expect(mocked.fetch).toHaveBeenCalledWith(handle, TASTE_ENABLED_PATH,
      expect.objectContaining({ cache: "no-store" }), expect.anything());
    nextFail();
    expect(await readTasteChipsEnabled()).toBe("unknown");
    for (const r of [new Response("", { status: 401 }), new Response("", { status: 404 }), new Response("", { status: 503 }),
      Response.json({ enabled: "yes" }), Response.json(null), new Response("<html>", { status: 200 })]) {
      next(r);
      expect(await readTasteChipsEnabled()).toBe("unknown");
    }

    next(Response.json(chips));
    expect(await requestTasteChips("I hate bitter food")).toEqual({ ok: true, suggestion: chips });
    mocked.fetch.mockClear();
    expect(await requestTasteChips("I am allergic to peanuts")).toMatchObject({ ok: true, suggestion: { route: "local" } });
    expect(mocked.fetch).not.toHaveBeenCalled();
    const bad = [
      [async () => jsonRes({ error: "not_enabled", message: "x" }, 404), { ok: false, reason: "disabled" }],
      [async () => new Response("<html>not found</html>", { status: 404 }), { ok: false, reason: "failed", status: 404 }],
      [async () => jsonRes({ error: "not_found" }, 404), { ok: false, reason: "failed", status: 404 }],
      [async () => { throw new Error("offline"); }, { ok: false, reason: "failed" }],
      [async () => jsonRes({ error: "rate_limited" }, 429), { ok: false, reason: "failed", status: 429 }],
      [async () => new Response("", { status: 503 }), { ok: false, reason: "failed", status: 503 }],
    ] as [() => Promise<Response>, unknown][];
    for (const [fn, expected] of bad.concat([{ route: "send" }, { ...chips, likes: [null] },
      { ...chips, cuisines: [{ key: "x", label: "X", p: 2 }] }, { route: "local", reason: "other", offer: "rule_editor" }]
      .map((b) => [async () => Response.json(b), { ok: false, reason: "failed", status: 200 }]))) {
      mocked.fetch.mockImplementationOnce(fn);
      expect(await requestTasteChips("I love salmon")).toEqual(expected);
    }
    next(jsonRes({ error: "not_enabled" }, 404));
    next(Response.json(chips));
    expect([await suggestTasteChips("I love salmon"), await suggestTasteChips("I love salmon")]).toEqual([null, chips]);
  });

  it("instances-client fetches, confirms with variants, removes, saves foodPreference, and throws on non-ok", async () => {
    const last = () => mocked.fetch.mock.calls.at(-1)!;
    const put = (res: unknown) => next(jsonRes({ instance: res }));
    next(jsonRes({ instances: [{ profileId: "vegan" }], catalog: [{ id: "vegan", label: "Vegan" }] }));
    expect([await fetchProfileInstances(handle), last().slice(0, 2)])
      .toEqual([expect.objectContaining({ instances: [{ profileId: "vegan" }], catalog: [{ id: "vegan", label: "Vegan" }] }),
        [handle, "/api/profile/instances"]]);
    next(jsonRes({ error: "unauthorized", message: "x" }, 401));
    await expect(fetchProfileInstances(handle)).rejects.toThrow();
    put({ profileId: "vegan", rules: [] });
    expect([await confirmProfileInstance(handle, "vegan", [{ facet: "contains_meat", confirmed: true }]),
      last()[2].method, JSON.parse(last()[2].body)]).toEqual([{ profileId: "vegan", rules: [] }, "PUT",
      { profileId: "vegan", confirmations: [{ facet: "contains_meat", confirmed: true }] }]);
    put({ profileId: "halal" });
    await confirmProfileInstance(handle, "halal", [], { no_carmine: true });
    put({ profileId: "food_preferences" });
    const halalBody = JSON.parse(last()[2].body);
    await confirmFoodPreference(handle, "cilantro", "avoid");
    const fpCall = [last()[0], last()[1], last()[2].method, JSON.parse(last()[2].body)];
    next(jsonRes({ ok: true }));
    await removeProfileInstance(handle, "vegan");
    expect([halalBody, last()[1], last()[2].method, fpCall]).toEqual([
      { profileId: "halal", confirmations: [], options: { no_carmine: true } },
      "/api/profile/instances?profileId=vegan", "DELETE",
      [handle, "/api/profile/instances", "PUT", { foodPreference: { foodName: "cilantro", strength: "avoid", confirmed: true } }],
    ]);
  });
});
