"use client";
/** Brings the account's food rules in line with the diet choices that were just saved. */
import { loadConstraints, saveConstraints, type Profile, type SaveResult } from "@/lib/constraints-client";
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { dietChoices, rulesLeft, type RulesLeft } from "./choice-rules";
import { constraintPatchForFlags, type PreferenceFlag } from "./onboarding-state";

export const CONSTRAINTS_UNAVAILABLE = "constraints_unavailable" as const;
export const CONSTRAINT_SAVE_WARNING = "Your allergy rules didn’t save. Try again.";
export type ConstraintWrites = {
  loadConstraints: () => Promise<{ profile: Profile; rev: number } | null>;
  saveConstraints: (patch: Parameters<typeof saveConstraints>[0], rev: number) => Promise<SaveResult>;
};
export type AppliedChoices =
  | { constraintsSaved: true; left?: RulesLeft }
  | { constraintsSaved: false; error: string; choicesOff?: string[] };

type Settle = { conditions?: readonly string[]; added?: readonly PreferenceFlag[]; off?: readonly string[]; ask?: boolean };
/**
 * `flags` are the choices now on. Only the rules of `added` are put back when a list lacks them; an editor that sends all its
 * answers leaves it out. `off` are the choices just turned off. With `ask`, what they added stays, and the person decides.
 * For `off`, `loadConstraints` gives the rules as they were before the choice was saved: a rule that somebody writes from then on
 * makes the first write a conflict, and is not taken off without asking.
 */
export async function applyFlagConstraints(
  h: AccountHandle, flags: readonly PreferenceFlag[], deps: ConstraintWrites, { conditions = [], added = flags, off = [], ask = false }: Settle = {},
): Promise<AppliedChoices> {
  const failed: AppliedChoices = { constraintsSaved: false, error: CONSTRAINTS_UNAVAILABLE, ...(off.length > 0 ? { choicesOff: [...off] } : {}) };
  const put = (on: { profile: Profile; rev: number }, asks: boolean) => {
    const choices = dietChoices(flags, off, asks);
    return deps.saveConstraints({ ...(constraintPatchForFlags(added, on.profile, conditions) ?? {}),
      ...(choices ? { dietChoices: choices } : {}), baseRev: on.rev }, on.rev);
  };
  const loaded = await deps.loadConstraints();
  assertCurrent(h);
  if (!loaded) return failed;
  let result = await put(loaded, ask);
  assertCurrent(h);
  // Somebody changed the rules in between, maybe this very one. Nothing is taken off now without asking.
  if (result.status === "conflict") result = await put(result, true);
  if (result.status !== "ok") return failed;
  const left = rulesLeft(result, flags, off);
  return { constraintsSaved: true, ...(left ? { left } : {}) };
}

/** For an editor that saves the choices by itself. `changed` are the choices whose rules have to follow, and `now` the ones that are on. */
export const settleDietRules = (changed: readonly PreferenceFlag[], now: readonly PreferenceFlag[], ask: boolean,
  load: ConstraintWrites["loadConstraints"] = () => loadConstraints()): Promise<AppliedChoices> =>
  applyFlagConstraints(accountHandle(), now, { loadConstraints: load, saveConstraints },
    { added: now.filter((f) => changed.includes(f)), off: changed.filter((f) => !now.includes(f)), ask });
