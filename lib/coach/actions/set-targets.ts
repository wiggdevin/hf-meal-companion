// set_targets: pins kcal or proteinG for training, rest, or both day types (null clears a pin).
import { z } from "zod";
import { CARDS } from "@/lib/coach/actions/cards";
import { describedEnum, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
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
  card: CARDS.set_targets,
};
