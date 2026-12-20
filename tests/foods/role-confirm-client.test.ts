import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { confirmFoodRole, roleConfirmOffer, waitForMembershipSync, type RoleConfirmDeps } from "@/lib/foods/role-confirm-client";
import type { OutboxOp } from "@/lib/sync/idb";
import { sentRequest } from "./_client_helpers";

const REF = "3f1b1a2c-0000-4000-8000-0000000000f1";
const OFFER = { foodRefId: REF, name: "Tahini", proposedRole: "fat" as const, currentRole: null };
const FRESH = { status: "eats" as const, role: "carb" as const };
const op = (name_norm: string) => ({ op_id: "op-1", entity: "food_membership", entity_id: "m-1", kind: "update",
  base_rev: null, payload: { name_norm, status: "eats" }, client_ts: "2026-10-05T00:00:00Z", user_id: "user-a",
}) as unknown as OutboxOp;
let h: AccountHandle; let fetchImpl: ReturnType<typeof vi.fn>; let deps: RoleConfirmDeps;
beforeEach(() => {
  h = bindAccount("user-a"); fetchImpl = vi.fn();
  deps = { account: h, fetchImpl: fetchImpl as unknown as typeof fetch,
    sync: vi.fn(async () => undefined), readOps: vi.fn(async () => []), readFresh: vi.fn(async () => FRESH) };
});
afterEach(() => { unbindAccount(); });

describe("confirmFoodRole", () => {
  it("posts confirmation and maps persisted, unchanged, 409, and 404 responses", async () => {
    fetchImpl.mockResolvedValueOnce(Response.json({ status: "persisted", role: "fat" }));
    await expect(confirmFoodRole(OFFER, deps)).resolves.toEqual({ status: "saved", role: "fat" });
    const req = sentRequest(fetchImpl as unknown as typeof fetch);
    expect([req.url, req.init.method, req.headers.get("x-smc-account"), req.body]).toEqual([
      "/api/foods/role/confirm", "POST", "user-a",
      { foodRefId: REF, proposedRole: "fat", currentRole: null, requiresConfirmation: true },
    ]);
    for (const [status, body, fresh, expected, syncHit, readHit] of [
      [200, { status: "unchanged", role: "fat" }, FRESH, { status: "unchanged", role: "fat" }, false, false],
      [409, { error: "role_changed", message: "changed" }, FRESH, { status: "changed", fresh: FRESH }, true, true],
      [409, { error: "membership_required", message: "Add it first." }, null,
        { status: "not_member", code: "membership_required", fresh: null }, true, true],
      [404, { error: "not_found" }, null, { status: "not_member", code: "no_preference", fresh: null }, false, true],
    ] as const) {
      deps.sync = vi.fn(async () => undefined); deps.readFresh = vi.fn(async () => fresh);
      fetchImpl.mockResolvedValueOnce(Response.json(body, { status }));
      await expect(confirmFoodRole(OFFER, deps)).resolves.toEqual(expected);
      if (syncHit) expect(deps.sync).toHaveBeenCalledWith(h);
      if (readHit) expect(deps.readFresh).toHaveBeenCalledWith(REF, h);
    }
  });

  it("handles account switches, errors, queued membership sync, and roleConfirmOffer", async () => {
    const res = Response.json({ status: "persisted", role: "fat" }); const json = res.json.bind(res);
    res.json = async () => { const b = await json(); bindAccount("user-b"); return b; };
    fetchImpl.mockResolvedValueOnce(res);
    await expect(confirmFoodRole(OFFER, deps)).rejects.toBeInstanceOf(AccountChanged);
    deps.account = bindAccount("user-a");
    fetchImpl.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(confirmFoodRole(OFFER, deps)).rejects.toThrow("Failed to fetch");
    fetchImpl.mockResolvedValueOnce(Response.json({ error: "internal" }, { status: 500 }));
    await expect(confirmFoodRole(OFFER, deps)).rejects.toThrow(/temporarily unavailable/i);

    const order: string[] = []; let queued = true;
    deps.readOps = vi.fn(async () => (queued ? [op("tahini")] : []));
    deps.sync = vi.fn(async () => { order.push("sync"); queued = false; });
    fetchImpl.mockImplementationOnce(async () => { order.push("post"); return Response.json({ status: "persisted", role: "fat" }); });
    expect([await confirmFoodRole(OFFER, deps), order.slice(0, 2)]).toEqual([{ status: "saved", role: "fat" }, ["sync", "post"]]);
    fetchImpl.mockClear(); deps.sync = vi.fn(async () => undefined); deps.readOps = vi.fn(async () => [op("tahini")]);
    expect([await confirmFoodRole(OFFER, deps), vi.mocked(deps.sync).mock.calls.length, fetchImpl.mock.calls.length])
      .toEqual([{ status: "not_synced", fresh: FRESH }, 2, 0]);
    deps.readOps = vi.fn(async () => [op("banana")]); deps.sync = vi.fn(async () => undefined);
    expect([await waitForMembershipSync(h, "Tahini", REF, deps), vi.mocked(deps.sync).mock.calls.length]).toEqual([true, 0]);
    deps.readOps = vi.fn(async () => [op("tahini")]); deps.sync = vi.fn(async () => { throw new Error("offline"); });
    await expect(waitForMembershipSync(h, "Tahini", REF, deps)).resolves.toBe(false);

    const base = { kind: "add_to_eats", actionId: "a-1", flagged: [], name: "Tahini", foodRefId: REF,
      roleAdvice: { foodRefId: REF, suggestedRole: "fat_source", proposedRole: "fat", currentRole: null,
        reason: "Fat source.", confidence: 0.9, requiresConfirmation: true } };
    const offer = (p: Record<string, unknown>) =>
      roleConfirmOffer({ ...base, roleAdvice: { ...base.roleAdvice, ...p } } as unknown as CoachAction);
    expect(offer({})).toMatchObject({ proposedRole: "fat", currentRole: null, name: "Tahini" });
    expect([offer({ requiresConfirmation: false }), offer({ proposedRole: null }),
      roleConfirmOffer({ ...base, kind: "remove_from_eats" } as unknown as CoachAction)]).toEqual([null, null, null]);
  });
});
