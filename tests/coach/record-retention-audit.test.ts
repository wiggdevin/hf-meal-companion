import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groundActions } from "@/lib/coach/ground";
import { markLoggedActions } from "@/lib/coach/log-policy";
import { projectLogText, withoutLogConfirmations } from "@/lib/coach/log-confirmation";
import { retainRequestedLogs } from "@/lib/coach/retain-logs";
import { cardEvidence, checkReply } from "@/lib/coach/reply-check";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { ruleId } from "@/lib/policy/profiles/types";
import type { CoachAction, CoachActionInput } from "@/lib/coach/actions";
import { evEntry, foodHit, liveCheck, noRules, refId, runModelReply, scanNow } from "./_w4c3_reply_harness";

const REF = refId(1), soyProfile = { ...EMPTY_PROFILE, avoid_allergens: ["soy"] };
const tofuHit = foodHit({ name: "Tofu", foodRefId: REF, proteinPer100g: 10, carbsPer100g: 5, fatPer100g: 5,
  prefStatus: "eats", allergenTags: ["soy"], category: [], catalogFoodRevisionId: 1 });
const tofuEv = { Tofu: evEntry({ foodRefId: REF, allergenTags: ["soy"], catalogFoodRevisionId: 1 }) };
const soyFacts = (status: "ready" | "unavailable") => ({ evidence: { status, preferenceFlags: [],
  byIdentity: { [`ref:${REF}`]: { foodName: "Tofu", allergenTags: ["soy"], policyCategories: [], facets: {},
    noCook: null, onEatsList: true, onAvoidList: false, role: null } } } });
const logIn = (title: string, name: string, grams: number, slot: "meal-2" | "snack" = "meal-2", at = "12:00"):
  CoachActionInput => ({ kind: "log_meal", date: "2026-11-15", slot, at, title, items: [{ name, grams }] });
const descOf = (acts: CoachAction[], occasion = "lunch") => acts.flatMap((a) => a.kind === "log_meal"
  ? a.items.map((item) => ({ ...item, slot: a.slot, at: a.at, occasion })) : []);
const emptyScan = (ports: Parameters<typeof scanNow>[1]) =>
  scanNow({ userId: "u1", text: "Try tofu.", named: [], evidence: {}, profile: EMPTY_PROFILE }, ports);

describe("factual plan reports & reply-guard escalations", () => {
  const bread = evEntry({ foodRefId: "bread", allergenTags: ["gluten"] });
  const planReads = [{ date: "2026-11-22", slots: [{ slot: "meal-4", label: "Meal 4", title: "Sourdough toast, bacon & eggs",
    time: "08:00", state: "pending", items: ["75 g Bread, sourdough - 180 kcal", "75 g Bacon - 120 kcal", "75 g Eggs - 100 kcal"] }] }];
  const planPorts = { searchFoods: async () => [], profileRules: noRules };
  const planIn = (text: string) => ({ userId: "u", text, named: [], evidence: { "Bread, sourdough": bread },
    profile: { ...EMPTY_PROFILE, avoid_allergens: ["gluten"] }, planReads });

  it("permits only exact fetched plan reports and binds warning removal to server notice", async () => {
    for (const t of ["Sourdough toast, bacon & eggs. It is planned for 08:00 on November 22.",
      "On November 22, your breakfast is Sourdough toast, bacon & eggs at 08:00. "
        + "It includes 75 g of sourdough bread, 75 g of bacon, and 75 g of eggs."]) {
      expect([(await scanNow(planIn(t), planPorts)).failing, checkReply({ ...planIn(t), draft: null, actions: [] }).content])
        .toEqual([[], t]);
    }
    for (const t of ["On November 23, your breakfast is Sourdough toast, bacon & eggs.",
      "On November 22, your dinner is Sourdough toast, bacon & eggs.",
      "On November 22, your breakfast is Sourdough toast, bacon & eggs at 09:00.",
      "Sourdough toast, bacon & eggs. Try sourdough bread again for dinner.",
      "On November 22, your breakfast is Sourdough toast, bacon & eggs. It includes 150 g of sourdough bread."]) {
      expect((await scanNow(planIn(t), planPorts)).failing.length).toBeGreaterThan(0);
    }
    const text = "Logged 300 g of spaghetti bolognese as a snack at 01:14. This is off-plan as it contains gluten and onion/garlic.";
    const items = [{ name: "Spaghetti bolognese", grams: 300, foodRefId: "spaghetti", slot: "snack", at: "01:14", verdict: "blocked" }];
    const held = { "Spaghetti bolognese": { ...bread, foodRefId: "spaghetti" } };
    const known = text.replace("gluten and onion/garlic", "gluten");
    expect([withoutLogConfirmations(text, items, held, ["Off-plan: Spaghetti bolognese."]).includes("onion/garlic"),
      withoutLogConfirmations(known, items, held, ["Off-plan: Spaghetti bolognese."]),
      withoutLogConfirmations(known, items, held).includes("off-plan"),
      withoutLogConfirmations(`${text} Try spaghetti bolognese for dinner.`, items, held).includes("Try spaghetti bolognese for dinner."),
      withoutLogConfirmations(text, [{ ...items[0], at: "02:14" }], held).includes("Logged"),
      withoutLogConfirmations(text, [], held)]).toEqual([true, "", true, true, true, text]);
  });

  it("enforces Avoid-only guards, case/ref isolation, substring safety, and final policy checks", async () => {
    const entry = evEntry({ foodRefId: REF, catalogFoodRevisionId: 1 });
    expect([cardEvidence({ name: "TOFU" }, { Tofu: entry }).foodRefId,
      cardEvidence({ name: "Tofu", foodRefId: "other-ref" }, { Tofu: entry }),
      checkReply({ text: "That is a shame.", named: [], draft: null, actions: [], profile: EMPTY_PROFILE,
        evidence: { ham: { ...entry, onAvoidList: true } } }).content])
      .toEqual([REF, expect.objectContaining({ foodRefId: null, allergenTags: null }), "That is a shame."]);
    const avoidHit = foodHit({ name: "Tofu, firm", foodRefId: REF, prefStatus: "avoid", allergenTags: [], category: [] });
    const avoidCard = await liveCheck({ userId: "u1", text: "Try tofu.", named: [{ name: "Tofu", foodRefId: REF }],
      evidence: { Tofu: { ...entry, onAvoidList: true } }, profile: EMPTY_PROFILE, draft: null, actions: [] }, planPorts);
    expect([avoidCard.suggestions.every((s) => s.verdict === "blocked"), avoidCard.content !== "Try tofu."]).toEqual([true, true]);
    expect((await liveCheck({ userId: "u1", text: "Try tofu.", named: [{ name: "Tofu, firm", foodRefId: REF }],
      evidence: { "Tofu, firm": { ...entry, onAvoidList: true } }, profile: EMPTY_PROFILE, draft: null, actions: [] },
    { searchFoods: async () => [avoidHit], profileRules: noRules })).content).not.toBe("Try tofu.");
    expect((await emptyScan({ hasAvoidFoods: async () => true, profileRules: noRules,
      searchFoods: async () => [{ ...avoidHit, name: "Tofu" }] })).failing)
      .toContainEqual(expect.objectContaining({ name: "tofu", reason: "avoid_list" }));
    expect(await emptyScan({ hasAvoidFoods: async () => { throw new Error("unavailable"); },
      profileRules: noRules, searchFoods: async () => [] })).toMatchObject({ hardRulesActive: true, complete: false });
    const rules = { asOf: new Date("2026-11-15T00:00:00Z"), items: [{
      id: ruleId("p", "contains_soy"), profileId: "p", facet: "contains_soy", strength: "never" as const,
      hardBasis: "user_rule" as const, confirmation: "confirmed" as const, evidenceStrength: null, expiresAt: null }] };
    expect((await scanNow({ userId: "u1", text: "Try tofu for dinner.", named: [{ name: "Tofu", foodRefId: REF }],
      evidence: { Tofu: entry }, profile: EMPTY_PROFILE,
      groundedLogged: Promise.resolve({ names: new Set(["tofu"]), refs: new Set([REF]),
        items: [{ name: "Tofu", foodRefId: REF, grams: 100 }] }) },
    { searchFoods: async () => [], profileRules: async () => rules })).failing)
      .toContainEqual(expect.objectContaining({ name: "Tofu", reason: "rule:contains_soy" }));
    const clean = await runModelReply({
      reqText: "dinner", profile: { ...EMPTY_PROFILE, avoid_allergens: ["fish"] },
      step: { kind: "final", text: "Choose an option.", suggestions: [{ name: "Mystery bar", foodRefId: REF }] },
      evidence: { "Mystery bar": { ...entry, packaged: true, checkedAllergens: ["fish"] } },
      scan: Promise.resolve({ hardRulesActive: false, complete: true, failing: [] }) });
    expect(clean.body.suggestions).toEqual([expect.objectContaining({ name: "Mystery bar", verdict: "allowed" })]);
    const marked = await markLoggedActions("u1", [{ kind: "log_meal", actionId: "a1", date: "2026-11-15", slot: "meal-2",
      at: "12:00", title: "Tofu", flagged: [], items: [{ name: "Tofu", grams: 100, foodRefId: REF,
        catalogFoodRevisionId: 1, kcalPer100g: 100, proteinPer100g: 10, carbsPer100g: 5, fatPer100g: 5, verdict: "blocked" }] }],
    soyProfile, soyFacts("ready"));
    const logged = await runModelReply({
      reqText: "log 100 g tofu", profile: soyProfile, step: { kind: "final", text: "Logged 100 g tofu for lunch." },
      evidence: { Tofu: { ...entry, allergenTags: ["soy"] } }, actions: marked.actions, logPolicyNotices: marked.notices,
      scan: Promise.resolve({ hardRulesActive: true, complete: true, failing: [] }) });
    expect([marked.notices, logged.body.actions.length, logged.content.includes("Off-plan: Tofu.")])
      .toEqual([["Off-plan: Tofu."], 1, true]);
  });
});

describe("real policy marking, warning projection and authorized record retention", () => {
  beforeEach(() => vi.stubEnv("TYPESAFE_API_KEY", ""));
  afterEach(() => vi.unstubAllEnvs());
  async function reply(text: string, status: "ready" | "unavailable", reqText = "log 100 g tofu for lunch", grams = 100) {
    const input = logIn("Tofu", "Tofu", grams);
    const grounded = await groundActions("u", [input], soyProfile, { searchFoods: async () => [tofuHit], newActionId: () => REF });
    const marked = await markLoggedActions("u", grounded.actions, soyProfile, soyFacts(status));
    const result = await runModelReply({
      userId: "u", reqText, profile: soyProfile, step: { kind: "final", text, actions: [input] },
      evidence: tofuEv, actions: marked.actions, logPolicyNotices: marked.notices,
      scan: scanNow({ userId: "u", text, named: [], evidence: tofuEv, profile: soyProfile, actions: marked.actions },
        { searchFoods: async () => [tofuHit], profileRules: noRules }) });
    return { result, marked };
  }

  it("retains authorized records, drops warning advice and unsolicited logs, and keeps projection honest", async () => {
    for (const conn of ["as", "because"]) {
      const { result, marked } = await reply(`Logged 100 g tofu for lunch. This food is off-plan ${conn} it contains soy.`, "unavailable");
      expect([marked.notices, result.body.actions.length, result.content.includes("Off-plan: Tofu.")])
        .toEqual([["Off-plan: Tofu."], 1, true]);
    }
    const advTxt = "Logged 100 g tofu for lunch. This food is off-plan as it contains tofu recommended for dinner.";
    for (const st of ["ready", "unavailable"] as const) {
      const { result } = await reply(advTxt, st);
      expect([result.content.includes("recommended for dinner"), result.content.includes("Off-plan: Tofu.")]).toEqual([false, true]);
      expect(result.body.actions).toMatchObject([{ kind: "log_meal", slot: "meal-2", at: "12:00",
        date: "2026-11-15", items: [{ foodRefId: REF, grams: 100, verdict: "blocked" }] }]);
    }
    const ok = await reply("Logged 100 g tofu for lunch. Try tofu for dinner.", "ready");
    expect([ok.result.body.actions.length, ok.result.content.includes("Try tofu"), ok.result.content.includes("Off-plan: Tofu.")])
      .toEqual([1, false, true]);
    for (const req of ["suggest dinner", "could I log 100 g tofu for lunch?", "don't log 100 g tofu for lunch",
      "if I ate 100 g tofu for lunch", "I will eat 100 g tofu for lunch", "log 100 g rice milk for lunch"]) {
      const r = await reply("Logged 100 g tofu for lunch. Try tofu for dinner.", "ready", req);
      expect([r.result.body.actions, r.result.content.includes("Try tofu")]).toEqual([[], false]);
    }
    expect((await reply("Logged 200 g tofu for lunch. Try tofu for dinner.", "ready", "log 100 g tofu for lunch", 200))
      .result.body.actions).toEqual([]);
    const lunch = "Logged 100 g tofu for lunch.";
    const tofuDesc = { name: "Tofu", grams: 100, foodRefId: REF, slot: "meal-2", at: "12:00", occasion: "lunch", verdict: "blocked" };
    expect(withoutLogConfirmations(lunch, [{ ...tofuDesc, slot: "snack" }], tofuEv)).toBe(lunch);
    expect(withoutLogConfirmations(`${lunch} The card is ready. This food is off-plan as it contains soy.`, [tofuDesc], tofuEv))
      .toContain("This food is off-plan");
    const riceRef = REF.replace(/1$/, "2"), tofu = logIn("Tofu", "Tofu", 100), rice = logIn("Rice", "Rice", 100);
    const ports = { newActionId: () => REF, searchFoods: async (_u: string, n: string) =>
      [n === "Rice" ? { ...tofuHit, name: "Rice", foodRefId: riceRef, allergenTags: [] } : tofuHit] };
    const sep = (await groundActions("u", [tofu, rice], soyProfile, ports)).actions;
    const combItems = [tofu, rice].flatMap((a) => a.kind === "log_meal" ? a.items : []);
    const comb = (await groundActions("u", [{ ...tofu, items: combItems } as CoachActionInput], soyProfile, ports)).actions;
    const held = { ...tofuEv, Rice: { ...tofuEv.Tofu, foodRefId: riceRef, allergenTags: [] } };
    expect([retainRequestedLogs("log 100 g tofu for lunch", sep, descOf(sep), held),
      retainRequestedLogs("log 100 g tofu for lunch", comb, descOf(comb), held),
      retainRequestedLogs("log 100 g rice milk for lunch", sep, descOf(sep), held)]).toEqual([[sep[0]], [], []]);
    const spagActs = (await groundActions("u", [logIn("Spaghetti bolognese", "Spaghetti bolognese", 300, "snack", "01:14")],
      soyProfile, { newActionId: () => REF, searchFoods: async () => [{ ...tofuHit, name: "Spaghetti bolognese" }] })).actions;
    expect(retainRequestedLogs("I just ate spaghetti bolognese as a snack.", spagActs, descOf(spagActs, "snack"),
      { "Spaghetti bolognese": tofuEv.Tofu })).toEqual(spagActs);
    for (const conn of ["as", "because"]) for (const tail of ["soy", "tofu recommended for dinner"]) {
      const p = projectLogText(`${lunch} This food is off-plan ${conn} it contains ${tail}.`, [tofuDesc], tofuEv, ["Off-plan: Tofu."]);
      for (const s of p.display.split(/(?<=[.!?])\s+/)) if (s !== lunch) expect(p.advice).toContain(s);
    }
  });
});
