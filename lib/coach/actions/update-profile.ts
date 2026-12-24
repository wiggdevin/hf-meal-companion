// update_profile: updates only the body, activity, goal, or display-unit fields named.
import { z } from "zod";
import type { BodyFatSource, Settings } from "@/lib/types";
import { describedEnum, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";

const SEX = ["female", "male"] as const;
const ACTIVITY = ["sedentary", "light", "moderate", "active", "very_active"] as const;
const GOAL = ["lose_fat", "recomp", "maintain", "gain_muscle"] as const;
const WEIGHT_UNIT = ["lb", "kg"] as const;
const HEIGHT_UNIT = ["ft_in", "cm"] as const;
const UNIT_NAME = { lb: "lb", kg: "kg", ft_in: "ft and in", cm: "cm" } as const;

const fields = () => ({
  heightCm: z.number().min(50).max(260).optional(), weightKg: z.number().min(20).max(400).optional(),
  birthYear: z.number().int().min(1900).max(new Date().getFullYear()).optional(),
  sex: z.enum(SEX).optional(), bodyFatPct: z.number().min(3).max(70).optional(),
  activityLevel: z.enum(ACTIVITY).optional(), goal: z.enum(GOAL).optional(),
  goalRateBpWeek: z.number().int().optional(), trainingWeekdays: z.array(z.number().int().min(0).max(6)).optional(),
  weightUnit: z.enum(WEIGHT_UNIT).optional(), heightUnit: z.enum(HEIGHT_UNIT).optional(),
});
const input = z.object({ kind: z.literal("update_profile"), ...fields() })
  .refine((v) => Object.keys(v).some((k) => k !== "kind"), "at least one profile field is required");

/** `written` is what the action left in each field, `made` the target revision after it; cards saved before them have none. */
export type SettingsToken<K extends "update_profile" | "set_targets"> = { kind: K; previous: Settings; fields: (keyof Settings)[]; written?: string[]; made?: string };
type Types = {
  kind: "update_profile"; input: z.infer<typeof input>;
  action: GroundedBase & {
    kind: "update_profile"; heightCm?: number; weightKg?: number; birthYear?: number;
    sex?: "female" | "male"; bodyFatPct?: number; bodyFatSource?: BodyFatSource | null; bodyFatMeasuredOn?: string | null;
    activityLevel?: (typeof ACTIVITY)[number]; goal?: (typeof GOAL)[number];
    trainingWeekdays?: number[]; weightUnit?: "lb" | "kg"; heightUnit?: "ft_in" | "cm";
  };
  token: SettingsToken<"update_profile">;
};

export function unitsOnly(action: Record<string, unknown>): boolean {
  const named = Object.keys(action).filter((k) => !["kind", "actionId", "flagged"].includes(k));
  return named.length > 0 && named.every((k) => k === "weightUnit" || k === "heightUnit");
}

const unitTitle = (a: { weightUnit?: "lb" | "kg"; heightUnit?: "ft_in" | "cm" }) =>
  [a.weightUnit ? `Weight unit: ${UNIT_NAME[a.weightUnit]}` : "", a.heightUnit ? `Height unit: ${UNIT_NAME[a.heightUnit]}` : ""].filter(Boolean).join(" · ");

export const updateProfile: ActionSpec<Types> = {
  kind: "update_profile", input,
  wire: {
    named: [], numbers: ["heightCm", "weightKg", "birthYear", "bodyFatPct"], numbersRest: { field: "trainingWeekdays", max: 7 },
    numbersDoc: " with zero placeholders", strings: ["sex", "activityLevel", "goal", "weightUnit", "heightUnit"], stringsDoc: " with empty placeholders",
    fields: {
      heightCm: z.number().min(0).max(260), weightKg: z.number().min(0).max(400),
      birthYear: z.number().int().min(0).max(new Date().getFullYear()), bodyFatPct: z.number().min(0).max(70),
      sex: describedEnum(SEX), activityLevel: describedEnum(ACTIVITY), goal: describedEnum(GOAL),
      weightUnit: describedEnum(WEIGHT_UNIT), heightUnit: describedEnum(HEIGHT_UNIT),
      trainingWeekdays: z.array(z.number().int().min(0).max(6)),
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("update_profile"), ...fields() }),
  ground: async (value) => passThrough(value),
  history: (a) => ` ${Object.entries(a).filter(([k]) => !["kind", "actionId", "flagged"].includes(k))
    .map(([k, v]) => k === "weightUnit" || k === "heightUnit" ? `${k} → ${v}` : k).join(", ")}`,
  prompt: { rank: 80, lines: [
    "  update_profile uses numericArgs [heightCm, weightKg, birthYear, bodyFatPct,",
    "    ...trainingWeekdays] and stringArgs [sex, activityLevel, goal, weightUnit, heightUnit].",
    "    Use 0 and empty-string placeholders for unnamed earlier positions; update only the fields",
    "    you named. weightUnit (lb or kg) and heightUnit (ft_in or cm) only change how numbers are",
    "    shown: \"show my weight in kg\" sets weightUnit and nothing else, and heightCm and weightKg",
    "    always stay in cm and kg.",
  ] },
  example: { rank: 50, lines: (ctx) => [
    '  User: "I\'m 34 now"',
    `  Final: { "kind": "final", "text": "Updated your birth year.", "actions": [{ "kind": "update_profile", "numericArgs": [0, 0, ${Number(ctx.today.slice(0, 4)) - 34}] }] }`,
  ] },
  card: { title: (a) => unitsOnly(a) ? unitTitle(a) : "Profile updated" },
};
