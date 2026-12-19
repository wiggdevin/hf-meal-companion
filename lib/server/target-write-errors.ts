/** Maps write_target_revision_checked SQLSTATE refusals (SF001/SF002/SF004) to typed HttpErrors. */
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";

type FloorKind = "kcal" | "fat" | "protein";
type DayType = "training" | "rest";

export class TargetBelowFloorError extends HttpError {
  constructor(public readonly floor: FloorKind, public readonly dayType: DayType, public readonly minimum: number) {
    super(422, "below_floor", {
      kcal: `That is below your minimum of ${minimum} kcal a day. Choose ${minimum} or more.`,
      fat: `That leaves less than ${minimum} g of fat a day. Choose a higher amount.`,
      protein: `That is less than your minimum of ${minimum} g of protein a day. Choose ${minimum} g or more.`,
    }[floor]);
    this.name = "TargetBelowFloorError";
  }
}

const dayTypeSchema = z.enum(["training", "rest"]);
const belowFloorDetail = z.object({ floor: z.enum(["kcal", "fat", "protein"]), dayType: dayTypeSchema, minimum: z.number().finite().nonnegative() });
const mismatchDetail = z.object({
  reason: z.enum(["kcal_mismatch", "invalid_macros", "negative_macro"]),
  dayType: dayTypeSchema.optional(), kcal: z.number().finite().optional(), macroKcal: z.number().finite().optional(),
});

export const invalidMacrosError = (dayType: DayType | undefined): HttpError => new HttpError(422, "invalid_macros",
  `${dayType === "training" ? "Training" : "Rest"}-day calories are too low for this protein and fat. Raise them or lower protein or fat.`);

const parseDetails = (details: unknown): unknown => {
  if (typeof details !== "string") return details;
  try { return JSON.parse(details); } catch { return undefined; }
};
const unreadable = (code: string, error: unknown): HttpError => {
  console.error(`target write: ${code} with unreadable details`, JSON.stringify({ message: (error as { message?: unknown })?.message }));
  return new HttpError(500, "internal", "Something went wrong.", { cause: error });
};

export function mapTargetWriteError(error: unknown): unknown {
  const { code, details } = (error ?? {}) as { code?: unknown; details?: unknown };
  if (code === "SF002") return new HttpError(409, "profile_required", "Finish your profile first.");
  if (code === "SF001") {
    const p = belowFloorDetail.safeParse(parseDetails(details));
    return p.success ? new TargetBelowFloorError(p.data.floor, p.data.dayType, p.data.minimum) : unreadable("SF001", error);
  }
  if (code !== "SF004") return error;
  const p = mismatchDetail.safeParse(parseDetails(details));
  if (!p.success) return unreadable("SF004", error);
  const { reason, dayType, kcal, macroKcal } = p.data;
  if (reason === "kcal_mismatch") {
    return macroKcal === undefined || kcal === undefined ? unreadable("SF004", error)
      : new HttpError(422, "kcal_mismatch", `Your calories and macros don't add up: they make ${Math.round(macroKcal)} kcal. Change one of them.`);
  }
  return dayType === undefined ? unreadable("SF004", error) : invalidMacrosError(dayType);
}
