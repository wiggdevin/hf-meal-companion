"use client";
/** Durable onboarding default (`POST /api/foods/world`) and explicit world-choice client. */
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { flushOutboxNow } from "@/lib/sync/client";
import { deleteMeta, getMeta, putMeta } from "@/lib/sync/idb";

export const WORLD_OPEN_PENDING_KEY = "food_world_open_pending";
export type WorldOpenOutcome = "opened" | "settled" | "retry" | "none";
export type FoodWorldView = { world: "open" | "closed"; eligible: boolean };
export type FoodWorldChoice = { ok: true; world: "open" | "closed" } | { ok: false; reason: "condition_review" | "unavailable" | "retry" };

const RETRY_STATUSES = new Set([401, 408, 425, 429]);
const inFlight = new Map<string, Promise<WorldOpenOutcome>>();
export const markWorldOpenPending = (h: AccountHandle, now = new Date()) => putMeta(h, WORLD_OPEN_PENDING_KEY, { since: now.toISOString() });
export const isWorldOpenPending = async (h: AccountHandle) => (await getMeta<{ since: string }>(h, WORLD_OPEN_PENDING_KEY)) !== undefined;
export const clearWorldOpenPending = (h: AccountHandle) => deleteMeta(h, WORLD_OPEN_PENDING_KEY);

const errorCode = async (h: AccountHandle, res: Response) => {
  try { const body = await accountJson<{ error?: unknown } | null>(h, res); return typeof body?.error === "string" ? body.error : null; }
  catch { return null; }
};
const postWorld = (h: AccountHandle, payload: Record<string, string>) => accountFetch(h, "/api/foods/world", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
}, { budget: "prefs" });

async function postOpen(h: AccountHandle): Promise<"opened" | "settled" | "retry"> {
  const res = await postWorld(h, { world: "open", intent: "onboarding_default" });
  if (res.ok) {
    try { const body = await accountJson<{ world?: unknown } | null>(h, res); return body?.world === "open" ? "opened" : body?.world === "closed" ? "settled" : "retry"; }
    catch { return "retry"; }
  }
  if (res.status >= 500 || RETRY_STATUSES.has(res.status)) return "retry";
  if (res.status === 423) return "settled";
  if (res.status === 409) return (await errorCode(h, res)) === "condition_review" ? "settled" : "retry";
  console.warn(`food world open: settled on HTTP ${res.status}`);
  return "settled";
}

export function drainWorldOpenPending(h: AccountHandle): Promise<WorldOpenOutcome> {
  const running = inFlight.get(h.userId);
  if (running) return running;
  const run = (async (): Promise<WorldOpenOutcome> => {
    try {
      if (!await isWorldOpenPending(h)) return "none";
      const outcome = await postOpen(h);
      if (outcome !== "retry") await clearWorldOpenPending(h);
      return outcome;
    } catch { return "retry"; }
  })().finally(() => inFlight.delete(h.userId));
  inFlight.set(h.userId, run);
  return run;
}
export async function openFoodWorldAtOnboarding(h: AccountHandle): Promise<WorldOpenOutcome> {
  try { await markWorldOpenPending(h); }
  catch { try { return await flushOutboxNow(h) ? await postOpen(h) : "retry"; } catch { return "retry"; } }
  return await flushOutboxNow(h) ? drainWorldOpenPending(h) : "retry";
}
export async function readFoodWorldView(h: AccountHandle): Promise<FoodWorldView | null> {
  try {
    const [stateRes, inviteRes] = await Promise.all([
      accountFetch(h, "/api/foods/world", { cache: "no-store" }, { budget: "prefs" }),
      accountFetch(h, "/api/foods/world/invitation", { cache: "no-store" }, { budget: "prefs" }),
    ]);
    if (!stateRes.ok || !inviteRes.ok) return null;
    const [state, invite] = await Promise.all([accountJson<{ world?: unknown } | null>(h, stateRes), accountJson<{ eligible?: unknown } | null>(h, inviteRes)]);
    return state?.world === "open" || state?.world === "closed" ? { world: state.world, eligible: invite?.eligible === true } : null;
  } catch { return null; }
}
export async function chooseFoodWorld(h: AccountHandle, world: "open" | "closed"): Promise<FoodWorldChoice> {
  try {
    await clearWorldOpenPending(h);
    const res = await postWorld(h, { world });
    if (res.ok) {
      const body = await accountJson<{ world?: unknown } | null>(h, res);
      return body?.world === "open" || body?.world === "closed" ? { ok: true, world: body.world } : { ok: false, reason: "retry" };
    }
    if (res.status === 423) return { ok: false, reason: "unavailable" };
    if (res.status === 409 && (await errorCode(h, res)) === "condition_review") return { ok: false, reason: "condition_review" };
    return { ok: false, reason: "retry" };
  } catch { return { ok: false, reason: "retry" }; }
}
