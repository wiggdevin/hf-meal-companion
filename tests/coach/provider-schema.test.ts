import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { generateStructured, isCapacityFailure, ProviderHttpError } from "@/lib/ai/adapter";
import { coachTurnPayload } from "@/lib/ai/gemini-payloads";
import { assertSupported, toGeminiSchema, toPlainJsonSchema } from "@/lib/ai/json-schema";
import { coachActionWireSchema, providerActionSchema } from "@/lib/coach/actions";
import { turnStepProviderSchema, turnStepWireSchemaFor } from "@/lib/coach/turn";
import { EMPTY_WIRE_STEP, turnStepWireSchema } from "@/lib/coach/wire";
import { fakeDb } from "./_w4c2_db";

const EMPTY = { calls: [], actions: [], suggestions: [], text: "", memory: [], reason: "" };
const parse = (over: Record<string, unknown>) => turnStepWireSchemaFor("2026-09-18").safeParse({ ...EMPTY, ...over });

function assertValidLoweredSchema(node: unknown, path = "$"): void {
  if (Array.isArray(node)) { node.forEach((child, i) => assertValidLoweredSchema(child, `${path}[${i}]`)); return; }
  if (typeof node !== "object" || node === null) return;
  const rec = node as Record<string, unknown>;
  expect(rec, `${path} no minimum`).not.toHaveProperty("minimum");
  expect(rec, `${path} no maximum`).not.toHaveProperty("maximum");
  if (Array.isArray(rec.enum)) rec.enum.forEach((v, i) => {
    expect(typeof v, `${path}.enum[${i}]`).toBe("string");
    expect(v, `${path}.enum[${i}]`).not.toBe("");
  });
  if (Array.isArray(rec.required)) {
    expect(rec.properties, `${path}.properties`).toBeTypeOf("object");
    for (const name of rec.required) {
      expect(typeof name, `${path}.required`).toBe("string");
      expect(Object.hasOwn(rec.properties as object, String(name)), `${path}.required ${String(name)}`).toBe(true);
    }
  }
  for (const [k, v] of Object.entries(rec)) assertValidLoweredSchema(v, `${path}.${k}`);
}

const propertyCount = (node: unknown): number => {
  if (Array.isArray(node)) return node.reduce((s, c) => s + propertyCount(c), 0);
  if (typeof node !== "object" || node === null) return 0;
  const rec = node as Record<string, unknown>;
  const here = typeof rec.properties === "object" && rec.properties !== null ? Object.keys(rec.properties).length : 0;
  return here + Object.values(rec).reduce<number>((s, c) => s + propertyCount(c), 0);
};

describe("provider schema", () => {
  it("requires every top-level and action key, lowers cleanly, and keeps exact 30-property & 11-item bounds", () => {
    const step = toGeminiSchema(turnStepProviderSchema) as Record<string, unknown>;
    const action = toGeminiSchema(providerActionSchema) as Record<string, unknown>;
    expect(step.required).toEqual(["kind", "calls", "actions", "suggestions", "text", "memory", "reason"]);
    expect(action.required).toEqual(["kind", "date", "from", "through", "weekdays", "title",
      "slot", "items", "item", "name", "grams", "entryId", "numericArgs", "stringArgs"]);
    expect(action.required).not.toContain("dates");
    expect(() => assertSupported(turnStepProviderSchema)).not.toThrow();
    expect(JSON.stringify(step)).not.toMatch(/oneOf|anyOf|\$ref/);
    assertValidLoweredSchema(step);
    expect(propertyCount(step)).toBe(30);
    expect(turnStepWireSchemaFor("2026-09-18").safeParse({ kind: "final", text: "ok" }).success).toBe(true);
    const bounds: number[] = [];
    const walk = (n: unknown) => {
      if (!n || typeof n !== "object") return;
      if (typeof (n as Record<string, unknown>).maxItems === "number") bounds.push((n as Record<string, number>).maxItems);
      Object.values(n).forEach(walk);
    };
    walk(toPlainJsonSchema(turnStepProviderSchema));
    expect(bounds.length).toBeGreaterThan(0);
    expect(Math.max(...bounds)).toBeLessThanOrEqual(11);
  });
});

describe("empty means absent", () => {
  it("reads full final, drops blank placeholder suggestion, validates abort reason, and trims >200 chars", () => {
    const full = parse({ kind: "final", text: "Watermelon is on your avoid list now.",
      actions: [{ kind: "add_to_avoid", name: "watermelon" }], suggestions: [{ name: "watermelon", foodRefId: null, grams: null }],
      memory: ["disliked_food|watermelon"], reason: "because she asked" });
    expect(full.success && full.data.kind === "final" && full.data.actions).toEqual([{ kind: "add_to_avoid", name: "watermelon" }]);
    const blank = parse({ kind: "final", text: "Here you go.", suggestions: [{ name: "", foodRefId: null, grams: null }] });
    expect(blank.success && blank.data.kind === "final" && blank.data.suggestions).toBeUndefined();
    expect(parse({ kind: "abort", reason: "cannot answer" }).success).toBe(true);
    expect(parse({ kind: "abort", reason: "" }).success).toBe(false);
    expect(coachActionWireSchema.safeParse({ kind: "add_to_avoid", name: "watermelon", date: "", slot: "meal-2",
      items: [{ name: "", grams: 0 }], item: { name: "", grams: 0 }, grams: 0, note: "", time: "", at: "", entryId: "" }))
      .toMatchObject({ success: true, data: { kind: "add_to_avoid", name: "watermelon" } });
    expect(turnStepWireSchema.parse({ ...EMPTY_WIRE_STEP, kind: "abort", reason: "x".repeat(320) }))
      .toEqual({ kind: "abort", reason: "x".repeat(200) });
  });

  it.each([
    ["scope", { kind: "shift_schedule", date: "2026-09-18", minutes: 30, scope: "remaining" }],
    ["sex", { kind: "update_profile", sex: "female" }],
    ["activityLevel", { kind: "update_profile", activityLevel: "moderate" }],
    ["goal", { kind: "update_profile", goal: "recomp" }],
    ["dayType", { kind: "set_targets", dayType: "training", kcal: 2300 }],
  ] as const)("round-trips %s and treats empty string as absent", (field, action) => {
    expect(coachActionWireSchema.safeParse(action)).toMatchObject({ success: true, data: action });
    expect(coachActionWireSchema.safeParse({ ...action, [field]: "unsupported" }).success).toBe(false);
    expect(coachActionWireSchema.safeParse({ kind: "add_to_avoid", name: "watermelon", [field]: "" }))
      .toMatchObject({ success: true, data: { kind: "add_to_avoid", name: "watermelon" } });
  });

  it.each([
    [{ kind: "shift_schedule", date: "2026-09-18", numericArgs: [30], stringArgs: ["remaining"] },
      { kind: "shift_schedule", date: "2026-09-18", minutes: 30, scope: "remaining" }],
    [{ kind: "log_water", numericArgs: [480], stringArgs: [] }, { kind: "log_water", ml: 480 }],
    [{ kind: "log_weight", numericArgs: [58.1], stringArgs: [] }, { kind: "log_weight", kg: 58.1 }],
    [{ kind: "update_profile", numericArgs: [165, 0, 1992, 0, 0, 3, 4, 5], stringArgs: ["female", "", "recomp"] },
      { kind: "update_profile", heightCm: 165, birthYear: 1992, sex: "female", goal: "recomp", trainingWeekdays: [0, 3, 4, 5] }],
    [{ kind: "set_targets", numericArgs: [2300, 125], stringArgs: ["training"] },
      { kind: "set_targets", dayType: "training", kcal: 2300, proteinG: 125 }],
  ] as const)("expands compact provider args %# into strict named action", (wire, action) => {
    expect(coachActionWireSchema.safeParse(wire)).toMatchObject({ success: true, data: action });
  });

  const longNote = "Comfortable after eating; no cramping, urgency, bloating, or unusual symptoms today.";
  it.each([
    [["", "Felt comfortable"], { note: "Felt comfortable" }, "at"],
    [["", longNote], { note: longNote }, "at"],
    [["15:30", ""], { at: "15:30" }, "note"],
  ] as const)("maps log_meal stringArgs %# without cross-filling %s", (stringArgs, expected, absent) => {
    expect(longNote.length).toBeGreaterThan(64);
    const parsed = coachActionWireSchema.safeParse({ kind: "log_meal", date: "2026-09-18", slot: "snack",
      title: "Soup", items: [{ name: "soup", grams: 300 }], stringArgs });
    expect(parsed.success && parsed.data).toMatchObject(expected);
    expect(parsed.success && parsed.data).not.toHaveProperty(absent);
  });
});

describe("capacity failure retries", () => {
  it.each([
    [new ProviderHttpError(503, "gemini 503: overloaded"), true],
    [new ProviderHttpError(429, "gemini 429: quota"), true],
    [new ProviderHttpError(400, "gemini 400: bad schema"), false],
    [new Error("model output failed the schema"), false],
    [new Error("UNAVAILABLE: the model is overloaded"), true],
  ])("isCapacityFailure(%#) -> %s", (error, expected) => expect(isCapacityFailure(error)).toBe(expected));

  it.each([[true, 1], [false, 3]])("abandonOnCapacity=%s calls provider %i time(s)", async (abandon, times) => {
    const callGemini = vi.fn(async () => { throw new ProviderHttpError(503, "gemini 503: model overloaded"); });
    await expect(generateStructured({ payload: coachTurnPayload(["hi"]), userId: "u1", admin: fakeDb({ spend: true }).client,
      schema: z.object({ ok: z.boolean() }), ...(abandon ? { abandonOnCapacity: true } : {}) } as never,
    { callGemini: callGemini as never, sleep: async () => {} })).rejects.toThrow();
    expect(callGemini).toHaveBeenCalledTimes(times);
  });
});
