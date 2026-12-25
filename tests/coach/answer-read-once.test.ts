/** A model answer is read by the model call, and the turn takes that step as it is. A second read refused each action whose
    first read made another shape of it, and the person got "unavailable" for "use my shopping list". Only the network is faked. */
import { describe, expect, it, vi } from "vitest";
import { generateStructured } from "@/lib/ai/adapter";
import { turnStepOf, turnStepWireSchemaFor } from "@/lib/coach/wire";
import { WIRE_SAMPLES } from "./action-golden/corpus";
import { runTurn } from "./fixtures/run-turn";
import { basePorts, makeDb, noClassify, noVerify, replyOf, stubCoachEnv, turnReq } from "./_w4c3_turn_harness";

const DAY = "2026-09-16";
/** What the provider writes: every key is there, and an empty one says nothing. */
const EMPTY = { date: "", from: "", through: "", weekdays: [], title: "", slot: "snack", items: [], item: { name: "", grams: 0 }, name: "", grams: 0, entryId: "", numericArgs: [], stringArgs: [] };
const answer = (text: string, ...actions: object[]) => ({ kind: "final", calls: [], actions: actions.map((a) => ({ ...EMPTY, ...a })), suggestions: [], text, memory: [], reason: "" });

describe("a turn with the real model call", () => {
  stubCoachEnv();
  const ask = async (user: string, written: object) => {
    const { client } = makeDb({}, { spend: true }), callGemini = vi.fn(async () => ({ text: JSON.stringify(written), inputTokens: 1, outputTokens: 1 }));
    const out = await runTurn(client, client, user, turnReq("use my shopping list for my meals"), { ports: basePorts() as never, classifyIntent: noClassify(), verifyReply: noVerify(),
      generate: ((args: never) => generateStructured(args, { callGemini: callGemini as never, sleep: async () => {} })) as never });
    return { said: replyOf(out), actions: out.actions, calls: callGemini.mock.calls.length };
  };
  it("hands over an action that the first read gave another shape", async () => {
    for (const [on, days] of [["on", 10], ["off", 0]] as const) {
      const said = `Turned ${on} "use my shopping list".`;
      expect(await ask(`u-${on}`, answer(said, { kind: "set_shopping_focus", stringArgs: [on], numericArgs: [days] })), on)
        .toMatchObject({ said, calls: 1, actions: [{ kind: "set_shopping_focus", on: on === "on", ...(days ? { days } : {}) }] });
    }
  });
});

describe("turnStepOf", () => {
  const schema = turnStepWireSchemaFor(DAY);
  it("keeps every step that was read already", () => {
    let seen = 0;
    for (const wire of WIRE_SAMPLES) {
      const read = schema.safeParse({ kind: "final", text: "Done.", actions: [wire] }); if (!read.success) continue;
      seen += 1; expect(turnStepOf(read.data, schema), JSON.stringify(wire)).toBe(read.data);
    }
    expect(seen).toBeGreaterThan(25);
  });
  it("still reads an answer that no call has read, and refuses one that is no step", () => {
    expect(turnStepOf({ kind: "final", text: "On.", actions: [{ kind: "set_shopping_focus", stringArgs: ["on"] }] }, schema)).toMatchObject({ actions: [{ kind: "set_shopping_focus", on: true }] });
    for (const bad of [null, "text", {}, { kind: "final", text: "On.", actions: [{ kind: "set_shopping_focus", stringArgs: ["maybe"] }] }]) expect(() => turnStepOf(bad, schema)).toThrow();
  });
});
