/** Browser client for online-only `GET/PUT /api/constraints` (baseRev CAS). */
import type { ConstraintsPut } from "@/lib/coach/types";
import type { CustomRule } from "@/lib/policy/custom-rules";
import type { DietChoices } from "@/lib/profile/choice-rules";
import { jsonInit } from "@/lib/client-http";
import { accountHandle, rethrowAccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { noteFoodRulesChanged, noteRulesRevision } from "@/lib/foods/rules-epoch";
type AccountOpts = { fetchImpl?: typeof fetch; account?: AccountHandle };
export type Profile = {
  avoid_allergens: string[]; avoid_food_ref_ids: string[]; banned_categories: string[];
  conditions: string[]; notes: string | null; custom_rules?: CustomRule[];
};
export type SaveResult =
  | { status: "conflict"; profile: Profile; rev: number }
  | { status: "error"; message: string }
  | { status: "ok"; profile: Profile; rev: number };
export async function loadConstraints(opts: AccountOpts = {}): Promise<{ profile: Profile; rev: number } | null> {
  const h = opts.account ?? accountHandle();
  try {
    const res = await accountFetch(h, "/api/constraints", {}, { fetchImpl: opts.fetchImpl });
    if (!res.ok) return null;
    const body = await accountJson<{ profile?: Profile; rev?: number }>(h, res);
    if (!body.profile || body.rev === undefined) return null;
    noteRulesRevision(body.rev, h.userId);
    return { profile: body.profile, rev: body.rev };
  } catch (e) { rethrowAccountChanged(e); return null; }
}
export async function saveConstraints(patch: ConstraintsPut & { dietChoices?: DietChoices }, rev: number, opts: AccountOpts = {}): Promise<SaveResult> {
  const h = opts.account ?? accountHandle();
  try {
    const res = await accountFetch(h, "/api/constraints", jsonInit("PUT", { ...patch, baseRev: rev }), { fetchImpl: opts.fetchImpl });
    const body = await accountJson<{ profile?: Profile; rev?: number; value?: Profile; current_rev?: number; error?: string }>(h, res);
    if (res.status === 409 && body.value && body.current_rev !== undefined) {
      noteFoodRulesChanged(body.current_rev, h.userId);
      return { status: "conflict", profile: body.value, rev: body.current_rev };
    }
    if (res.status === 409) noteFoodRulesChanged(undefined, h.userId);
    if (res.status === 409 && body.error === "rule_review_required") {
      return { status: "error", message: "Review the older food rules above before removing one." };
    }
    if (!res.ok || !body.profile || body.rev === undefined) return { status: "error", message: "Could not save." };
    noteFoodRulesChanged(body.rev, h.userId);
    return { status: "ok", profile: body.profile, rev: body.rev };
  } catch (e) { rethrowAccountChanged(e); return { status: "error", message: "Could not save. Try again." }; }
}
/** Adds allergies by name to what the rules leave out, and keeps the ones that are there. Another phone that saved first gets one more try. */
export async function addAllergens(names: readonly string[], opts: AccountOpts = {}): Promise<void> {
  const account = opts.account ?? accountHandle(), o = { ...opts, account };
  let current = await loadConstraints(o);
  for (let tries = 0; current && tries < 2; tries += 1) {
    const { profile, rev }: { profile: Profile; rev: number } = current;
    const missing = names.filter((name) => !profile.avoid_allergens.includes(name));
    if (!missing.length) return;
    const saved = await saveConstraints({ baseRev: rev, avoidAllergens: [...profile.avoid_allergens, ...missing] }, rev, o);
    if (saved.status === "ok") return;
    current = saved.status === "conflict" ? saved : null;
  }
  throw new Error("Could not save.");
}
