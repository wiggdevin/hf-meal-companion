// @vitest-environment jsdom
// PR #248 r1 & JG-001: markFood captures account at tap and enforces Avoid/rule gate.
import { beforeEach, describe, expect, it, vi } from "vitest";
const prefs = vi.hoisted(() => ({ current: vi.fn(async (_r: string, _h?: unknown): Promise<null> => null),
  set: vi.fn(async (_n: string, _s: unknown, _o?: unknown) => null),
  membership: vi.fn((_u: string, _n: string): { status: string } | undefined => undefined), nextIntent: 0 }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/prefs-client", () => ({
  currentPrefStatus: (r: string, h?: unknown) => prefs.current(r, h),
  setFoodMembership: (n: string, s: unknown, o?: unknown) => prefs.set(n, s, o),
  reserveFoodMembershipIntent: () => ({ id: ++prefs.nextIntent }),
  raiseFoodMembershipIntent: (intent: unknown) => intent,
  readFoodMembership: (u: string, n: string) => prefs.membership(u, n),
  readServerMembershipRev: async () => null,
  isLatestFoodMembershipIntent: (intent: { id: number }) => intent.id === prefs.nextIntent }));

import { STAMP } from "./fixtures/rules-stamp";
import { markFood } from "@/components/CoachChat";
import { applyFoodListMark } from "@/lib/coach/apply-prefs";
import { FavorNeedsConfirm } from "@/lib/coach/avoid-now";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultStore, getFoods, saveStore } from "@/lib/store";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const REF = { foodRefId: "ref-1", revisionId: "1", name: "Oats", blocked: false };
const OATS = { id: "f-oats", name: "Oats", status: "neutral" } as const;
const seed = (u: string) => { unbindAccount(); bindAccount(u); const s = defaultStore(); saveStore({ ...s, foods: { ...s.foods, [OATS.id]: { ...OATS } as never } }); };
const statusOf = (u: string) => { const r = localStorage.getItem(`smc:u:${u}:store`); return r ? JSON.parse(r).foods[OATS.id]?.status : undefined; };
beforeEach(() => {
  localStorage.clear(); prefs.current.mockReset().mockResolvedValue(null); prefs.set.mockReset().mockResolvedValue(null);
  prefs.membership.mockReset().mockReturnValue(undefined); prefs.nextIntent = 0; seed(B); seed(A);
});

describe("markFood across switch & race", () => {
  it("isolates switched accounts during read/save and marks for tapping account", async () => {
    prefs.current.mockImplementation(async () => { bindAccount(B); return null; });
    await markFood(REF, "eats", STAMP).catch(() => {}); expect(prefs.set).not.toHaveBeenCalled(); expect(statusOf(B)).toBe("neutral");

    seed(A); prefs.current.mockResolvedValue(null);
    prefs.set.mockImplementation(async () => { bindAccount(B); return null; });
    await markFood(REF, "eats", STAMP).catch(() => {});
    expect(prefs.set).toHaveBeenCalledWith("Oats", "eats", expect.objectContaining({ account: expect.objectContaining({ userId: A }) }));
    expect(statusOf(B)).toBe("neutral");

    seed(A); prefs.set.mockResolvedValue(null);
    await markFood(REF, "avoid"); expect(getFoods()[OATS.id]?.status).toBe("avoid");
  });

  it("keeps the later choice across out-of-order status reads (markFood & applyFoodListMark)", async () => {
    let release!: () => void;
    prefs.current.mockImplementationOnce(() => new Promise<null>((r) => { release = () => r(null); })).mockResolvedValue(null);
    const earlier = markFood(REF, "eats", STAMP); await markFood(REF, "avoid"); release(); await earlier;
    expect(prefs.set.mock.calls.map((c) => c[1])).toEqual(["avoid"]); expect(getFoods()[OATS.id]?.status).toBe("avoid");

    prefs.set.mockClear(); prefs.current.mockImplementationOnce(() => new Promise<null>((r) => { release = () => r(null); })).mockResolvedValue(null);
    const act = (kind: "add_to_eats" | "add_to_avoid") => ({ kind, actionId: kind, flagged: [], name: OATS.name,
      foodRefId: REF.foodRefId, catalogFoodRevisionId: 1, kcalPer100g: 10, proteinPer100g: 1, carbsPer100g: 1, fatPer100g: 0,
      verdict: "allowed" }) as Parameters<typeof applyFoodListMark>[0];
    const e2 = applyFoodListMark(act("add_to_eats")); const later = await applyFoodListMark(act("add_to_avoid")); release();
    expect([later.status, (await e2).status]).toEqual(["applied", "failed"]);
    expect(prefs.set.mock.calls.map((c) => c[1])).toEqual(["avoid"]); expect(getFoods()[OATS.id]?.status).toBe("avoid");
  });
});

describe("markFood Avoid/rule gate (JG-001)", () => {
  it("refuses blocked, remote/local/family Avoid on Favor, and allows one-tap Avoid", async () => {
    await expect(markFood({ ...REF, blocked: true }, "eats", STAMP)).rejects.toThrow("goes against your food rules");
    expect(prefs.set).not.toHaveBeenCalled(); expect(statusOf(A)).toBe("neutral");
    prefs.current.mockResolvedValue({ status: "avoid" } as never);
    await expect(markFood(REF, "eats", STAMP)).rejects.toBeInstanceOf(FavorNeedsConfirm);
    prefs.current.mockResolvedValue(null); prefs.membership.mockReturnValue({ status: "avoid" });
    await expect(markFood(REF, "eats", STAMP)).rejects.toBeInstanceOf(FavorNeedsConfirm);
    prefs.membership.mockReturnValue(undefined);
    const s = defaultStore(); saveStore({ ...s, foods: { ...s.foods, "f-rice": { id: "f-rice", name: "Rice, white", status: "avoid" } as never } });
    await expect(markFood({ ...REF, name: "Rice, brown, cooked" }, "eats", STAMP)).rejects.toBeInstanceOf(FavorNeedsConfirm);
    expect(prefs.set).not.toHaveBeenCalled();
    await markFood({ ...REF, blocked: true }, "avoid");
    expect(prefs.set).toHaveBeenCalledWith("Oats", "avoid", expect.anything());
  });
});
