// W087: placeholder stripping, leak-free schema errors, reaskMessage, list-mark confirmations, abort correction.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseModelJson, schemaIssueSummary } from "@/lib/ai/call";
import type { CoachAction } from "@/lib/coach/actions";
import { withoutListMarkConfirmations, withoutListMarkMirrors } from "@/lib/coach/list-mark-confirmation";
import { isReask, REASK_INCOMPLETE, REASK_TAIL, reaskMessage, reaskReasonCode } from "@/lib/coach/reask";
import { checkReply, loggedFoodIdentities } from "@/lib/coach/reply-check";
import { ABORT_CORRECTION, abortMessage } from "@/lib/coach/turn";
import { turnStepWireSchemaFor } from "@/lib/coach/wire";
import { runTurn } from "@/lib/server/coach-turn";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { emptyPorts, fakeDb, noClassify } from "./_w4c2_db";

const TODAY = "2026-10-17";
const wire = turnStepWireSchemaFor(TODAY);
const EMPTY = { calls: [], actions: [], suggestions: [], text: "", memory: [], reason: "" };
const PLACEHOLDER = { kind: "log_meal", date: "", from: "", through: "", weekdays: [], title: "", slot: "meal-1",
  items: [{ name: "", grams: 0 }], item: { name: "", grams: 0 }, name: "", grams: 0, entryId: "", numericArgs: [], stringArgs: [] };

describe("wire parse, schema errors, and reaskMessage", () => {
  it("strips placeholders without hiding invalid content, empty skip_slot, or nameless tool steps", () => {
    expect(wire.safeParse({ ...EMPTY, kind: "final", text: "Spaghetti bolognese has gluten.", actions: [PLACEHOLDER] }))
      .toMatchObject({ success: true, data: { kind: "final", text: "Spaghetti bolognese has gluten." } });
    expect(wire.safeParse({ ...EMPTY, kind: "final", text: "Adding salmon to your Favored list.",
      actions: [{ ...PLACEHOLDER, kind: "add_to_eats", slot: "meal-2", date: TODAY },
        { ...PLACEHOLDER, kind: "add_to_eats", name: "salmon" }] }))
      .toMatchObject({ success: true, data: { kind: "final", actions: [{ kind: "add_to_eats", name: "salmon" }] } });
    const bad = wire.safeParse({ ...EMPTY, kind: "final", text: "Logged it.",
      actions: [{ ...PLACEHOLDER, date: "not a date", items: [{ name: "smoked tofu", grams: 90 }] }] });
    expect(bad.success).toBe(false);
    expect(schemaIssueSummary(bad.error!)).toBe("(root):custom(action_0_log_meal_unsupported)");
    expect(schemaIssueSummary(bad.error!)).not.toContain("tofu");
    const skip = wire.safeParse({ ...EMPTY, kind: "final", text: "Skipped your snack.",
      actions: [{ ...PLACEHOLDER, kind: "skip_slot", slot: "snack", date: "not a date" }] });
    expect(schemaIssueSummary(skip.error!)).toBe("(root):custom(action_0_skip_slot_unsupported)");
    const tool = wire.safeParse({ ...EMPTY, kind: "tool", calls: [{ name: "", args: "{}" }] });
    expect(schemaIssueSummary(tool.error!)).toBe("(root):custom(tool_without_named_calls)");
  });

  it("summarises schema/JSON errors without model text and formats reaskMessage", () => {
    const issues = Array.from({ length: 10 }, (_, i) => ({ path: ["calls", i, "name"], code: "too_big" }));
    expect(schemaIssueSummary({ issues })).toBe(`${Array.from({ length: 8 }, (_, i) => `calls.${i}.name:too_big`).join("; ")} (+2 more)`);
    const reply = '{"kind":"final","text":"Your colitis means';
    let msg = ""; try { parseModelJson(reply); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(new RegExp(`^model output is not valid JSON: ${reply.length} chars`));
    expect(msg).not.toMatch(/colitis|kind/);

    expect(reaskMessage([{ name: "ice cream", reason: "allergen:dairy" }, { name: "honey", reason: "category:simple_sugars" }]))
      .toBe(`Ice cream has dairy, which your rules exclude. Honey is in a category your rules exclude (simple sugars). ${REASK_TAIL}`);
    expect(reaskMessage([{ name: "watermelon", reason: null }, { name: "Watermelon", reason: null },
      { name: "salmon", reason: "unchecked_id" }]))
      .toBe(`I couldn’t check watermelon and salmon against your food rules yet, so I left them out. ${REASK_TAIL}`);
    expect(reaskMessage([{ name: "reply", reason: "reply_check_incomplete" }])).toBe(REASK_INCOMPLETE);
    expect(reaskMessage([{ name: "tofu", reason: null }, { name: "reply", reason: "reply_check_incomplete" }]))
      .toBe(`I couldn’t check tofu against your food rules yet, so I left it out. I couldn’t finish checking the rest of that answer either. ${REASK_TAIL}`);
    expect(reaskMessage([])).toBe(abortMessage("unverified_text_food"));
    for (const t of [reaskMessage([{ name: "tofu", reason: "category:legumes" }]), REASK_INCOMPLETE,
      abortMessage("unverified_text_food")]) expect(isReask(t)).toBe(true);
    expect(isReask("Tofu is a great protein.")).toBe(false);
    expect(reaskReasonCode("allergen:dairy")).toBe("allergen:dairy");
    expect(reaskReasonCode("rule:custom_ingredient:my aunt's chutney")).toBe("rule:custom_ingredient");
    expect(reaskReasonCode(null)).toBe("unverified");
    expect(reaskReasonCode("Greek yogurt")).toBe("other");
  });
});

describe("Eats/Avoid mark is not advice (F001, F010, F022)", () => {
  const yogurt = "3f1b1a2c-0000-4000-8000-0000000000a1";
  const ev = { "greek yogurt": { foodRefId: yogurt, allergenTags: ["dairy"], category: [], onEatsList: false, onAvoidList: false } };
  const mark = (kind: "add_to_eats" | "add_to_avoid" | "remove_from_avoid" | "remove_from_eats") => ({
    kind, actionId: "a1", flagged: [], name: "Greek yogurt, plain", foodRefId: yogurt, catalogFoodRevisionId: 1,
    kcalPer100g: 59, proteinPer100g: 10, carbsPer100g: 4, fatPer100g: 0, verdict: "blocked",
    alsoFoodRefIds: ["3f1b1a2c-0000-4000-8000-0000000000a2"] }) as unknown as CoachAction;
  const check = (text: string, actions: CoachAction[]) => checkReply({ text, named: [], draft: null, actions, evidence: ev, profile: TEST_PROFILE });

  it.each([
    ["add_to_eats", "Adding Greek yogurt to your Favored list."],
    ["add_to_eats", "Done, I've added Greek yogurt to your Eats."],
    ["add_to_avoid", "Greek yogurt is now on your Avoid list."],
    ["remove_from_avoid", "I took Greek yogurt off your Avoid list."],
    ["remove_from_eats", "Greek yogurt is no longer favored."],
    ["remove_from_avoid", "Greek yogurt is no longer on your Avoid list."],
    ["add_to_avoid", "I have added Greek yogurt to your avoid list and removed it from your favorites."],
  ] as const)("keeps %s confirmation: %s", (kind, text) => {
    const a = mark(kind); expect(check(text, [a])).toMatchObject({ content: text, actions: [a] });
  });

  it("never exempts identity, rejects advice/head-name/clause tricks, and mirrors cards", () => {
    expect(loggedFoodIdentities([mark("add_to_eats")])).toEqual({ names: new Set(), refs: new Set() });
    for (const t of ["Added Greek yogurt to your Favored list. Have Greek yogurt with honey for breakfast.",
      "Added Greek yogurt to your Favored list, it's a great snack.",
      "Greek yogurt is no longer on your Avoid list, so have it for breakfast.",
      "I added Greek yogurt to your avoid list and removed it from your favorites, but have a spoonful."]) {
      expect(check(t, [mark("add_to_eats")])).toMatchObject({
        content: `Greek yogurt has dairy, which your rules exclude. ${REASK_TAIL}`, actions: [] });
    }
    const bread = { kind: "add_to_eats", name: "Bread, wheat" };
    expect(withoutListMarkConfirmations("Added garlic bread to your Favored list.", [bread])).toBe("Added garlic bread to your Favored list.");
    expect(withoutListMarkConfirmations("Added bread to your Favored list.", [bread])).toBe("");
    for (const name of ["rice, then try shrimp", "rice then try the shrimp tacos", "2 eggs"]) {
      const t = `Added ${name} to your Favored list.`;
      expect(withoutListMarkConfirmations(t, [{ kind: "add_to_eats", name }])).toBe(t);
    }
    const ctrl = check("Adding Greek yogurt to your Favored list.", []);
    expect(isReask(ctrl.content)).toBe(true);
    expect(ctrl.replaced).toEqual({ by: "text_check", reasons: ["allergen:dairy"], incomplete: false });
    expect(withoutListMarkMirrors([{ name: "Greek yogurt" }, { name: "honey" }],
      [{ kind: "add_to_eats", name: "Greek yogurt, plain" }])).toEqual([{ name: "honey" }]);
  });
});

describe("runTurn abort correction and leak-free fallback logs", () => {
  beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  const run = (generate: ReturnType<typeof vi.fn>) => {
    const db = fakeDb({ saveTurn: true }).client;
    return runTurn(db, db, "u1", { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000099",
      text: "plan a full day of meals for tomorrow with rough macros" },
    { generate: generate as never, ports: emptyPorts({ dayTotals: async () => ({ local_date: "2026-09-11", nutrients: [] }),
      activeTargets: async () => ({ kcal_train: 2200, protein_g: 135 }), getConstraints: async () => ({}) }),
    now: () => 0, newId: () => "id-1", classifyIntent: noClassify(), verifyReply: async () => ({ flagged: false, p: 0 }) });
  };
  it("retries abort once, stops on second abort or wall_clock, sanitizes tool failures, and stays quiet on success", async () => {
    const g1 = vi.fn().mockResolvedValueOnce({ kind: "abort", reason: "I can't plan a whole day" })
      .mockResolvedValueOnce({ kind: "final", text: "Here is a day: eggs and toast, then a chicken bowl." });
    const r1 = await run(g1);
    expect(g1).toHaveBeenCalledTimes(2);
    expect(g1.mock.calls[1][0].payload.parts[0].text).toContain(ABORT_CORRECTION);
    expect(r1.messages.at(-1)?.content).toBe("Here is a day: eggs and toast, then a chicken bowl.");

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const reason = "the user wants a full plan for tomorrow";
    const g2 = vi.fn().mockResolvedValue({ kind: "abort", reason });
    expect((await run(g2)).messages.at(-1)?.content).toBe(abortMessage(reason));
    const l2 = warn.mock.calls.find(([lbl]) => lbl === "coach turn fallback");
    expect(l2?.[1]).toMatchObject({ cause: "model_abort", abortCorrected: true, modelReasonChars: reason.length, toolCalls: 0 });
    for (const w of ["plan", "tomorrow", "macros"]) expect(JSON.stringify(l2)).not.toContain(w);

    warn.mockClear();
    const g3 = vi.fn().mockResolvedValue({ kind: "abort", reason: "wall_clock" });
    expect((await run(g3)).messages.at(-1)?.content).toBe(abortMessage("wall_clock"));
    expect(g3).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.find(([lbl]) => lbl === "coach turn fallback")?.[1]).toMatchObject({ cause: "wall_clock", abortCorrected: false });

    warn.mockClear();
    await run(vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "search_foods", args: { query: 42 } }] })
      .mockResolvedValue({ kind: "abort", reason: "stuck" }));
    const l4 = warn.mock.calls.find(([lbl]) => lbl === "coach turn fallback");
    expect(l4?.[1]).toMatchObject({ failedToolCalls: 1,
      failedTools: [{ tool: "search_foods", kind: "invalid_args", args: [{ path: "query", code: "invalid_type" }] }] });
    expect(JSON.stringify(l4)).not.toContain("42");

    warn.mockClear();
    await run(vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "grandma_lasagna_lookup", args: {} }] })
      .mockResolvedValue({ kind: "abort", reason: "stuck" }));
    const l5 = warn.mock.calls.find(([lbl]) => lbl === "coach turn fallback");
    expect(l5?.[1]).toMatchObject({ failedTools: [{ tool: "(unknown)", kind: "unknown_tool" }] });
    expect(JSON.stringify(l5)).not.toContain("lasagna");

    warn.mockClear();
    await run(vi.fn().mockResolvedValue({ kind: "final", text: "Eggs and toast would work." }));
    expect(warn.mock.calls.some(([lbl]) => lbl === "coach turn fallback")).toBe(false);
  });
});
