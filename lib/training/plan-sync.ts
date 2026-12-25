// Keeps the training plan on this phone and the one in the account the same. It runs after a sync pass, and is loaded only then.
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { parseProgramDoc, PROGRAM_CHANGED, PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { parseSchedule, SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";

const ENDPOINT = "/api/training/plan", SAVED_KEY = "training-plan-saved", CHECK_MS = 60_000;
/** The two items as this phone stores them. */
type Raw = { program: string | null; week: string | null };
type Plan = { program: object | null; week: object | null };
type AccountPlan = Plan & { rev: number; unreadable?: true };
/** What this phone and the account last had in common. Without it, an empty phone is a new one and not one where the plan was removed. */
type Saved = Raw & { rev: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const here = (h: AccountHandle): Raw => ({ program: readAccountItem(h, PROGRAM_DOC_KEY), week: readAccountItem(h, SCHEDULE_KEY) });
const sameRaw = (a: Raw, b: Raw) => a.program === b.program && a.week === b.week;
/** Postgres gives the keys back in another order. */
const text = (plan: Plan) => JSON.stringify([plan.program, plan.week], (_key, v) => (isObj(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
const field = (v: object | null | undefined, key: string) => { const x = (v as Record<string, unknown> | null | undefined)?.[key]; return typeof x === "string" ? x : ""; };
/** When a plan was made: the day of its program or the first day of its week, whichever is later. `before` stands in for what was removed. */
const madeAt = (plan: Plan, before?: Plan | null) => [field(plan.program ?? before?.program, "createdAt"), field(plan.week ?? before?.week, "start")].sort()[1];

function readSaved(h: AccountHandle): Saved | null {
  try {
    const v: unknown = JSON.parse(readAccountItem(h, SAVED_KEY) ?? "null"), item = (x: unknown) => x === null || typeof x === "string";
    return isObj(v) && Number.isInteger(v.rev) && item(v.program) && item(v.week) ? (v as Saved) : null;
  } catch { return null; }
}
/** Null: one of them can't be read here, for example because a newer version of the app wrote it. Then both copies stay as they are. */
function planOf(raw: Raw): Plan | null {
  const program = parseProgramDoc(raw.program), week = parseSchedule(raw.week);
  if ((raw.program !== null && !program) || (raw.week !== null && !week)) return null;
  // A name that was cut in the middle of an emoji holds a half character, which the account can't store.
  return JSON.parse(JSON.stringify({ program, week: week && { start: week.start, count: week.count, name: week.name } }),
    (_key, v: unknown) => (typeof v === "string" ? v.replace(/\0|\p{Cs}/gu, "") : v)) as Plan;
}

async function ask(h: AccountHandle, body: object | null, fetchImpl?: typeof fetch): Promise<{ status: number; plan: AccountPlan | null }> {
  const init: RequestInit = body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" };
  const res = await accountFetch(h, ENDPOINT, init, { budget: "commit", fetchImpl });
  if (!res.ok) return { status: res.status, plan: null };
  const { plan } = await accountJson<{ plan: AccountPlan | null }>(h, res);
  return { status: 200, plan };
}

const put = (h: AccountHandle, key: string, value: string | null): boolean => {
  if (value !== null) return writeAccountItem(h, key, value);
  removeAccountItem(h, key); return readAccountItem(h, key) === null;
};
const keep = (h: AccountHandle, rev: number, raw: Raw) => { writeAccountItem(h, SAVED_KEY, JSON.stringify({ rev, ...raw })); };
/** Both items or neither: a week and a program that don't belong together would be worse than the older plan. */
function take(h: AccountHandle, plan: AccountPlan, mine: Raw): Raw {
  const next: Raw = { program: plan.program && JSON.stringify(plan.program), week: plan.week && JSON.stringify(plan.week) };
  if (!planOf(next) || !put(h, SCHEDULE_KEY, next.week)) return mine;
  if (!put(h, PROGRAM_DOC_KEY, next.program)) { put(h, SCHEDULE_KEY, mine.week); return mine; }
  keep(h, plan.rev, next);
  for (const event of [SCHEDULE_CHANGED, PROGRAM_CHANGED]) window.dispatchEvent(new Event(event));
  return next;
}

/** Two different plans: does the one on this phone stay? */
function phoneWins(held: AccountPlan, mine: Raw, sent: Plan, saved: Saved | null): boolean {
  if (saved && held.rev <= saved.rev) return true;
  // Both changed: the plan that was made later stays. When they were made at the same time, it is the person's last change on this phone.
  return (!saved || !sameRaw(mine, saved)) && madeAt(held) <= madeAt(sent, saved && planOf(saved));
}

/** Gives back what this phone held when there was nothing left to do. */
async function settle(h: AccountHandle, fetchImpl?: typeof fetch): Promise<Raw> {
  for (let tries = 0; ; tries += 1) {
    const { status, plan: held } = await ask(h, null, fetchImpl);
    // Read after the answer: the person can change the plan while the request runs.
    const mine = here(h), sent = planOf(mine), saved = readSaved(h);
    if (status !== 200 || !sent || (!held && !mine.program && !mine.week)) return mine;
    if (held?.unreadable) {
      // A newer release wrote it. It stays until the person changes the plan on this phone.
      if (!saved || sameRaw(mine, saved)) return mine;
    } else if (held) {
      if (text(held) === text(sent)) { keep(h, held.rev, mine); return mine; }
      if (!phoneWins(held, mine, sent, saved)) return take(h, held, mine);
    }
    const answer = await ask(h, { baseRev: held?.rev ?? 0, ...sent }, fetchImpl);
    if (answer.plan) keep(h, answer.plan.rev, mine);
    // 409: another phone was faster, so look again, once.
    if (answer.status !== 409 || tries > 0) return mine;
  }
}

let last = { epoch: -1, at: 0, raw: "" };
export async function syncTrainingPlan(h: AccountHandle, { fetchImpl, now = Date.now }: { fetchImpl?: typeof fetch; now?: () => number } = {}): Promise<void> {
  if (last.epoch === h.epoch && last.raw === JSON.stringify(here(h)) && now() - last.at < CHECK_MS) return;
  const raw = JSON.stringify(await settle(h, fetchImpl));
  last = { epoch: h.epoch, at: now(), raw };
}
