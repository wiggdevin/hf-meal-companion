/** Client error types and parsing for refused `POST /api/targets` responses. */
import { accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { TargetRevision } from "@/lib/types";

export class TargetSaveRefusedError extends Error {
  constructor(readonly status: number, readonly code: string | null) {
    super(`save targets failed: ${status}`);
    this.name = "TargetSaveRefusedError";
  }
}
export type FloorKind = "kcal" | "fat" | "protein";
export type FloorDayType = "training" | "rest";
export class TargetFloorError extends TargetSaveRefusedError {
  constructor(readonly floor: FloorKind, readonly dayType: FloorDayType, readonly minimum: number, message: string) {
    super(422, "below_floor");
    this.message = message;
    this.name = "TargetFloorError";
  }
}

export class TargetMacroError extends TargetSaveRefusedError {
  constructor(code: "kcal_mismatch" | "invalid_macros", message: string) {
    super(422, code);
    this.message = message;
    this.name = "TargetMacroError";
  }
}
/** The server's own words for an account under 18. */
export class TargetAdultError extends TargetSaveRefusedError {
  constructor(message: string) {
    super(422, "adult_only");
    this.message = message;
    this.name = "TargetAdultError";
  }
}
/** A weigh-in met the person's own target in a form the server cannot send, so it is refused in the server's words. */
export class TargetKeptError extends TargetSaveRefusedError {
  constructor(message: string) {
    super(409, "own_target");
    this.message = message;
    this.name = "TargetKeptError";
  }
}
/** A weigh-in met a target that this phone did not know yet. Not final: it can join that target. */
export class TargetChangedError extends TargetSaveRefusedError {
  constructor(readonly revision: TargetRevision) {
    super(409, "target_changed");
    this.name = "TargetChangedError";
  }
}
/** Final refusals never succeed on retry, so callers never queue them. */
export const isFinalRefusal = (error: unknown): error is TargetSaveRefusedError =>
  error instanceof TargetFloorError || error instanceof TargetMacroError || error instanceof TargetAdultError || error instanceof TargetKeptError;
const FLOORS: readonly string[] = ["kcal", "fat", "protein"];
const DAY_TYPES: readonly string[] = ["training", "rest"];
function floorErrorFrom(body: Record<string, unknown>): TargetFloorError | null {
  const { floor, dayType, minimum, message } = body;
  if (typeof floor !== "string" || !FLOORS.includes(floor)
    || typeof dayType !== "string" || !DAY_TYPES.includes(dayType)
    || typeof minimum !== "number" || !Number.isFinite(minimum)
    || typeof message !== "string" || !message) return null;
  return new TargetFloorError(floor as FloorKind, dayType as FloorDayType, minimum, message);
}

export async function targetRefusal(h: AccountHandle, response: Response): Promise<TargetSaveRefusedError> {
  let body: Record<string, unknown> | null = null;
  try {
    const parsed = await accountJson<unknown>(h, response);
    body = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch (e) {
    rethrowAccountChanged(e);
  }
  const code = typeof body?.error === "string" ? body.error : null;
  if (code === "below_floor" && body) {
    const floor = floorErrorFrom(body);
    if (floor) return floor;
  }
  if ((code === "kcal_mismatch" || code === "invalid_macros") && typeof body?.message === "string" && body.message) {
    return new TargetMacroError(code, body.message);
  }
  if (code === "target_changed" && body?.revision && typeof body.revision === "object") return new TargetChangedError(body.revision as TargetRevision);
  if (code === "adult_only" && typeof body?.message === "string" && body.message) return new TargetAdultError(body.message);
  if (code === "own_target" && typeof body?.message === "string" && body.message) return new TargetKeptError(body.message);
  return new TargetSaveRefusedError(response.status, code);
}
export const refusalMessage = (error: unknown, fallback: string): string =>
  isFinalRefusal(error) ? error.message : fallback;
export async function undoRestore<T>(restore: () => Promise<T>): Promise<T> {
  try {
    return await restore();
  } catch (error) {
    if (isFinalRefusal(error)) throw new Error(`Couldn't undo this: ${error.message}`, { cause: error });
    throw error;
  }
}
