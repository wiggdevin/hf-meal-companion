/** Golden outputs for every per-kind coach-action surface under `__golden__/`. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const { systemOneMock } = vi.hoisted(() => ({ systemOneMock: vi.fn() }));
vi.mock("@/lib/ai/typesafe", () => ({
  choice: (instructions: string, criteria: Record<string, string>) => ({ type: "choice", instructions, criteria }),
  noul: (instructions: string, criteria?: Record<string, string>) =>
    ({ type: "noul", instructions, ...(criteria ? { criteria } : {}) }),
  systemOne: (p: { state: unknown; questions: unknown; purpose: string }, o?: object) =>
    systemOneMock(p.state, p.questions, { ...o, purpose: p.purpose }),
}));

import CoachActionCard, { actionMacroStrip, actionTitle, type CoachActionStatus } from "@/components/CoachActionCard";
import { toGeminiSchema } from "@/lib/ai/json-schema";
import {
  ACTION_KINDS, coachActionSchema, coachActionWireSchemaFor, flatCoachActionSchema,
  groundedCoachActionSchema, providerActionSchema,
} from "@/lib/coach/actions";
import { groundActions, groundAndExpandActions } from "@/lib/coach/ground";
import { actionLine } from "@/lib/coach/history";
import { classifyIntent, type ClassifiedIntentResult } from "@/lib/coach/intent";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { turnStepProviderSchema } from "@/lib/coach/wire";
import { fastPathAction, fastPathReply } from "@/lib/server/coach-turn/fast-path-copy";
import {
  REPLAY_SAMPLES, SAMPLE_ACTIONS, STRICT_SAMPLES, TODAY, UNKNOWN_ACTION, WIRE_SAMPLES,
} from "@/tests/coach/action-golden/corpus";
import { GROUND_SAMPLES, groundPorts } from "@/tests/coach/action-golden/ground-corpus";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

const G = "./__golden__";
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
/** The highest birth year follows the clock. The example date of `plan_meals` does not: the golden was written when both read 2026. */
const yearless = (t: string) => t.replaceAll(String(new Date().getFullYear()), "<YEAR>").replaceAll("2026-12-28", "<YEAR>-12-28");
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
  : v && typeof v === "object"
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, x]) => [k, k === "required" && Array.isArray(x) ? [...x].sort() : sorted(x)])) : v;
const parsed = (schema: z.ZodType, samples: unknown[]) => samples.map((input) => {
  const r = schema.safeParse(input);
  return r.success ? { ok: true, data: r.data } : { ok: false };
});
const snap = (val: string, file: string) => expect(val).toMatchFileSnapshot(`${G}/${file}`);

describe("action registry golden", () => {
  beforeEach(() => { vi.stubEnv("TYPESAFE_API_KEY", "test-key"); systemOneMock.mockReset(); });
  afterEach(() => vi.unstubAllEnvs());

  it("keeps wire schemas, kind list, and sample parses byte-identical", async () => {
    await snap(JSON.stringify(toGeminiSchema(providerActionSchema), null, 2), "provider-action.json");
    await snap(JSON.stringify(toGeminiSchema(turnStepProviderSchema, { describeLimits: true }), null, 2), "provider-turn-step.json");
    await snap(yearless(JSON.stringify(z.toJSONSchema(providerActionSchema), null, 2)), "provider-action.zod.json");
    await snap(yearless(JSON.stringify(sorted(z.toJSONSchema(flatCoachActionSchema)), null, 2)), "flat-action.json");
    await snap(json(ACTION_KINDS), "kinds.json");
    await snap(json(parsed(coachActionWireSchemaFor(TODAY), WIRE_SAMPLES)), "wire-parse.json");
    await snap(json(parsed(coachActionSchema, [...STRICT_SAMPLES, ...WIRE_SAMPLES])), "strict-parse.json");
    await snap(json(parsed(groundedCoachActionSchema, REPLAY_SAMPLES)), "replay-parse.json");
  });

  it("keeps prompts, grounding, history lines, and fast-path copy identical", async () => {
    const ctx = { constraints: { ...TEST_PROFILE, conditions: ["ulcerative colitis"], notes: "no spice" }, today: TODAY };
    await snap(buildSystemPrompt(ctx), "prompt.txt");
    vi.stubEnv("COACH_ACTIVITY_CONTEXT_ENABLED", "true");
    await snap(buildSystemPrompt({ ...ctx, today: "2027-02-27" }), "prompt-activity.txt");

    const one = await Promise.all(GROUND_SAMPLES.map((x) => groundAndExpandActions("u1", [x], TEST_PROFILE, groundPorts())));
    const batch = await groundActions("u1", GROUND_SAMPLES, TEST_PROFILE, groundPorts());
    const entries = GROUND_SAMPLES.filter((x) => x.kind === "delete_entry" || x.kind === "move_entry");
    const noEntries = await groundActions("u1", entries, TEST_PROFILE, groundPorts({ knownEntries: undefined }));
    const noWiden = await groundActions("u1", [{ kind: "add_to_avoid", name: "watermelon" }],
      TEST_PROFILE, groundPorts({ sameNameRefIds: undefined }));
    await snap(json({ one, batch, noEntries, noWiden }), "ground.json");
    await snap(json(SAMPLE_ACTIONS.map(actionLine)), "history.json");

    const intents = ([
      ["shift_schedule", { minutes: 30, direction: "later", scope: "remaining" }],
      ["shift_schedule", { minutes: 45, direction: "earlier", scope: "all" }],
      ["shift_schedule", { minutes: 30, direction: "later", scope: "one_slot" }],
      ["shift_schedule", { direction: "later", scope: "all" }], ["shift_schedule", { minutes: 0, direction: "later", scope: "all" }],
      ["add_to_eats", { name: "salmon" }], ["add_to_avoid", { name: "cake" }], ["remove_from_eats", { name: "salmon" }],
      ["remove_from_avoid", { name: "x" }], ["add_to_avoid", { missing: ["name"] }], ["log_water", { ml: 480.4 }],
      ["log_water", {}], ["log_water", { ml: 9000 }], ["log_weight", { kg: 58.06 }], ["log_weight", {}],
      ["log_food", { foodsMentioned: ["eggs"] }], ["update_profile", {}],
      ["suggest_options", { kind: "meal", count: 3, fitRemaining: false }],
    ] as const).map(([intent, args]) => ({ intent, confidence: 0.99, args, argConfidence: {}, raw: {} }) as ClassifiedIntentResult);
    await snap(json({ actions: intents.map((v) => fastPathAction(v, TODAY)),
      replies: [...SAMPLE_ACTIONS, UNKNOWN_ACTION].map((action) => fastPathReply(action)) }), "fast-path.json");
  });

  it("extracts the same intent arguments and renders identical cards", async () => {
    const ch = (v: string, c = 0.97) => ({ type: "choice", choice: v, probabilities: { [v]: c }, confidence: c });
    const ans = (intent: string, over: Record<string, unknown> = {}) => ({
      intent: ch(intent, 0.96), direction: ch("later", 0.98), scope: ch("remaining", 0.94),
      suggest_kind: ch("meal", 0.9), suggest_count: ch("3", 0.9), suggest_slot: ch("none", 0.99),
      fit_remaining: { type: "noul", noul: 0.1 }, mentions_specific_foods: { type: "noul", noul: 0.1 },
      mentions_size: { type: "noul", noul: 0.1 }, ...over,
    });
    const cases: [string, string, Record<string, unknown>?, string[]?][] = [
      ["shift_schedule", "move my meals 30 minutes"], ["shift_schedule", "move my meals an hour earlier", { direction: ch("earlier") }],
      ["shift_schedule", "move lunch by 20 min", { scope: ch("one_slot") }], ["shift_schedule", "move everything later"],
      ["shift_schedule", "move 2 meals by 30 min", { which_number: ch("30 min", 0.8) }],
      ["log_water", "I drank 2 cups of water"], ["log_water", "drank 500 ml"], ["log_water", "16 oz water"],
      ["log_water", "drank some water"], ["log_water", "2 cups then 500 ml", { which_number: ch("500 ml", 0.95) }],
      ["log_water", "drank 3 glasses"], ["log_weight", "I weigh 128 lb"], ["log_weight", "58 kg today"], ["log_weight", "weighed in"],
      ["add_to_eats", "add salmon to my eats", {}, ["salmon"]], ["add_to_avoid", "avoid cake", {}, ["", " cake "]],
      ["remove_from_eats", "drop it", {}, []], ["remove_from_avoid", "unavoid watermelon", {}, ["watermelon"]],
      ["update_profile", "I am 34"], ["set_targets", "set kcal to 2300"],
    ];
    const results = [];
    for (const [intent, msg, over, foodsMentioned] of cases) {
      systemOneMock.mockResolvedValueOnce(ans(intent, over));
      results.push(await classifyIntent(msg, {
        now: "2026-09-19T10:00:00-06:00", userId: "u1", ...(foodsMentioned ? { foodsMentioned } : {}),
      }));
    }
    await snap(json(results), "intent.json");

    const statuses: CoachActionStatus[] = ["pending", "applied", "failed", "undoing", "undone"];
    await snap(json([...SAMPLE_ACTIONS, UNKNOWN_ACTION].map((action) => ({
      kind: action.kind, title: actionTitle(action), strip: actionMacroStrip(action),
      html: statuses.map((status) => renderToStaticMarkup(createElement(CoachActionCard, {
        action, status, canUndo: status === "failed" || status === "applied",
        reason: status === "failed" ? "No." : undefined, onRetry: () => {}, onUndo: () => {},
      }))),
    }))), "card.json");
  });
});
