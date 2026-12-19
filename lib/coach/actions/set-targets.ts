// set_targets: pins kcal or proteinG for training, rest, or both day types (null clears a pin).
import { z } from "zod";
import { describedEnum, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { displayName } from "@/lib/coach/actions/copy";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import type { SettingsToken } from "@/lib/coach/actions/update-profile";

const fields = () => ({
  dayType: z.enum(["training", "rest", "both"]),
  kcal: z.number().int().min(1000).max(5000).nullable().optional(),
  proteinG: z.number().int().min(50).max(300).nullable().optional(),
});
const input = z.object({ kind: z.literal("set_targets"), ...fields() })
  .refine((v) => v.kcal !== undefined || v.proteinG !== undefined, "kcal or proteinG is required");

type Types = {
  kind: "set_targets"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "set_targets"; dayType: "training" | "rest" | "both"; kcal?: number | null; proteinG?: number | null };
  token: SettingsToken<"set_targets">;
};

export const setTargets: ActionSpec<Types> = {
  kind: "set_targets", input,
  wire: {
    named: [], numbers: ["kcal", "proteinG"], strings: ["dayType"], keepNull: ["kcal", "proteinG"],
    fields: { dayType: describedEnum(["training", "rest", "both"]), kcal: z.number().int().min(0).max(5000).nullable(), proteinG: z.number().int().min(0).max(300).nullable() },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("set_targets"), ...fields() }),
  ground: async (value) => passThrough(value),
  history: (a) => ` ${a.dayType}${a.kcal ? ` ${a.kcal} kcal` : ""}${a.proteinG ? ` ${a.proteinG} g protein` : ""}`,
  prompt: { rank: 90, lines: [
    "  set_targets uses numericArgs [kcal, proteinG] and stringArgs [dayType]. Use 0 for an",
    "    unnamed numeric target; pin only the targets you explicitly asked to set.",
  ] },
  example: { rank: 60, lines: () => [
    '  User: "set my training day calories to 2300"',
    '  Final: { "kind": "final", "text": "Set training days to 2,300 kcal.", "actions": [{ "kind": "set_targets", "numericArgs": [2300, 0], "stringArgs": ["training"] }] }',
  ] },
  card: {
    title: (a) => {
      const day = a.dayType === "both" ? "Both days" : `${displayName(a.dayType)} day`;
      const pin = (v: number | null | undefined, shown: (n: number) => string, what: string) =>
        v === undefined ? null : v === null ? `${what} back to automatic` : shown(v);
      return `${day} ${[pin(a.kcal, (n) => `${n.toLocaleString()} kcal`, "kcal"), pin(a.proteinG, (n) => `${n} g protein`, "protein")].filter(Boolean).join(" · ")}`;
    },
  },
};
