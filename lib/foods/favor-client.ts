"use client";
/** Client for `POST /api/foods/favor` (marks a food Favored / `status = 'eats'`). */
import { AccountChanged, accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import { noteRulesAnswer } from "@/lib/foods/rules-epoch";
import { targetDayFor } from "@/lib/targets/revision";

export type FavorOutcome =
  | { status: "favored"; rulesRevision: number | null }
  | { status: "gone" | "rule_review" | "changed" | "blocked" | "busy" | "failed" };

export const FAVOR_COPY = {
  favored: "Added to your usual foods.",
  blocked: "Can't add this one; your rules or Avoid list cover it.",
  changed: "Your food rules or foods changed. Check the list and try again.",
  busy: "Too many tries. Wait a minute, then try again.",
  failed: "Couldn't add it right now. Try again later.",
} as const;

async function errorCode(h: AccountHandle, res: Response): Promise<unknown> {
  const body = await accountJson<{ error?: unknown; rulesVersion?: unknown }>(h, res).catch((e) => {
    if (e instanceof AccountChanged) throw e;
    return null;
  });
  // Refusals report only rulesVersion so evidenceVersion stays untouched.
  noteRulesAnswer({ rulesVersion: body?.rulesVersion, evidenceVersion: 0 }, h.userId);
  return body?.error;
}

export async function favorTasteKey(
  key: string, opts: { account?: AccountHandle; fetchImpl?: typeof fetch } = {},
): Promise<FavorOutcome> {
  const h = opts.account ?? accountHandle();
  let res: Response;
  try {
    res = await accountFetch(h, `/api/foods/favor?date=${targetDayFor()}`, {
      method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }),
    }, { budget: "commit", fetchImpl: opts.fetchImpl });
  } catch (e) {
    if (e instanceof AccountChanged) throw e;
    return { status: "failed" };
  }
  if (res.ok) {
    const body = await accountJson<{ rulesRevision?: unknown }>(h, res).catch((e) => {
      if (e instanceof AccountChanged) throw e;
      return null;
    });
    const rev = body?.rulesRevision;
    return { status: "favored", rulesRevision: typeof rev === "number" && Number.isFinite(rev) ? rev : null };
  }
  if (res.status === 429) return { status: "busy" };
  const code = res.status === 404 || res.status === 409 || res.status === 422 ? await errorCode(h, res) : null;
  if (res.status === 404 && code === "unknown_key") return { status: "gone" };
  if (res.status === 409 && code === "rule_review_required") return { status: "rule_review" };
  if (res.status === 409 && (code === "rules_changed" || code === "membership_changed")) return { status: "changed" };
  if (res.status === 422 && code === "nothing_to_favor") return { status: "blocked" };
  return { status: "failed" };
}
