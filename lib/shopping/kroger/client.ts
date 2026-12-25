"use client";
/** The phone's side of the Kroger cart. The basket is held on screen only: Kroger lets an app show its products, not keep them. */
import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { jsonInit, readErrorCode } from "@/lib/shopping/client-http";
import type { BasketItem, CartItem, KrogerBasket } from "@/lib/shopping/kroger/contract";
import { positiveNum, text, textOrNull } from "@/lib/shopping/shared";

export type BasketAsk = { periodId: string; lat: number; lon: number };
/** `none`: Kroger is off for this app, or it has no store there. The page then works as it does for every other store. */
export type BasketAnswer = { status: "ok"; basket: KrogerBasket } | { status: "none" } | { status: "failed"; message: string; /** Asking again cannot help now. */ wait?: true };
type Opts = { fetchImpl?: typeof fetch };
export const KROGER_DOWN = "Kroger isn't answering right now. Your list is safe.";
export const TOO_OFTEN = "That was too many tries for now. Try again later. Your list is safe.";
const RULES_DOWN = "Your food rules could not be read, so nothing was picked.";
const SIGN_IN = "https://api.kroger.com/";

const isItem = (v: unknown): v is BasketItem => {
  const r = (v ?? {}) as Record<string, unknown>;
  return text(r.food) && text(r.upc) && text(r.product) && textOrNull(r.size) && positiveNum(r.regular)
    && (r.sale === null || positiveNum(r.sale)) && positiveNum(r.quantity) && typeof r.check === "boolean" && typeof r.guess === "boolean";
};
const names = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
export async function readBasket(account: AccountHandle, at: BasketAsk, opts: Opts = {}): Promise<BasketAnswer> {
  try {
    const res = await accountFetch(account, "/api/shopping/kroger/basket", jsonInit("POST", at), { budget: "propose", ...opts });
    if (res.ok) {
      const body = await accountJson<Partial<KrogerBasket> | null>(account, res), items = body?.items;
      return Array.isArray(items) && items.every(isItem) && names(body?.missing) && names(body?.notAsked) && names(body?.leftOut)
        ? { status: "ok", basket: { items, missing: body.missing, notAsked: body.notAsked, leftOut: body.leftOut } } : { status: "failed", message: KROGER_DOWN };
    }
    const code = await readErrorCode(account, res);
    if (res.status === 404) return { status: "none" };
    if (res.status === 429) return { status: "failed", message: TOO_OFTEN, wait: true };
    return { status: "failed", message: code === "rules_unavailable" ? RULES_DOWN : KROGER_DOWN };
  } catch (cause) {
    if (cause instanceof AccountChanged) return { status: "none" };
    return { status: "failed", message: KROGER_DOWN };
  }
}
/** Answers with Kroger's own sign-in page. Nothing is in the cart until the person has signed in there. */
export async function startCart(account: AccountHandle, items: readonly CartItem[], opts: Opts = {}): Promise<string> {
  const res = await accountFetch(account, "/api/shopping/kroger/start", jsonInit("POST", { items }), { budget: "places", ...opts });
  const url = res.ok ? (await accountJson<{ url?: unknown } | null>(account, res))?.url : null;
  if (res.status === 429) throw new Error(TOO_OFTEN);
  if (!text(url) || !url.startsWith(SIGN_IN)) throw new Error(KROGER_DOWN);
  return url;
}
