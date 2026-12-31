import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { foodRulesAsked } from "@/lib/coach/food-rules-ask";
import { profileDefinition } from "@/lib/policy/profiles/catalog";
import { buildProfileInstance } from "@/lib/policy/profiles/loader";
import { basePorts, finalStep, makeDb, noClassify, noVerify, replyOf, uid, type Row } from "@/tests/coach/_w4c3_turn_harness";
import { runTurn } from "@/tests/coach/fixtures/run-turn";

describe("a message that asks for the food rules", () => {
  it.each<["allergies" | "rules" | null, string[]]>([
    ["allergies", ["What am I allergic to?", "what are my allergies?", "What allergies do I have?", "do you know my allergies?", "Do you know what I’m allergic to?", "What do you know about my allergies?", "show me my allergies", "what allergies do you have saved",
      "Do I have any food allergies saved?", "my allergies", "Am I allergic to anything?", "what are my food intolerances",
      "whats my allergies", "what im allergic to", "tell me what I'm allergic to", "Let me see my allergies", "What allergies did I tell you about?", "What am I allergic to, thanks", "Hello! What am I allergic to?", "remind me what I'm allergic to", "What are my \"allergies\"? 🙏", "what am I allergic to, coach?"]],
    ["rules", ["What are my food rules?", "what food rules do I have", "Can you show me my food rules please?", "What are my dietary restrictions?", "what are my allergies and food rules?", "what can’t I eat?", "What foods can I not eat?", "what am I not allowed to eat?",
      "which foods are off limits for me?", "Do I have any food rules?", "What are my dietary requirements?"]],
    [null, ["What should I not eat?", "my dietary needs", "what can I eat?", "what should I eat?", "what can I have?", "What should I not eat before bed?", "what can't I eat tonight?", "What can I not eat if I'm pregnant?", "am I allergic to peanuts?", "I'm allergic to peanuts", "remove my allergies", "what are allergies",
      "what foods cause allergies?", "do I have an allergy to eggs", "change my food rules", "why are my food rules ignored?", "What are my food rules?\nLog 2 eggs."]],
  ])("%s", (asked, texts) => { for (const text of texts) expect(foodRulesAsked(text), text).toBe(asked); });
  it("reads a message that repeats its words without a stop", () => {
    const started = performance.now();
    expect(foodRulesAsked(`what am I allergic to${" do you have saved".repeat(24)} x`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(200);
  });
});

const NOW = "2026-12-31T12:00:00Z";
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); vi.stubGlobal("fetch", vi.fn()); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** A saved profile of the catalogue, with each of its hard rules confirmed, none, or the first one only. */
function saved(id: string, on: "all" | "none" | "first" = "all"): Row {
  const definition = profileDefinition(id)!, hard = definition.templates.filter((t) => t.strength === "never" && t.hardBasis !== null);
  const confirmations = hard.map((t, i) => ({ facet: t.facet, confirmed: on === "all" || (on === "first" && i === 0) })).filter((c) => c.confirmed);
  const { rules } = buildProfileInstance(definition, { source: "user_stated", confirmedAt: NOW, confirmations });
  return { user_id: "u1", profile_id: id, source: "user_stated", confirmed_at: NOW, rules, options: {}, notes: null };
}
const rulesOf = (over: Row = {}): Row => ({ rev: 1, conditions: [], notes: null, avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [], rule_review_required: false, rule_reviewed_at: null, ...over });
const own = (n: number, kind: string, text: string) => ({ id: uid(`1${n}`), kind, text });
async function ask(text: string, tables: Record<string, Row[]>, { opts = {}, deps = {} }: { opts?: Parameters<typeof makeDb>[1]; deps?: Row } = {}) {
  const model = vi.fn(async () => finalStep("From the model.")), { client } = makeDb(tables, { spend: true, ...opts });
  const result = await runTurn(client, client, "u1", { threadId: null, messageId: uid("90"), text, now: NOW } as never,
    { generate: model as never, ports: basePorts() as never, classifyIntent: noClassify(), verifyReply: noVerify(), ...deps });
  return { said: replyOf(result), model, blocks: JSON.stringify((result as unknown as { messages: { blocks?: unknown[] }[] }).messages.at(-1)!.blocks) };
}
it("reads all rules out, and what is on the Avoid list as a number", async () => {
  const { said, model, blocks } = await ask("What are my food rules?", {
    constraint_profiles: [rulesOf({ avoid_allergens: ["peanut", "tree-nut"], banned_categories: ["onion_garlic"], custom_rules: [own(1, "ingredient", "kiwi"), own(2, "cuisine", "Thai"), own(3, "guidance", "smaller dinners")] })],
    user_settings: [{ user_id: "u1", diet_prefs: { flags: ["vegetarian", "no_pork"] } }], user_dietary_profiles: [saved("celiac"), saved("no_alcohol")],
    user_food_prefs: [{ user_id: "u1", food_ref_id: uid("71"), status: "avoid" }], food_refs: [{ id: uid("71"), user_foods: { name: "Paella" } }],
  });
  expect(said).toBe(["Your food rules:", "• Allergens left out: Peanut, Tree nuts", "• Allergies and intolerances: Celiac disease", "• Left out by name: kiwi", "• Diet: Vegetarian, No pork, No alcohol",
    "• Off the plan: Onion and garlic", "• Cuisines left out: Thai", "• Followed where it fits: smaller dinners", "1 food is on your Avoid list. Ask me what is on it."].join("\n"));
  expect(model).not.toHaveBeenCalled(); expect(blocks).toContain('"page":"avoids"');
});
it("says when no allergy is saved, and shows the rest", async () => {
  expect((await ask("What am I allergic to?", {})).said).toBe("No allergy is saved as a food rule. Tell me one, for example: I'm allergic to peanuts.\nNothing is on your Avoid list.");
  expect((await ask("What am I allergic to?", { user_settings: [{ user_id: "u1", diet_prefs: { flags: ["halal"] } }] })).said).toMatch(/^No allergy is saved as a food rule\. .*\nYour other food rules:\n• Diet: Halal\n/);
  expect((await ask("What am I allergic to?", { constraint_profiles: [rulesOf({ custom_rules: [own(1, "ingredient", "kiwi")] })] })).said).toMatch(/^Your food rules:\n• Left out by name: kiwi\n/);
});
it("says when a saved rule is not on", async () => {
  expect((await ask("my allergies", { user_dietary_profiles: [saved("celiac", "none")] })).said).toContain("• Allergies and intolerances: Celiac disease (saved, but not on now)");
  expect((await ask("my food rules", { user_dietary_profiles: [saved("halal", "first")] })).said).toContain("• Diet: Halal (only a part of it is on)");
});
it("keeps a condition and a medicine out of the chat, and says that it does", async () => {
  const { said } = await ask("What are my food rules?", { constraint_profiles: [rulesOf({ conditions: ["Crohn's"], avoid_allergens: ["dairy"] })], user_dietary_profiles: [saved("warfarin")] }, { deps: {} });
  expect(said).not.toMatch(/crohn|warfarin/i); expect(said).toContain("Rules for your health are saved too. I do not write those in the chat.");
});
it("never says that there is no rule when one could not be read", async () => {
  const down = (table: string) => ({ opts: { onFrom: (one: string) => { if (one === table) throw new Error("down"); } } });
  for (const table of ["constraint_profiles", "user_dietary_profiles", "user_settings"]) expect((await ask("What are my food rules?", {}, down(table))).said, table).toBe("I could not read your food rules just now. Try again, or open your avoids.");
  expect((await ask("What are my food rules?", {}, down("user_food_prefs"))).said).toMatch(/I could not read your Avoid list just now\.$/);
  expect((await ask("What are my food rules?", { user_settings: [{ user_id: "u1", diet_prefs: { flags: ["halal", "made_up"] } }] })).said).toContain("One of your diet choices could not be read, so there can be more.");
});
const flags = (...list: string[]) => ({ user_settings: [{ user_id: "u1", diet_prefs: { flags: list } }] });
it("counts a diet choice that leaves out an allergen, and says what it does", async () => {
  expect((await ask("What am I allergic to?", flags("no_peanuts"))).said).toBe("Your food rules:\n• Diet: No peanuts\nNothing is on your Avoid list.");
  // The choice blocks peanuts whatever the saved profile says.
  expect((await ask("my allergies", { ...flags("no_peanuts"), user_dietary_profiles: [saved("allergy_peanut", "none")] })).said).toContain("• Allergies and intolerances: Peanut allergy\n• Diet: No peanuts");
  expect((await ask("my food rules", { ...flags("vegan"), user_dietary_profiles: [saved("vegan", "first")] })).said).toContain("• Diet: Vegan\n");
  expect((await ask("my food rules", { ...flags("low_fodmap"), user_dietary_profiles: [saved("ibs_low_fodmap")] })).said).toMatch(/^Your food rules:\n• Diet: Low FODMAP\nRules for your health are saved too\./);
});
it("does not say that no rule is saved when the rules are for their health", async () => {
  expect((await ask("What can't I eat?", { user_dietary_profiles: [saved("pregnancy")] })).said).toBe("Rules for your health are saved. I do not write those in the chat.\nNothing is on your Avoid list.");
});
it("says that a condition, a note and a soft rule leave out no food", async () => {
  for (const over of [{ conditions: ["peanut allergy"] }, { notes: "allergic to peanuts" }]) {
    const { said } = await ask("What am I allergic to?", { constraint_profiles: [rulesOf(over)] });
    expect(said).toMatch(/^No allergy is saved as a food rule\./); expect(said).toContain("it leaves out no food by itself"); expect(said).not.toMatch(/allergic to peanuts\b(?!\.)|peanut allergy/);
  }
  expect((await ask("my allergies", { user_dietary_profiles: [saved("lactose_intolerance")] })).said).toContain("Lactose intolerance (leaves out no food by itself)");
  expect((await ask("my allergies", { user_dietary_profiles: [saved("allergy_other_named")] })).said).toContain("Other named allergy (the name of the food is not saved)");
});
it("does not count too few foods on the Avoid list", async () => {
  const { said } = await ask("my food rules", { user_food_prefs: [71, 72].map((n) => ({ user_id: "u1", food_ref_id: uid(String(n)), status: "avoid" })), food_refs: [{ id: uid("71"), user_foods: { name: "Paella" } }, { id: uid("72") }] });
  expect(said).toContain("At least 1 food is on your Avoid list.");
});
it("counts the single foods that a connected app left out", async () =>
  expect((await ask("my food rules", { constraint_profiles: [rulesOf({ avoid_food_ref_ids: [uid("71")] })] })).said).toMatch(/^Your food rules:\n• Single foods left out: 1\n/));
it("answers a connected app too", async () => {
  const { said, model } = await ask("What are my food rules?", flags("halal"), { deps: { connected: true } });
  expect(said).toContain("• Diet: Halal"); expect(model).not.toHaveBeenCalled();
});
