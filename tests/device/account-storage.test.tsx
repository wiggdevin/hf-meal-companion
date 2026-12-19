// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RecipeDetails from "@/components/RecipeDetails";
import { cachedCoachThread, rememberCoachThread } from "@/components/coach/coach-resume";
import { readStoredTasteChips, writeStoredTasteChips } from "@/components/coach/taste-chips-storage";
import { addPendingScan, readPendingScans } from "@/lib/barcode/scan-cache";
import { loadDraft, saveDraft } from "@/lib/capture/drafts";
import type { ProposeResponse } from "@/lib/capture/types";
import { readCache, writeCache } from "@/lib/coach-client";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import {
  DEVICE_KEYS, listAccountKeys, readAccountItem, removeAccountItem, writeAccountItem,
} from "@/lib/device/account-storage";
import { touchAccount } from "@/lib/device/forget";
import { fetchExpenditure } from "@/lib/estimator-client";
import { readFoodMembership, readPrefRefCache } from "@/lib/foods/prefs-client";
import { fetchDaily } from "@/lib/health-client";
import { dismissOnboardingInvite, readOnboardingInviteDismissedAt } from "@/lib/profile/onboarding-state";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { defaultStore, loadStore, resetStoreCache, saveStore, saveStoreFor } from "@/lib/store";
import { closeAllAccountDbs, openAccountDb, putMeta, putRow } from "@/lib/sync/idb";
import { restoreCachedPlanDays } from "@/lib/sync/plan-cache";
import { A, B, DATE, clientFiles, deferred, readClient, resetBrowserStorage } from "./_harness";

const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
const nutrition = { kcal: known(100), protein: known(10), carbs: known(5), fat: known(3) };
const ing = (seq: number, name: string) => ({ seq, name, foodRefId: `f${seq}`, catalogFoodRevisionId: seq,
  quantity: 100, unit: "g", grams: 100, state: "raw", required: true, purchaseGrams: 100,
  purchaseConversionStatus: "known", allergenEvidence: {}, nutrition });
const recipe = {
  sourceKind: "shared", recipeId: "r1", revisionId: "shared-rev-1", publicationState: "published", withdrawalReason: null,
  name: "Chicken skillet", cuisine: "American", dishTags: [], activeMinutes: 20, totalMinutes: 25, effort: "standard",
  servings: 3, yieldGrams: null, yieldStatus: "unknown", minServingFraction: 0.5, maxServingFraction: 2,
  ingredients: ["Carrots", "Olive oil", "Chicken"].map((n, i) => ing(i + 1, n)), steps: [{ seq: 1, text: "Cook." }],
  nutritionPerServing: { kcal: known(508), protein: known(51), carbs: known(44), fat: known(13) },
  source: { author: "HF kitchen", sourceUrl: null, rightsKind: "original", rightsRecord: "o", sourceRevision: "1", kitchenTested: true },
  eligibility: { status: "eligible", reasons: [] },
} as unknown as RecipeCandidate;
const boxes = () => within(screen.getByRole("region", { name: "Ingredients" })).getAllByRole("checkbox") as HTMLInputElement[];
const keysOf = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k): k is string => !!k);
const switchTo = (id: string) => { cleanup(); unbindAccount(); resetStoreCache(); return bindAccount(id); };
const ls = (k: string) => localStorage.getItem(k);

beforeEach(async () => { cleanup(); await closeAllAccountDbs(); unbindAccount(); resetStoreCache(); resetBrowserStorage(true); });
afterEach(cleanup);

describe("account storage and raw DB reads", () => {
  it("namespaces items, refuses stale writes, isolates coach transcripts and store caches", () => {
    saveStore(defaultStore()); expect(Object.keys(localStorage)).toEqual([]);
    const a = bindAccount(A);
    writeAccountItem(a, "expenditure", "1");
    expect(listAccountKeys(A)).toEqual([`smc:u:${A}:expenditure`]);
    writeCache(a, "t1", { messages: [{ role: "user", text: "A secret" } as never], actions: [] });
    saveStore({ ...defaultStore(), days: { [DATE]: { eaten: { "meal-1": "x" } } } as never });
    const b = bindAccount(B);
    expect(readAccountItem(b, "expenditure")).toBeNull();
    removeAccountItem(b, "expenditure");
    expect(ls(`smc:u:${A}:expenditure`)).toBe("1");
    expect(() => writeAccountItem(a, "x", "1")).toThrow(AccountChanged);
    expect([ls(`smc:u:${A}:x`), readCache(b, "t1").messages, loadStore().days]).toEqual([null, [], {}]);
    expect(ls(`smc:u:${A}:store`)).not.toBeNull();
    expect(() => saveStoreFor(a, defaultStore())).toThrow(AccountChanged);
    expect(ls(`smc:u:${B}:store`)).toBeNull();
    unbindAccount(); bindAccount(A); expect(Object.keys(loadStore().days)).toEqual([DATE]);
  });

  it.each([
    ["health_daily", (a: ReturnType<typeof bindAccount>, f: typeof fetch) =>
      fetchDaily(a, "2026-09-20", DATE, { fetchImpl: f }), { days: [{ date: DATE, steps: 1234 }] }],
    ["expenditure", (a: ReturnType<typeof bindAccount>, f: typeof fetch) => fetchExpenditure(a, f), { value: 2100 }],
  ] as const)("drops a late %s response arriving after B binds", async (key, run, body) => {
    const [wait, a, fetchImpl] = [deferred<Response>(), bindAccount(A), vi.fn(() => wait.promise)];
    const pending = run(a, fetchImpl as never);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    const b = bindAccount(B); wait.resolve(new Response(JSON.stringify(body), { status: 200 }));
    await expect(pending).rejects.toBeInstanceOf(AccountChanged);
    expect([readAccountItem(b, key), ls(`smc:u:${A}:${key}`)]).toEqual([null, null]);
  });

  it("ensures raw account-db readers check the handle and drop reads after switch", async () => {
    const offenders = clientFiles().filter((f) => f !== "lib/sync/idb.ts").filter((f) => {
      const src = readClient(f); return src.includes("openAccountDb(") && !/assertCurrent\(|isCurrent/.test(src);
    });
    expect(offenders).toEqual([]);
    const a = bindAccount(A);
    await putRow(a, "plan_days", DATE, { local_date: DATE, user_id: A, rev: 1, floor_day: true,
      swaps: {}, slot_notes: {}, item_overrides: {}, day_type_override: null });
    await openAccountDb(a);
    const pending = restoreCachedPlanDays(a); bindAccount(B);
    await expect(pending.catch(() => 0)).resolves.toBe(0);
    expect([Object.keys(loadStore().days), ls(`smc:u:${B}:store`)]).toEqual([[], null]);
  });
});

describe("two accounts on one tab (W056)", () => {
  it("keeps shared recipe ticks scoped to the account that ticked them", () => {
    bindAccount(A); render(<RecipeDetails recipe={recipe} />);
    fireEvent.click(boxes()[0]); fireEvent.click(boxes()[2]);
    expect(boxes().map((b) => b.checked)).toEqual([true, false, true]);
    switchTo(B); render(<RecipeDetails recipe={recipe} />);
    expect(boxes().map((b) => b.checked)).toEqual([false, false, false]);
    switchTo(A); render(<RecipeDetails recipe={recipe} />);
    expect(boxes().map((b) => b.checked)).toEqual([true, false, true]);
  });

  it("scopes every key A writes to A or device-level, and B reads none", async () => {
    const a = bindAccount(A); touchAccount(A);
    saveStore({ ...defaultStore(), days: { "2026-10-11": { date: "2026-10-11", eaten: {}, swaps: {}, extras: [] } } } as never);
    saveDraft({ draftId: "d1", items: [] } as unknown as ProposeResponse);
    addPendingScan("00012345678905");
    dismissOnboardingInvite(new Date("2026-10-11T00:00:00Z"));
    writeStoredTasteChips(a, "p1", { actionId: "x", dislikes: ["f:okra"], cuisines: [], status: "applied" });
    rememberCoachThread(A, "thread-a"); await putMeta(a, "probe", { owner: A });
    render(<RecipeDetails recipe={recipe} />); fireEvent.click(boxes()[1]);
    const deviceLevel = (k: string) => DEVICE_KEYS.includes(k) || k.startsWith("smc:device:");
    const [local, session] = [keysOf(localStorage), keysOf(sessionStorage)];
    expect(local.length).toBeGreaterThan(5); expect(session.length).toBeGreaterThan(0);
    expect([...local, ...session].filter((k) => !k.includes(A) && !deviceLevel(k))).toEqual([]);
    expect(JSON.parse(ls("smc:device:accounts") ?? "[]")).toEqual([{ userId: A, lastUsedAt: expect.any(Number) }]);
    expect((await indexedDB.databases()).map((d) => d.name).filter((n) => !n?.includes(A))).toEqual([]);
    const b = switchTo(B);
    expect([loadStore().days, loadDraft("d1"), readPendingScans(), readOnboardingInviteDismissedAt(),
      readStoredTasteChips(b, "p1"), cachedCoachThread(B), readPrefRefCache(B), readFoodMembership(B, "okra")])
      .toEqual([{}, null, [], null, null, null, {}, undefined]);
    render(<RecipeDetails recipe={recipe} />); expect(boxes().some((box) => box.checked)).toBe(false);
  });
});
