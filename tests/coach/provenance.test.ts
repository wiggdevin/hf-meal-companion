// C8 (2026-10-04 P2 #16): provenance derivation and toMessageView contract.
import { describe, expect, it } from "vitest";
import type { ComposedMeal } from "@/lib/coach/compose";
import { cardProvenance } from "@/lib/coach/card-provenance";
import { messageProvenance, toMessageView } from "@/lib/coach/message-view";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { BY_APP, parseProvenance } from "@/lib/provenance";

const MODEL = { ai: true, source: "model" } as const;
const APP = { ai: false, source: "app" } as const;
const JEV = { ai: true, source: "jev", purpose: "coach-intent" } as const;
const row = (fields: Record<string, unknown>) => ({ id: "m1", role: "assistant" as const, content: "Reply", seq: 2, tool_calls: {}, ...fields });
const card: ComposedMeal = { wish: "Option", slot: null, items: [], flagged: [], fitsTarget: true,
  totals: { kcal: 300, protein: 20, carbs: 30, fat: 9 }, target: { kcal: 300, protein: 20, carbs: 30, fat: 9 } };

describe("provenance and message view", () => {
  it("validates the three provenance forms and rejects mixed/invented ones", () => {
    expect(parseProvenance({ ai: true, source: "model", purpose: "coach" })).not.toBeNull();
    expect(parseProvenance({ ai: true, source: "jev" })).not.toBeNull();
    expect(parseProvenance(BY_APP)).toEqual(APP);
    for (const bad of [{ ai: false, source: "model" }, { ai: true, source: "app" }, { ai: true, source: "human" }, null]) {
      expect(parseProvenance(bad)).toBeNull();
    }
  });

  it.each([
    [{ tool_calls: { provenance: JEV } }, JEV],
    [{ tool_calls: { provenance: APP }, model_id: "m" }, APP],
    [{ model_id: "gemini-x", ai_call_id: null }, MODEL],
    [{ model_id: null, ai_call_id: "call-1" }, MODEL],
    [{ deflected: true, model_id: null }, APP],
    [{ tool_calls: [], model_id: "", ai_call_id: null }, APP],
    [{ model_id: null, tool_calls: { fastPath: true, intent: "shift_schedule", actions: [] } }, JEV],
    [{ model_id: null, tool_calls: { fastPath: true, intent: "suggest_options" } }, undefined],
    [{ model_id: null, tool_calls: { blocks: [{ kind: "log_draft", source: "capture" }] } }, MODEL],
    [{ model_id: null, tool_calls: { blocks: [{ kind: "log_draft", source: "barcode" }] } }, APP],
    [{ role: "user", model_id: "m" }, undefined],
    [{ model_id: null, tool_calls: { historySources: [] } }, undefined],
  ])("messageProvenance(%#) -> %o", (fields, expected) => expect(messageProvenance(row(fields))).toEqual(expected));

  it("labels blocks/cards safely and preserves transport shape in toMessageView", () => {
    expect(toMessageView(row({ model_id: null }))).not.toHaveProperty("provenance");
    expect(toMessageView({ id: "m3", role: "user", content: "hello", seq: 1, created_at: "2026-09-19T16:00:00.000Z" }))
      .toEqual({ id: "m3", role: "user", content: "hello", seq: 1, createdAt: "2026-09-19T16:00:00.000Z" });
    const src = [{ id: "source", threadId: "chat", seq: 2, createdAt: "2026-09-20T12:00:00Z", title: "Food ideas" }];
    expect(toMessageView({ id: "reply", role: "assistant", content: "Saved excerpts", seq: 30, tool_calls: { historySources: src } }).historySources)
      .toEqual(src);

    const chip = toMessageView(row({ model_id: "gemini-x", tool_calls: { blocks: [
      { kind: "next_action_chip", v: 1, id: "c1", action: "log_meal", label: "Log your next meal" }] } }));
    expect(chip.provenance).toEqual(MODEL);
    expect(chip.blocks?.[0]).toMatchObject({ kind: "next_action_chip", provenance: APP });
    expect(uiBlockSchema.safeParse(chip.blocks?.[0]).success).toBe(true);

    const spoof = toMessageView(row({ model_id: "gemini-x", tool_calls: { blocks: [
      { kind: "quick_replies", v: 1, id: "q1", options: ["Yes", "No"], provenance: APP }] } }));
    expect(spoof.blocks?.[0]).toMatchObject({ provenance: MODEL });

    expect(cardProvenance({ ...card, provenance: APP, rankNote: "fits 90 %, natural meal" })).toEqual(APP);
    expect(cardProvenance({ ...card, rankNote: "fits 90 %, natural meal" })).toEqual({ ai: true, source: "jev", purpose: "suggest-options" });
    expect(cardProvenance({ ...card, rankNote: "fits 90 %" })).toEqual(APP);
    expect(cardProvenance(card)).toBeUndefined();
    expect(toMessageView(row({ model_id: "gemini-x", tool_calls: { composed: [{ ...card, rankNote: "fits 90 %" }, card] } }))
      .composed?.map((m) => m.provenance)).toEqual([APP, undefined]);
  });
});
