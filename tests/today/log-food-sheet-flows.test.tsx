// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { unbindAccount, type AccountHandle } from "@/lib/device/account";
import { scanRulesStamp } from "@/lib/barcode/client";
import { getFoodDetail } from "@/lib/catalog-client";
import { dbFood, searchFoods } from "@/lib/food-db";
import { noteFoodRulesChanged } from "@/lib/foods/rules-epoch";
import type { Food } from "@/lib/foods";
import type { LogCommitRequest } from "@/lib/log/contract";
import { mealCard } from "@/lib/log/meal-card";
import { readPending } from "@/lib/log/pending";
import { forgetLoggedEntry } from "@/lib/log-commit-client";
import { resetFoodRefCache, type FoodRefFailureReason } from "@/lib/log-client";
import { addExtra, getDay } from "@/lib/store";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { BREAD_REVISION, box, btn, btns, CATALOG_REF, click, deferred, fbtn, ftxt, makeFood, MINTED_REF, qtxt, txt } from "./_fixtures";

const CHICKEN_ID = searchFoods("chicken breast roasted").find((h) => h.source === "db")!.id;
const spies = vi.hoisted(() => ({
  commit: vi.fn(), adopt: vi.fn(), reconciled: [] as LoggedFood[],
  refHold: false, refResolve: null as null | ((v: string | null) => void), refReason: null as null | "signed_out" | "rpc_error",
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => { throw new Error("the server must not be asked about a local entry"); } }));
vi.mock("@/components/FavoritesStrip", () => ({
  default: ({ onPick }: { onPick: (row: unknown) => void }) => <>
    <button type="button" onClick={() => onPick({ kind: "meal", id: "m1", name: "Taco night", sort: 1 })}>Taco night</button>
    <button type="button" onClick={() => onPick({ kind: "food", id: "f1", name: "Skyr", sort: 2 })}>Skyr</button>
    <button type="button" onClick={() => onPick({ kind: "food", id: "f2", name: "Bread", sort: 3, catalogFoodId: 7, revisionId: 910 })}>Star bread</button>
  </>,
}));
vi.mock("@/components/Sheet", () => ({
  default: ({ children, footer, title, subtitle }: { children: React.ReactNode; footer: React.ReactNode; title: string; subtitle?: string }) => <div><h1>{title}</h1><p>{subtitle}</p>{children}{footer}</div>,
  Pill: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => <button type="button" onClick={onClick}>{children}</button>,
}));
vi.mock("@/components/CatalogSearch", () => {
  const row = { brand: null, sourceTile: "USDA", prefStatus: null, qualityFlags: [], offPlan: [], score: 1 };
  return { default: ({ onPick }: { onPick: (row: unknown) => void }) => <>
    <button type="button" onClick={() => onPick({ ...row, key: "c7", catalogFoodId: 7, revisionId: 910, description: "Bread", offline: false })}>Catalog bread</button>
    <button type="button" onClick={() => onPick({ ...row, key: "c8", catalogFoodId: 7, revisionId: 910, description: "Bread", offline: false, unverified: true })}>Unverified bread</button>
    <button type="button" onClick={() => onPick({ ...row, key: "c9", catalogFoodId: 7, revisionId: 910, description: "Bread", offline: false, offPlan: ["dairy"] })}>Blocked bread</button>
    <button type="button" onClick={() => onPick({
      ...row, key: "b", catalogFoodId: null, revisionId: null, description: "Chicken",
      offline: true, offlineFoodId: CHICKEN_ID, offlineSource: "db",
    })}>Offline chicken</button>
    <button type="button" onClick={() => onPick({
      ...row, key: "m", catalogFoodId: null, revisionId: null, description: "Oats",
      offline: true, offlineFoodId: "oats-own", offlineSource: "mine",
    })}>Own oats</button>
  </> };
});
vi.mock("@/lib/catalog-client", async (o) => ({
  ...(await o<typeof import("@/lib/catalog-client")>()),
  getFoodDetail: vi.fn(async () => ({ kind: "cached", revision: BREAD_REVISION })),
}));
vi.mock("@/lib/log-client", async (o) => ({
  ...(await o<typeof import("@/lib/log-client")>()),
  resolveFoodRef: vi.fn((_id: number, onFail?: (r: FoodRefFailureReason) => void) =>
    spies.refHold ? new Promise<string | null>((res) => { spies.refResolve = (v) => { if (v === null && spies.refReason) onFail?.(spies.refReason); res(v); }; })
      : Promise.resolve(CATALOG_REF)),
}));
vi.mock("@/lib/log-commit-client", async (o) => ({
  ...(await o<typeof import("@/lib/log-commit-client")>()), commitLogEntry: spies.commit,
  committedEntry: (_d: string, fb: LoggedFood) => { const c = { ...fb }; spies.reconciled.push(c); return c; },
}));
vi.mock("@/lib/foods/adopt-client", async (o) => ({ ...(await o<typeof import("@/lib/foods/adopt-client")>()), adoptUserFood: spies.adopt }));

const OATS = makeFood("oats-own", "carb", { protein: 0.7, carbs: 3.4, fat: 0.4 }, { name: "Oatmeal, cooked", updatedAt: "2026-11-01T00:00:00.000Z" });
const STEW = makeFood("stew-own", "protein", { protein: 20, carbs: 15, fat: 8 }, { name: "Grandma stew", unit: "cup", updatedAt: "2026-11-01T00:00:00.000Z" });
const MINE: Record<string, Food> = { [OATS.id]: OATS, [STEW.id]: STEW }, CHICKEN_NAME = dbFood(CHICKEN_ID)!.name;
let h: AccountHandle, savedFlag: string | undefined;

const sheet = async (mode: "food" | "meal" = "food", at?: Date, mine: Record<string, Food> = MINE) => {
  const { default: LogFoodSheet } = await import("@/components/LogFoodSheet");
  const onAdd = vi.fn();
  const { container } = render(<LogFoodSheet mode={mode} mine={mine} slot="meal-1" onAdd={onAdd} at={at}
    onSomethingElse={() => {}} onClose={() => {}} onCapture={() => {}} />);
  return { onAdd, container };
};
const openFood = (query: string, name: string) => {
  if (screen.queryByRole("button", { name: "Add a food to this meal" })) click("Add a food to this meal");
  fireEvent.change(screen.getByRole("searchbox", { name: "Search foods" }), { target: { value: query } });
  const row = screen.getAllByRole("button").find((b) => b.textContent?.includes(name));
  expect(row, name).toBeTruthy(); fireEvent.click(row!);
};
const addBtn = () => screen.getAllByRole("button").find((b) => /^(Add|Add to meal) · /.test(b.textContent ?? ""))!;
const logItBtn = () => screen.getAllByRole("button").find((b) => /^Log it · /.test(b.textContent ?? ""))! as HTMLButtonElement;
const commitCall = (n = 0) => ({
  req: spies.commit.mock.calls[n][0] as LogCommitRequest,
  opts: spies.commit.mock.calls[n][1] as { optimistic: { date: string; entry: LoggedFood } },
});
const readyBtn = (pattern: RegExp) => waitFor(async () => { const b = await fbtn(pattern); expect(b.disabled).toBe(false); return b; });
const signedOutLog = async (mode: "food" | "meal") => {
  process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1";
  const { onAdd } = await sheet(mode, undefined, {});
  if (mode === "meal") click("Add a food to this meal");
  click("Catalog bread"); const confirm = await readyBtn(mode === "meal" ? /^Add to meal · / : /^Log it · /);
  if (mode === "meal") fireEvent.click(confirm);
  unbindAccount(); fireEvent.click(mode === "meal" ? btn("Log this meal") : confirm);
  await waitFor(() => expect(onAdd).toHaveBeenCalledOnce()); expect(spies.commit).not.toHaveBeenCalled();
  expect(onAdd.mock.calls[0][2]).toBe("Saved on this phone only. It could not reach your account.");
  return onAdd.mock.calls[0][0] as LoggedFood;
};
const undoLocal = async (card: LoggedFood) => {
  h = await resetTestAccount(); addExtra("2026-11-02", card);
  await forgetLoggedEntry("2026-11-02", card.id, h).catch(() => undefined);
  return { onDay: getDay("2026-11-02")?.extras ?? [], owed: (await readPending(h)).filter((r) => r.entryId === card.id) };
};

beforeEach(async () => {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  h = await resetTestAccount(); resetFoodRefCache(); savedFlag = process.env.NEXT_PUBLIC_CATALOG_SEARCH;
  delete process.env.NEXT_PUBLIC_CATALOG_SEARCH;
  spies.reconciled.length = 0; spies.refHold = false; spies.refResolve = null; spies.refReason = null;
  spies.adopt.mockReset().mockImplementation(async () => MINTED_REF);
  spies.commit.mockReset().mockImplementation(async () => ({ status: "queued" }));
});
afterEach(() => {
  cleanup(); vi.clearAllMocks();
  if (savedFlag === undefined) delete process.env.NEXT_PUBLIC_CATALOG_SEARCH; else process.env.NEXT_PUBLIC_CATALOG_SEARCH = savedFlag;
});

describe("LogFoodSheet says what the food rules make of a picked food", () => {
  const CHECK = "Not verified — check the pack", OFF_PLAN = "Off-plan: dairy. Logging it is still the right call.";
  const BOTH = `${OFF_PLAN} ${CHECK}`;
  const detail = (policy: unknown) => ({ kind: "ok", detail: { catalogFoodId: 7, revisionId: 910, description: "Bread", brand: null, source: "fdc_sr_legacy",
    catalogVersion: "v1", per100g: {}, portions: [], policy } }) as never;
  const cached = (policy: unknown, stamp = scanRulesStamp()) => ({ kind: "cached", revision: { ...BREAD_REVISION, policy,
    rules_epoch: stamp.rulesEpoch, membership_epoch: stamp.membershipEpoch, verdict_epoch: stamp.verdictEpoch } }) as never;
  it.each([
    ["a block that is newer than the search row", "Catalog bread", detail({ verdict: "blocked", reason: "allergen:dairy" }), OFF_PLAN],
    ["a food that is not verified", "Catalog bread", detail({ verdict: "unverified" }), CHECK],
    ["a blocked favourite", "Star bread", detail({ verdict: "blocked", reason: "allergen:dairy" }), OFF_PLAN],
    ["a favourite that the last scan blocked, without a signal", "Star bread", cached({ verdict: "blocked", reason: "allergen:dairy" }), BOTH],
    ["a favourite without a signal", "Star bread", cached({ verdict: "allowed" }), CHECK],
    ["a search row that said not verified, without a signal", "Unverified bread", cached(undefined), CHECK],
    ["a block in search that the opened food could not repeat", "Blocked bread", detail({ verdict: "unverified" }), BOTH],
    ["a block in search whose rule is gone when the food opens", "Blocked bread", detail({ verdict: "allowed" }), null],
    ["a search row that said not verified, though the opened food is allowed", "Unverified bread", detail({ verdict: "allowed" }), null],
    ["an allowed search row that the last scan blocked, without a signal", "Catalog bread", cached({ verdict: "blocked", reason: "allergen:dairy" }), OFF_PLAN],
    ["an allowed search row that the last scan left open, without a signal", "Catalog bread", cached({ verdict: "unverified" }), CHECK],
    ["an allowed search row with a scan from before newer rules, without a signal", "Catalog bread",
      cached({ verdict: "allowed" }, { ...scanRulesStamp(), verdictEpoch: 1 }), CHECK],
    ["a blocked search row, without a signal", "Blocked bread", cached({ verdict: "allowed" }), OFF_PLAN],
    ["an allowed search row that the last scan allowed too, without a signal", "Catalog bread", cached({ verdict: "allowed" }), null],
    ["an allowed search row of a food that was never scanned, without a signal", "Catalog bread", cached(undefined), null],
    ["an allowed favourite", "Star bread", detail({ verdict: "allowed" }), null],
    ["an allowed food", "Catalog bread", detail({ verdict: "allowed" }), null],
  ])("%s", async (_name, pick, answer, line) => {
    process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1";
    vi.mocked(getFoodDetail).mockResolvedValueOnce(answer);
    await sheet(); click(pick); fireEvent.click(await readyBtn(/^Log it · /));
    expect([CHECK, OFF_PLAN, BOTH].filter((text) => qtxt(text))).toEqual(line ? [line] : []);
    await waitFor(() => expect(spies.commit).toHaveBeenCalledOnce());
    expect(commitCall().opts.optimistic.entry.flags ?? []).toEqual(line === OFF_PLAN || line === BOTH ? ["dairy"] : []);
  });
});

it("LogFoodSheet keeps a block from search when the food rules change while the food opens", async () => {
  process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1";
  vi.mocked(getFoodDetail).mockImplementationOnce(async () => {
    noteFoodRulesChanged();
    return { kind: "ok", detail: { catalogFoodId: 7, revisionId: 910, description: "Bread", brand: null, source: "fdc_sr_legacy",
      catalogVersion: "v1", per100g: {}, portions: [], policy: { verdict: "allowed" } } } as never;
  });
  await sheet(); click("Blocked bread"); await readyBtn(/^Log it · /);
  expect(txt("Off-plan: dairy. Logging it is still the right call. Not verified — check the pack")).toBeTruthy();
});

describe("LogFoodSheet picks, meals, signed-out local cards, and UI audit copy", () => {
  it("scales hand-typed and default grams with More, allows comma decimal, and rejects partials", async () => {
    process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1";
    await sheet(); click("Catalog bread");
    let g = (await screen.findByRole("textbox", { name: "Grams" })) as HTMLInputElement;
    fireEvent.change(g, { target: { value: "150" } });
    for (let i = 0; i < 4; i += 1) click("More");
    expect(g.value).toBe("300");
    cleanup();
    await sheet(); click("Catalog bread"); g = (await screen.findByRole("textbox", { name: "Grams" })) as HTMLInputElement;
    for (let i = 0; i < 2; i += 1) click("More");
    expect(g.value).toBe("150"); await readyBtn(/^Log it · /); expect(logItBtn().textContent).toContain("150 g");
    for (const bad of ["-", ".", "", "-5", "12a"]) {
      fireEvent.change(g, { target: { value: "150" } }); fireEvent.change(g, { target: { value: bad } });
      expect(logItBtn().disabled, bad).toBe(true);
    }
    fireEvent.change(g, { target: { value: "150,5" } }); expect(logItBtn().textContent).toContain("150.5 g");
    fireEvent.click(logItBtn()); await waitFor(() => expect(spies.commit).toHaveBeenCalledOnce());
    expect(commitCall().req.items[0]).toMatchObject({ grams: 150.5, unit: "g" });
  });

  it("commits past-day bundled, unchecked, account, catalog, and unknown-mass picks once and guards double-submit/refusal", async () => {
    const at = new Date("2026-10-05T08:30:00");
    const past = await sheet("food", at); openFood("chicken breast roasted", CHICKEN_NAME); fireEvent.click(addBtn());
    await waitFor(() => expect(past.onAdd).toHaveBeenCalledOnce());
    expect(commitCall().req).toMatchObject({ local_date: "2026-10-05", items: [{ food_ref_id: MINTED_REF }] });
    expect(new Date(commitCall().req.eaten_at).getTime()).toBe(at.getTime());
    expect(past.onAdd.mock.calls[0]).toEqual([spies.reconciled[0], "2026-10-05"]);
    cleanup();
    spies.commit.mockImplementationOnce(async (req: LogCommitRequest) => ({ status: "ok", entry_id: req.entry_id, rev: 1, items: [], totals: {}, nutrition_unchecked: true }));
    const unc = await sheet(); openFood("chicken breast roasted", CHICKEN_NAME); fireEvent.click(addBtn());
    await waitFor(() => expect(unc.onAdd).toHaveBeenCalledOnce());
    expect(unc.onAdd.mock.calls[0][3]).toBe("Saved. Nutrition not fully checked.");
    expect(JSON.stringify(unc.onAdd.mock.calls[0][0])).not.toContain("unchecked");
    cleanup();
    const own = await sheet(); openFood("oatmeal", OATS.name); fireEvent.click(addBtn());
    await waitFor(() => expect(own.onAdd).toHaveBeenCalledOnce());
    expect(commitCall(2).req.items).toMatchObject([{ food_ref_id: MINTED_REF, qty: 1, unit: "oz" }]);
    cleanup(); spies.adopt.mockClear(); process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1";
    const cat = await sheet(); click("Catalog bread"); fireEvent.click(await readyBtn(/^Log it · /));
    await waitFor(() => expect(cat.onAdd).toHaveBeenCalledOnce());
    expect(commitCall(3).req.items).toMatchObject([{ food_ref_id: CATALOG_REF, food_revision_id: 910 }]); expect(spies.adopt).not.toHaveBeenCalled();
    cleanup(); delete process.env.NEXT_PUBLIC_CATALOG_SEARCH;
    const stew = await sheet(); openFood("grandma stew", STEW.name);
    expect(stew.container.textContent).not.toContain("0 g"); expect(stew.container.textContent).toContain("1 × 1 cup");
    expect(stew.container.querySelector("[data-partial]")).toBeTruthy(); fireEvent.click(addBtn());
    await waitFor(() => expect(stew.onAdd).toHaveBeenCalledOnce());
    expect(commitCall(4).req.items).toMatchObject([{
      food_ref_id: MINTED_REF, qty: 1, unit: "cup", grams: null,
      per_unit: { energy_kcal: 212, protein: 20, carbohydrate: 15, fat_total: 8 },
    }]);
    expect(stew.onAdd.mock.calls[0][0]).toMatchObject({ foodId: STEW.id, qty: 1, massUnknown: true, items: [{ grams: null }] });
    cleanup();
    const gate = deferred<unknown>(); spies.commit.mockClear().mockImplementationOnce(() => gate.promise);
    const dbl = await sheet(); openFood("chicken breast roasted", CHICKEN_NAME);
    const b = addBtn(); fireEvent.click(b); fireEvent.click(b); await waitFor(() => expect(spies.commit).toHaveBeenCalledOnce());
    fireEvent.click(addBtn()); await act(async () => { gate.resolve({ status: "queued" }); }); await waitFor(() => expect(dbl.onAdd).toHaveBeenCalledOnce());
    cleanup();
    spies.commit.mockClear().mockResolvedValueOnce({ status: "refused" });
    const retry = await sheet(); openFood("oatmeal", OATS.name); fireEvent.click(addBtn());
    await ftxt("The server would not take that one. Try again."); expect(retry.onAdd).not.toHaveBeenCalled();
    fireEvent.click(addBtn()); await waitFor(() => expect(retry.onAdd).toHaveBeenCalledOnce());
    expect(retry.onAdd.mock.calls[0][0].id).toBe(commitCall(1).req.entry_id);
  });

  it("commits mixed meal once, allows deliberate duplicates, handles unknown-mass items, and guards same-render double taps", async () => {
    process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1";
    const { onAdd } = await sheet("meal"); click("Add a food to this meal"); click("Catalog bread");
    fireEvent.click(await readyBtn(/^Add to meal · /));
    for (const name of ["Offline chicken", "Own oats"]) { click("Add a food to this meal"); click(name); fireEvent.click(addBtn()); }
    fireEvent.change(box("Meal name"), { target: { value: "Lunch" } });
    const save = btn("Log this meal"); fireEvent.click(save); fireEvent.click(save);
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce()); expect(spies.commit).toHaveBeenCalledOnce();
    expect(commitCall().req.items.map((i) => i.food_ref_id)).toEqual([CATALOG_REF, MINTED_REF, MINTED_REF]);
    expect(commitCall().req.title).toBe("Lunch"); expect(commitCall().opts.optimistic.entry).toMatchObject({ id: commitCall().req.entry_id, name: "Lunch", foodId: "meal" });
    cleanup(); delete process.env.NEXT_PUBLIC_CATALOG_SEARCH;
    const dup = await sheet("meal"); openFood("oatmeal", OATS.name); fireEvent.click(addBtn()); openFood("oatmeal", OATS.name); fireEvent.click(addBtn());
    expect(btns(/^Remove /)).toHaveLength(2); expect(dup.onAdd).not.toHaveBeenCalled();
    cleanup();
    const mixed = await sheet("meal"); openFood("oatmeal", OATS.name); fireEvent.click(addBtn()); openFood("grandma stew", STEW.name); fireEvent.click(addBtn());
    click("Log this meal"); await waitFor(() => expect(mixed.onAdd).toHaveBeenCalledOnce());
    expect(commitCall(1).req.items.map((i) => i.grams === null)).toEqual([false, true]);
    expect(mixed.onAdd.mock.calls[0][0]).toMatchObject({ foodId: "meal", portionLabel: "2 items", massUnknown: true });
  });

  it.each(["Offline chicken", "Own oats", "Catalog bread"])("adds one pick for two same-render taps (%s)", async (row) => {
    process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1";
    const { onAdd } = await sheet("meal"); click("Add a food to this meal"); click(row);
    const toMeal = await readyBtn(/^Add to meal · /); act(() => { toMeal.click(); toMeal.click(); });
    expect(btns(/^Remove /)).toHaveLength(1); click("Log this meal");
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce()); expect(commitCall().req.items).toHaveLength(1);
  });

  it("keeps signed-out local cards owe-free and covers resolve/favorites/Add copy audit", async () => {
    const foodCard = await signedOutLog("food");
    expect(foodCard).toMatchObject({ foodId: "catalog:7", localOnly: true }); expect(foodCard.rev).toBeUndefined();
    expect(foodCard.items?.map((i) => i.food_ref_id)).toEqual(["local:catalog:7"]);
    expect(await undoLocal(foodCard)).toEqual({ onDay: [], owed: [] });
    cleanup();
    const meal = await signedOutLog("meal");
    expect(meal).toMatchObject({ foodId: "meal", localOnly: true });
    expect(meal.items?.every((i) => i.food_ref_id.startsWith("local:"))).toBe(true);
    expect(await undoLocal(meal)).toEqual({ onDay: [], owed: [] });
    const unmarked = mealCard({ entryId: meal.id, at: new Date(meal.at), name: "", note: "", catalogItems: [],
      items: [{ ...meal.items![0], id: "x", foodId: "catalog:7", name: "Bread", portionLabel: "100 g",
        qty: 100, grams: 100, macros: meal.macros, at: meal.at, items: [{ ...meal.items![0], food_ref_id: CATALOG_REF }] } as unknown as LoggedFood] });
    expect((await undoLocal(unmarked)).owed.map((r) => r.state)).toEqual(["deleted"]);
    cleanup(); process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1"; spies.refHold = true;
    await sheet("food", undefined, {}); click("Taco night"); expect(txt(/Saved meals are offered in each meal's swap list/)).toBeTruthy();
    click("Skyr"); expect(txt(/Search for Skyr once on this phone/)).toBeTruthy();
    click("Catalog bread"); await ftxt("Getting this food ready…"); expect(qtxt("Sign in to log from the catalog.")).toBeNull();
    await act(async () => spies.refResolve?.(CATALOG_REF)); expect(qtxt("Getting this food ready…")).toBeNull();
    cleanup(); spies.refReason = "signed_out";
    await sheet("food", undefined, {}); click("Catalog bread"); await ftxt("Getting this food ready…");
    await act(async () => spies.refResolve?.(null)); expect(txt("Sign in to log from the catalog.")).toBeTruthy();
    cleanup(); delete process.env.NEXT_PUBLIC_CATALOG_SEARCH;
    await sheet("food", undefined, {}); openFood("chicken breast roasted", CHICKEN_NAME);
    expect(addBtn().textContent).toMatch(/^Add · \d+ calories\d+kcal$/); expect(addBtn().textContent).not.toContain("×");
  });
});
