// Keeps the training plan on this phone and the one in the account the same. It runs after a sync pass, and is loaded only then.
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { isRawPlan, keepPlan, planHere, planOf, planText, putPlan, type Plan, type RawPlan } from "@/lib/training/other-plan";
import { withCrossTabLock } from "@/lib/training/tab-lock";

const ENDPOINT = "/api/training/plan", SAVED_KEY = "training-plan-saved", SENDING_KEY = "training-plan-sending", CHECK_MS = 60_000, DAY_MS = 86_400_000;
type AccountPlan = Plan & { rev: number; unreadable?: true };
/** What this phone and the account last had in common. Without it, an empty phone is a new one and not one where the plan was removed.
 *  `apart`: they never had it in common, because this phone could not read the one in the account. */
type Saved = RawPlan & { rev: number; apart?: true };

const sameRaw = (a: RawPlan, b: RawPlan) => a.program === b.program && a.week === b.week;
const isEmpty = (plan: { program: unknown; week: unknown }) => !plan.program && !plan.week;
const rawOf = (plan: Plan): RawPlan => ({ program: plan.program && JSON.stringify(plan.program), week: plan.week && JSON.stringify(plan.week) });
function readItem(h: AccountHandle, key: string): (RawPlan & { rev?: unknown }) | null {
  try { const v: unknown = JSON.parse(readAccountItem(h, key) ?? "null"); return isRawPlan(v) ? v : null; } catch { return null; }
}
const keep = (h: AccountHandle, rev: number, raw: RawPlan, apart?: true): Saved => {
  const saved = { rev, program: raw.program, week: raw.week, ...(apart ? { apart } : {}) };
  // While the account is where it was, a plan that this phone gave up on can still arrive there.
  if (readItem(h, SAVED_KEY)?.rev !== rev) removeAccountItem(h, SENDING_KEY);
  writeAccountItem(h, SAVED_KEY, JSON.stringify(saved)); return saved;
};
/** The answer to a plan that this phone sent can get lost. When the account has that plan, it is this phone's own, and not a change by another one. */
function readSaved(h: AccountHandle, held: AccountPlan | null): Saved | null {
  const item = readItem(h, SAVED_KEY), saved = item && Number.isInteger(item.rev) ? (item as Saved) : null, sending = readItem(h, SENDING_KEY);
  return sending && held && planText(held) === planText(planOf(sending)) ? keep(h, held.rev, sending) : saved;
}

async function ask(h: AccountHandle, body: object | null, fetchImpl?: typeof fetch): Promise<{ status: number; plan: AccountPlan | null }> {
  const init: RequestInit = body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" };
  const res = await accountFetch(h, ENDPOINT, init, { budget: "commit", fetchImpl });
  if (!res.ok) return { status: res.status, plan: null };
  const { plan } = await accountJson<{ plan: AccountPlan | null }>(h, res);
  return { status: 200, plan };
}

const madeOn = (plan: Plan): string => { const day = (plan.program as { createdAt?: unknown } | null)?.createdAt; return typeof day === "string" ? day : ""; };
/** Two different plans that never met: the program that was made later stays, and otherwise the one in the account. A week has no day on which it was made, and a clock can be wrong. */
const phoneIsLater = (held: Plan, mine: Plan, now: number) => isEmpty(held)
  || (madeOn(held) !== "" && madeOn(mine) > madeOn(held) && madeOn(mine) <= new Date(now + DAY_MS).toISOString());

/** Gives back what this phone held when there was nothing left to do. */
async function settle(h: AccountHandle, now: number, fetchImpl?: typeof fetch): Promise<RawPlan> {
  for (let tries = 0; ; tries += 1) {
    const { status, plan: held } = await ask(h, null, fetchImpl);
    // Read after the answer: the person can change the plan while the request runs.
    const mine = planHere(h), sent = planOf(mine);
    if (status !== 200 || !sent) return mine;
    const saved = readSaved(h, held), changed = !saved || !sameRaw(mine, saved);
    if (!held && isEmpty(mine)) return mine;
    if (held?.unreadable) {
      // A newer release wrote it. It stays until the person changes the plan on this phone.
      if (!saved) keep(h, held.rev, mine, true);
      if (!saved || !changed) return mine;
    } else if (held) {
      if (planText(held) === planText(sent)) { keep(h, held.rev, mine); return mine; }
      const met = saved !== null && !saved.apart, stays = met ? changed || held.rev <= saved.rev : phoneIsLater(held, sent, now);
      // Nobody can know which of the two the person wants, so the other one is kept here, and Train offers it.
      if ((!met || (changed && held.rev > saved.rev)) && !keepPlan(h, stays ? rawOf(held) : mine)) return mine;
      if (!stays) {
        const next = rawOf(held);
        if (!putPlan(h, next)) return mine;
        keep(h, held.rev, next); return next;
      }
    }
    writeAccountItem(h, SENDING_KEY, JSON.stringify(mine));
    const answer = await ask(h, { baseRev: held?.rev ?? 0, ...sent }, fetchImpl);
    if (answer.plan) keep(h, answer.plan.rev, mine);
    // 409: another phone was faster, so look again, once.
    if (answer.status !== 409 || tries > 0) return mine;
  }
}

let last = { epoch: -1, at: 0, raw: "" };
/** One pass at a time: an answer that comes late would set back what a later pass noted. */
export const syncTrainingPlan = (h: AccountHandle, { fetchImpl, now = Date.now }: { fetchImpl?: typeof fetch; now?: () => number } = {}): Promise<void> =>
  withCrossTabLock(`training-plan:${h.userId}`, async () => {
    if (last.epoch === h.epoch && last.raw === JSON.stringify(planHere(h)) && Math.abs(now() - last.at) < CHECK_MS) return;
    const raw = JSON.stringify(await settle(h, now(), fetchImpl));
    last = { epoch: h.epoch, at: now(), raw };
  });
