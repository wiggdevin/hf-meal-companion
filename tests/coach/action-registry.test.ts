/** Invariants the coach action registry (lib/coach/actions/) relies on. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ACTION_KINDS, ACTION_SPECS, actionSpecFor } from "@/lib/coach/actions";
import { applyBindingFor } from "@/lib/coach/actions/apply";
import { ACTION_PROMPTS } from "@/lib/coach/actions/prompts";
import { buildActionSchemas, type SchemaSpec } from "@/lib/coach/actions/schemas";
import { MECHANICAL_INTENTS } from "@/lib/coach/intent";
import { intentQuestions } from "@/lib/coach/intent-questions";

describe("the coach action registry", () => {
  it("registers each kind uniquely with apply/undo bindings, unique prompt ranks, and valid Jev labels", () => {
    expect(new Set(ACTION_KINDS).size).toBe(ACTION_SPECS.length);
    for (const kind of ACTION_KINDS) {
      expect(actionSpecFor(kind)?.kind).toBe(kind);
      expect(typeof applyBindingFor(kind)?.apply, kind).toBe("function");
      expect(typeof applyBindingFor(kind)?.undo, kind).toBe("function");
    }
    expect(actionSpecFor("log_mood")).toBeUndefined();
    expect(applyBindingFor("log_mood")).toBeUndefined();
    expect(applyBindingFor("toString")).toBeUndefined();

    const prompt = ACTION_KINDS.map((kind) => ACTION_PROMPTS[kind].prompt?.rank).filter((r) => r !== undefined);
    const example = ACTION_KINDS.map((kind) => ACTION_PROMPTS[kind].example?.rank).filter((r) => r !== undefined);
    expect(new Set(prompt).size).toBe(prompt.length);
    expect(new Set(example).size).toBe(example.length);
    const labels = Object.keys(intentQuestions([]).intent.criteria);
    for (const spec of ACTION_SPECS) {
      if (spec.fastPath || spec.intent) expect(labels, spec.kind).toContain(spec.kind);
      if (spec.fastPath) expect(MECHANICAL_INTENTS).toContain(spec.kind);
    }
  });

  it("keeps what the model is told about the actions out of the code that the phone loads", () => {
    const files = ["app", "components", "lib"].flatMap((dir) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`)).filter((f) => /(?<!\.test)\.tsx?$/.test(f));
    const usedBy = (path: string) => files.filter((f) => new RegExp(`(?:from|import|require)\\W+(?:@/lib/coach/|\\./)${path}["']`).test(readFileSync(f, "utf8")));
    expect(usedBy("actions/prompts").concat(usedBy("prompts"))).toEqual(["lib/coach/prompt.ts"]);
    expect(usedBy("prompt").filter((f) => !f.startsWith("lib/server/"))).toEqual([]); expect(usedBy("prompt")).not.toEqual([]);
  });

  it("refuses two kinds that give one positional field different wire forms", () => {
    const spec = (kind: string, note: z.ZodType): SchemaSpec => ({
      kind, input: z.object({ kind: z.literal(kind) }),
      wire: { named: [], strings: ["note"], fields: { note } }, replay: z.object({ kind: z.literal(kind) }),
    });
    expect(() => buildActionSchemas([spec("a", z.string()), spec("b", z.string().max(9))]))
      .toThrow(/"note" has two different wire forms/);
    expect(() => buildActionSchemas([spec("a", z.string()), spec("b", z.string())])).not.toThrow();
  });
});
