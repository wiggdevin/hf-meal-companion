/** Client half of the D11 freshness check (`GET /api/foods/rules-version`). */
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { noteRulesToken } from "@/lib/foods/rules-epoch";
import { freshness, parseRulesToken, sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";

export type RulesState = { token: RulesToken; world: "open" | "closed" | null; ruleBoundaryAt?: number | null };
export type Admission = Readonly<{ token: RulesToken | null }>;
export type FreshAdmissionDeps<T extends Admission> = {
  readToken: () => Promise<RulesToken | null>; refetch: () => Promise<T>;
};

export async function readRulesState(account: AccountHandle): Promise<RulesState | null> {
  try {
    const res = await accountFetch(account, "/api/foods/rules-version", { cache: "no-store" }, { budget: "prefs" });
    if (!res.ok) return null;
    const raw = await accountJson<unknown>(account, res);
    const token = parseRulesToken(raw);
    if (!token) return null;
    noteRulesToken(token, account.userId);
    const world = (raw as { world?: unknown }).world;
    const boundary = (raw as { ruleBoundaryAt?: unknown }).ruleBoundaryAt;
    const at = typeof boundary === "string" ? Date.parse(boundary) : NaN;
    return {
      token, world: world === "open" || world === "closed" ? world : null,
      ...(boundary === null ? { ruleBoundaryAt: null } : Number.isFinite(at) ? { ruleBoundaryAt: at } : {}),
    };
  } catch { return null; }
}

export async function freshAdmission<T extends Admission>(held: T | null, deps: FreshAdmissionDeps<T>): Promise<T | null> {
  const current = await deps.readToken();
  if (held && freshness(held.token, current).fresh) return held;
  if (current === null) return null;
  let next: T;
  try { next = await deps.refetch(); } catch { return null; }
  if (sameRulesToken(next.token, current)) return next;
  const after = await deps.readToken();
  return after !== null && sameRulesToken(next.token, after) ? next : null;
}
