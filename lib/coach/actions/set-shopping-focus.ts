// set_shopping_focus: toggles "use my shopping list" (gated per account, positional args).
import { z } from "zod";
import { describedEnum, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { FOCUS_MAX_DAYS } from "@/lib/shopping/focus";

const input = z.object({ kind: z.literal("set_shopping_focus"), on: z.boolean(), days: z.number().int().min(1).max(FOCUS_MAX_DAYS).optional() });
type Types = {
  kind: "set_shopping_focus"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "set_shopping_focus"; on: boolean; days?: number };
  token: { kind: "set_shopping_focus"; actionId: string };
};

export const setShoppingFocus: ActionSpec<Types> = {
  kind: "set_shopping_focus", input,
  wire: {
    named: [], strings: ["on"], numbers: ["days"],
    fields: { on: describedEnum(["on", "off"]), days: z.number().int().min(0).max(FOCUS_MAX_DAYS) },
    stringsDoc: " with empty placeholders", numbersDoc: " with zero placeholders",
    candidate: (c) => ({ ...c, on: c.on === "on" ? true : c.on === "off" ? false : c.on }),
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("set_shopping_focus"), on: z.boolean(), days: z.number().int().min(1).max(FOCUS_MAX_DAYS).optional() }),
  ground: async (value) => passThrough(value),
  history: (a) => (a.on ? ` on${a.days ? ` for ${a.days} days` : ""}` : " off"),
  prompt: { rank: 125, lines: [
    "  set_shopping_focus uses stringArgs [onOrOff] (\"on\" or \"off\") and numericArgs [days]",
    "    (1-31, 0 for the default). Turns \"use my shopping list\" on or off. Only offered when",
    "    Shopping is set up for this account.",
  ] },
  example: { rank: 125, lines: () => [
    '  User: "use my shopping list for meals this week"',
    '  Final: { "kind": "final", "text": "Turned on \\"use my shopping list\\".", "actions": [{ "kind": "set_shopping_focus", "stringArgs": ["on"] }] }',
    '  User: "stop using my shopping list"',
    '  Final: { "kind": "final", "text": "Turned off \\"use my shopping list\\".", "actions": [{ "kind": "set_shopping_focus", "stringArgs": ["off"] }] }',
  ] },
  card: {
    title: (a) => a.on ? "Turned on \"use my shopping list\"" : "Turned off \"use my shopping list\"",
    pending: (a) => a.on ? "Turning on \"use my shopping list\"" : "Turning off \"use my shopping list\"",
    lines: () => [],
  },
};
