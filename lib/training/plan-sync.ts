// Keeps the training plan on this phone and the one in the account the same. It runs after a sync pass, and is loaded only then.
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { isRawPlan, keepPlan, planHere, planOf, planText, putPlan, type Plan, type RawPlan } from "@/lib/training/other-plan";
import { withCrossTabLock } from "@/lib/training/tab-lock";

const ENDPOINT = "/api/training/plan", SAVED_KEY = "training-plan-saved", SENDING_KEY = "training-plan-sending", CHECK_MS = 60_000, LOST_MS = 600_000;
type AccountPlan = Plan & { rev: number; unreadable?: true };
/** What this phone and the account last had in common. Without it, an empty phone is a new one and not one where the plan was removed. */
type Saved = RawPlan & { rev: number };

const sameRaw = (a: RawPlan, b: RawPlan) => a.program === b.program && a.week === b.week;
const isEmpty = (plan: { program: unknown; week: unknown }) => !plan.program && !plan.week;
const rawOf = (plan: Plan): RawPlan => ({ program: plan.program && JSON.stringify(plan.program), week: plan.week && JSON.stringify(plan.week) });
function readItem(h: AccountHandle, key: string): (RawPlan & { rev?: unknown; at?: unknown }) | null {
  try { const v: unknown = JSON.parse(readAccountItem(h, key) ?? "null"); return isRawPlan(v) ? v : null; } catch { return null; }
}
const keep = (h: AccountHandle, rev: number, raw: RawPlan): Saved => {
  const saved = { rev, program: raw.program, week: raw.week };
  // While the account is where it was, a plan that this phone gave up on can still arrive there.
  if (readItem(h, SAVED_KEY)?.rev !== rev) removeAccountItem(h, SENDING_KEY);
  writeAccountItem(h, SAVED_KEY, JSON.stringify(saved)); return saved;
};
/** The answer to a plan that this phone sent can get lost. When the account has that plan, it is this phone's own, and not a change by another one.
 *  After some minutes that is only sure for a first plan: weeks later another phone can make the change that never left this one. */
function readSaved(h: AccountHandle, held: AccountPlan | null, now: number): { saved: Saved | null; unsure?: boolean } {
  const item = readItem(h, SAVED_KEY), saved = item && Number.isInteger(item.rev) ? (item as Saved) : null, sending = readItem(h, SENDING_KEY);
  if (!sending || !held || held.unreadable || planText(held) !== planText(planOf(sending))) return { saved };
  return !saved || Math.abs(now - Number(sending.at)) < LOST_MS ? { saved: keep(h, held.rev, sending) } : { saved, unsure: true };
}

async function ask(h: AccountHandle, body: object | null, fetchImpl?: typeof fetch): Promise<{ status: number; plan: AccountPlan | null }> {
  const init: RequestInit = body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" };
  const res = await accountFetch(h, ENDPOINT, init, { budget: "commit", fetchImpl });
  if (!res.ok) return { status: res.status, plan: null };
  const { plan } = await accountJson<{ plan: AccountPlan | null }>(h, res);
  return { status: 200, plan };
}

/** What this phone held when there was nothing left to do, and whether the account holds the same. */
type Settled = { mine: RawPlan; same: boolean };
async function settle(h: AccountHandle, now: number, fetchImpl?: typeof fetch): Promise<Settled> {
  for (let tries = 0; ; tries += 1) {
    const { status, plan: held } = await ask(h, null, fetchImpl);
    // Read after the answer: the person can change the plan while the request runs.
    const mine = planHere(h), sent = planOf(mine);
    if (status !== 200 || !sent) return { mine, same: false };
    const { saved, unsure } = readSaved(h, held, now), changed = !saved || !sameRaw(mine, saved);
    if (!held && isEmpty(mine)) return { mine, same: true };
    if (held && (held.unreadable || !planOf(rawOf(held)))) {
      // The server or this phone can't read it, so a newer app wrote it. A phone that never had it sends nothing over it until it can read it too.
      if (!saved || held.rev > saved.rev || !changed) return { mine, same: false };
    } else if (held) {
      if (planText(held) === planText(sent)) { keep(h, held.rev, mine); return { mine, same: true }; }
      // Two plans that never met: the one in the account stays, so a plan only ever changes on the phone in the hand, where Train says it.
      const met = saved !== null, stays = met ? changed || held.rev <= saved.rev : isEmpty(held);
      // Nobody can know which of the two the person wants, so the other one is kept here, and Train offers it.
      if ((!met || unsure || (changed && held.rev > saved.rev)) && !keepPlan(h, stays ? rawOf(held) : mine)) return { mine, same: false };
      if (!stays) {
        const next = rawOf(held);
        if (!putPlan(h, next)) return { mine, same: false };
        keep(h, held.rev, next); return { mine: next, same: true };
      }
    }
    writeAccountItem(h, SENDING_KEY, JSON.stringify({ ...mine, at: now }));
    const answer = await ask(h, { baseRev: held?.rev ?? 0, ...sent }, fetchImpl);
    if (answer.plan) keep(h, answer.plan.rev, mine);
    // 409: another phone was faster, so look again, once.
    if (answer.status !== 409 || tries > 0) return { mine, same: answer.plan !== null };
  }
}

let last = { epoch: -1, at: 0, raw: "", same: false };
/** One pass at a time: an answer that comes late would set back what a later pass noted. True: the account holds the plan of this phone. */
export const syncTrainingPlan = (h: AccountHandle, { fetchImpl, now = Date.now }: { fetchImpl?: typeof fetch; now?: () => number } = {}): Promise<boolean> =>
  withCrossTabLock(`training-plan:${h.userId}`, async () => {
    if (last.epoch === h.epoch && last.raw === JSON.stringify(planHere(h)) && Math.abs(now() - last.at) < CHECK_MS) return last.same;
    const { mine, same } = await settle(h, now(), fetchImpl);
    last = { epoch: h.epoch, at: now(), raw: JSON.stringify(mine), same }; return same;
  });
