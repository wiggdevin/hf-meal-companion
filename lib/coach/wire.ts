// Wire form of a turn step: provider schema requires every key (empty = absent) so constrained decoding emits actions.
import { z } from "zod";
import { actionSpecFor, coachActionWireSchemaFor, flatCoachActionSchema, providerActionSchema } from "@/lib/coach/actions";
import { turnStepSchema, type TurnStep } from "@/lib/coach/turn";
import { learnParseSchema, learnWireSchema } from "@/lib/coach/learn";

const callShape = z.object({ name: z.string().max(64), args: z.unknown() });
const suggestionShape = z.object({
  name: z.string().max(120),
  foodRefId: z.string().max(64).nullable().optional(),
  // min(0), not positive(), because Gemini rejects exclusiveMinimum.
  grams: z.number().min(0).max(2000).nullable().optional(),
});

// Keep actions/suggestions before text so Gemini fills them in schema order before prose.
const flatTurnStep = z.object({
  kind: z.enum(["tool", "final", "abort"]),
  calls: z.array(callShape).max(6).optional(),
  actions: z.array(flatCoachActionSchema).max(3).optional(),
  suggestions: z.array(suggestionShape).max(8).optional(),
  text: z.string().max(4000).optional(),
  memory: learnParseSchema.optional(),
  reason: z.string().optional(),
});

export const turnStepProviderSchema = z.object({
  kind: z.enum(["tool", "final", "abort"]),
  calls: z.array(callShape).max(6),
  actions: z.array(providerActionSchema).max(3),
  suggestions: z.array(suggestionShape).max(8),
  text: z.string().max(4000),
  memory: learnWireSchema,
  reason: z.string().max(200),
});

export const EMPTY_WIRE_STEP = { calls: [], actions: [], suggestions: [], text: "", memory: [], reason: "" } as const;
export type WireTurnStep = z.infer<typeof flatTurnStep>;

function blank(value: unknown): boolean {
  if (value === undefined || value === null || value === 0) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.every(blank);
  return typeof value === "object" ? Object.values(value).every(blank) : false;
}

const PLACEHOLDER_KEYS = new Set(["kind", "slot", "date"]);
function placeholderAction(action: Record<string, unknown>): boolean {
  const wire = actionSpecFor(String(action.kind))?.wire;
  const own = [...(wire?.named ?? []), ...(wire?.numbers ?? []), ...(wire?.strings ?? []),
    ...Object.keys(wire?.fields ?? {}), wire?.numbersRest?.field, wire?.stringsRest?.field];
  if (!own.some((key) => key !== undefined && !PLACEHOLDER_KEYS.has(key))) return false;
  return Object.entries(action).every(([key, value]) => PLACEHOLDER_KEYS.has(key) || blank(value));
}

export function turnStepCandidate(
  wire: WireTurnStep, today?: string,
): { ok: true; step: TurnStep } | { ok: false; reason: string } {
  const candidate: Record<string, unknown> = { kind: wire.kind };
  const named = <T extends { name: string }>(rows: T[] | undefined) => (rows ?? []).filter((r) => r.name.trim() !== "");
  const calls = named(wire.calls);
  if (wire.kind === "tool" && calls.length) candidate.calls = calls;
  if (wire.kind === "abort" && wire.reason) candidate.reason = wire.reason.slice(0, 200);
  if (wire.kind !== "final") {
    const parsed = turnStepSchema.safeParse(candidate);
    return parsed.success
      ? { ok: true, step: parsed.data }
      : { ok: false, reason: wire.kind === "tool" ? "tool_without_named_calls" : "abort_without_reason" };
  }
  if (wire.text) candidate.text = wire.text;
  const suggestions = named(wire.suggestions);
  const mealItemNames = new Set<string>();
  const nameKey = (name: string) => name.toLowerCase().trim().replace(/\s+/g, " ");
  if (wire.actions?.length) {
    const actionSchema = coachActionWireSchemaFor(today);
    const kept: unknown[] = [];
    for (const [index, action] of wire.actions.entries()) {
      const parsed = actionSchema.safeParse(action);
      if (parsed.success) {
        kept.push(parsed.data);
        const { data } = parsed;
        const planned = data.kind === "plan_meals" ? data.meals.flatMap((m) => m.items) : data.kind === "set_slot_meal" ? data.items
          : (data.kind === "add_slot_item" ? [data.item] : data.kind === "log_meal" || data.kind === "save_recipe" ? data.items : [])
            .filter((item) => item.grams === undefined);
        for (const item of planned) mealItemNames.add(nameKey(item.name));
      } else if (!placeholderAction(action)) {
        return { ok: false, reason: `action_${index}_${action.kind}_unsupported` };
      }
    }
    if (kept.length) candidate.actions = kept;
  }
  const cards = suggestions.filter((item) => !(item.grams === 0 && item.foodRefId == null && mealItemNames.has(nameKey(item.name))));
  if (cards.length) candidate.suggestions = cards;
  if (wire.memory?.length) candidate.memory = wire.memory;
  const parsed = turnStepSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, step: parsed.data };
  const field = parsed.error.issues[0]?.path[0];
  return { ok: false, reason: `final_${typeof field === "string" ? field : "shape"}_invalid` };
}

/** The steps that these schemas made. Their actions are no longer in the form that the schemas read. */
const READ = new WeakSet<object>();
/** The model call reads the answer with `schema` already. A step that it made stays as it is, and is not read again. */
export const turnStepOf = (answer: unknown, schema: z.ZodType<TurnStep>): TurnStep =>
  typeof answer === "object" && answer !== null && READ.has(answer) ? answer as TurnStep : schema.parse(answer);

export function turnStepWireSchemaFor(today?: string): z.ZodType<TurnStep> {
  const refuse = (ctx: z.RefinementCtx, reason: string) =>
    ctx.addIssue({ code: "custom", message: "the reply is not one of the three turn steps", params: { reason } });
  return flatTurnStep
    .superRefine((wire, ctx) => { const c = turnStepCandidate(wire, today); if (!c.ok) refuse(ctx, c.reason); })
    .transform((wire, ctx): TurnStep => {
      const c = turnStepCandidate(wire, today);
      if (!c.ok) { refuse(ctx, c.reason); return z.NEVER; }
      READ.add(c.step); return c.step;
    });
}
export const turnStepWireSchema = turnStepWireSchemaFor();
