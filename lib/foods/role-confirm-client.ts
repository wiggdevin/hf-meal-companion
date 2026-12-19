"use client";
/** Explicit confirmation client for coach-proposed food macro roles (`POST /api/foods/role/confirm`). */
import { accountFetch, accountHandle, accountJson, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { normalizeFoodName } from "@/lib/foods/normalize";
import { currentPrefStatus } from "@/lib/foods/prefs-client";
import { syncOnce } from "@/lib/sync/client";
import { allOps, type OutboxOp } from "@/lib/sync/idb";
import type { CoachAction } from "@/lib/coach/actions";
import { formatUserError } from "@/lib/errors/user-message";

export type StoredRole = "protein" | "carb" | "fat";
export type RoleConfirmOffer = { foodRefId: string; name: string; proposedRole: StoredRole; currentRole: StoredRole | null; reason: string | null };
export type FreshFoodRole = { status: "eats" | "avoid"; role: StoredRole | null } | null;
export type RoleConfirmResult =
  | { status: "saved" | "unchanged"; role: StoredRole }
  | { status: "changed"; fresh: FreshFoodRole }
  | { status: "not_synced"; fresh: FreshFoodRole }
  | { status: "not_member"; code: "no_preference" | "membership_required"; fresh: FreshFoodRole };
export type RoleConfirmDeps = {
  account?: AccountHandle; fetchImpl?: typeof fetch; sync?: (h: AccountHandle) => Promise<unknown>;
  readOps?: (h: AccountHandle) => Promise<OutboxOp[]>; readFresh?: (foodRefId: string, h: AccountHandle) => Promise<FreshFoodRole>;
};

const ROLES = new Set<string>(["protein", "carb", "fat"]);
const isRole = (v: unknown): v is StoredRole => typeof v === "string" && ROLES.has(v);

export function roleConfirmOffer(action: CoachAction): RoleConfirmOffer | null {
  if ((action.kind !== "add_to_eats" && action.kind !== "add_to_avoid") || !action.roleAdvice) return null;
  const a = action.roleAdvice;
  if (a.requiresConfirmation !== true || !isRole(a.proposedRole) || a.foodRefId !== action.foodRefId) return null;
  return { foodRefId: a.foodRefId, name: action.name, proposedRole: a.proposedRole, currentRole: isRole(a.currentRole) ? a.currentRole : null, reason: a.reason ?? null };
}
const membershipQueued = (ops: readonly OutboxOp[], nameNorm: string, foodRefId: string) =>
  ops.some((op) => op.entity === "user_food_prefs" ? op.entity_id === foodRefId
    : op.entity === "food_membership" && (op.payload as { name_norm?: unknown } | null)?.name_norm === nameNorm);

export async function waitForMembershipSync(h: AccountHandle, name: string, foodRefId: string, deps: RoleConfirmDeps = {}): Promise<boolean> {
  const sync = deps.sync ?? ((handle: AccountHandle) => syncOnce(handle)), readOps = deps.readOps ?? allOps, nameNorm = normalizeFoodName(name);
  try {
    const queued = async () => membershipQueued(await readOps(h), nameNorm, foodRefId);
    if (!await queued()) return true;
    await sync(h);
    if (await queued()) await sync(h);
    return !await queued();
  } catch { return false; }
}
const defaultFresh = async (foodRefId: string, h: AccountHandle): Promise<FreshFoodRole> => {
  const pref = await currentPrefStatus(foodRefId, h);
  return pref ? { status: pref.status, role: isRole(pref.role) ? pref.role : null } : null;
};

export async function confirmFoodRole(offer: Pick<RoleConfirmOffer, "foodRefId" | "name" | "proposedRole" | "currentRole">, deps: RoleConfirmDeps = {}): Promise<RoleConfirmResult> {
  const h = deps.account ?? accountHandle(), sync = deps.sync ?? ((handle: AccountHandle) => syncOnce(handle));
  const reread = async (pull: boolean): Promise<FreshFoodRole> => {
    if (pull) { try { await sync(h); } catch (e) { rethrowAccountChanged(e); } }
    assertCurrent(h);
    const fresh = await (deps.readFresh ?? defaultFresh)(offer.foodRefId, h);
    assertCurrent(h);
    return fresh;
  };
  if (!await waitForMembershipSync(h, offer.name, offer.foodRefId, deps)) { assertCurrent(h); return { status: "not_synced", fresh: await reread(false) }; }
  assertCurrent(h);
  const res = await accountFetch(h, "/api/foods/role/confirm", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ foodRefId: offer.foodRefId, proposedRole: offer.proposedRole, currentRole: offer.currentRole, requiresConfirmation: true }),
  }, { budget: "prefs", ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) });
  type Body = { status?: unknown; role?: unknown; error?: unknown };
  const body = await accountJson<Body>(h, res).catch((e: unknown): Body => { rethrowAccountChanged(e); return {}; });
  if (res.ok) {
    if ((body.status !== "persisted" && body.status !== "unchanged") || !isRole(body.role)) throw new Error("The food group answer was malformed.");
    void Promise.resolve().then(() => sync(h)).catch(() => undefined);
    return { status: body.status === "persisted" ? "saved" : "unchanged", role: body.role };
  }
  if (res.status === 404) return { status: "not_member", code: "no_preference", fresh: await reread(true) };
  if (res.status === 409 && body.error === "membership_required") return { status: "not_member", code: "membership_required", fresh: await reread(true) };
  if (res.status === 409 && body.error === "role_changed") return { status: "changed", fresh: await reread(true) };
  throw new Error(formatUserError({ status: res.status, code: typeof body.error === "string" ? body.error : null, retryAfterHeader: res.headers.get("retry-after"), fallback: "Could not save the food group. Try again." }));
}
