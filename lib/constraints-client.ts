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
