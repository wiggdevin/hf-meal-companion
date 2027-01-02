// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { CatalogRow } from "@/lib/catalog-client";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { __resetScrollLockForTests } from "@/lib/dom/scroll-lock";
import type { FavoriteRow } from "@/lib/favorites";
import { dbFood, searchFoods as searchDb } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import type { FoodSearchHit } from "@/lib/server/catalog";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { deferred, makeFood, makeSearchHit, NOOP } from "./_ui_fixtures";
import { btn, draw, findBtn, searchBox, typeSearch } from "./_ui_helpers";

const s = vi.hoisted(() => ({
  adopt: vi.fn(), search: vi.fn(), catalogAdd: vi.fn(),
  favorites: [] as FavoriteRow[], refs: {} as Record<string, string>, hits: [] as FoodSearchHit[],
}));
vi.mock("@/lib/catalog-client", async (orig) => ({
  ...await orig<typeof import("@/lib/catalog-client")>(),
  createSearchController: () => ({ search: s.search, cancel: NOOP }),
}));
vi.mock("@/lib/foods/adopt-client", async (orig) => ({
  ...await orig<typeof import("@/lib/foods/adopt-client")>(), adoptBundledFood: s.adopt,
}));
vi.mock("@/components/add-food/catalog-food", () => ({ addCatalogFood: s.catalogAdd }));
vi.mock("@/lib/favorites-client", async (orig) => ({
  ...await orig<typeof import("@/lib/favorites-client")>(), listFavorites: vi.fn(async () => s.favorites),
}));
vi.mock("@/lib/log-client", async (orig) => ({
  ...await orig<typeof import("@/lib/log-client")>(), cachedFoodRef: (key: string) => s.refs[key] ?? null,
}));

const { default: AddFoodSheet, addBundledRow, reAddedFood } = await import("@/components/AddFoodSheet");
const { bundledFoodUserId } = await import("@/lib/foods/adopt-client");
const bean = searchDb("bean").find((hit) => hit.source === "db")!;
const beanName = dbFood(bean.id)!.name, beanRe = new RegExp(beanName, "i");
const offline = (hits = [bean]) => ({ kind: "offline", reason: "no_match", hits });
const online = (hits: unknown[]) => ({ kind: "online", hits, queryClass: "generic", autoResolve: null, catalogVersion: "v1" });
const order = () => screen.getAllByRole("button")
  .map((b) => /Yogurt plain \d+/.exec(b.textContent ?? "")?.[0]).filter((n): n is string => !!n);
const mount = (props: Partial<Parameters<typeof AddFoodSheet>[0]> = {}) => {
  const onAdd = vi.fn<Parameters<typeof AddFoodSheet>[0]["onAdd"]>();
  draw(<AddFoodSheet existing={{}} onClose={NOOP} {...props} onAdd={props.onAdd ?? onAdd} />);
  return onAdd;
};
let handle: AccountHandle;
beforeEach(() => {
  unbindAccount(); handle = bindAccount(TEST_USER); s.favorites = []; s.refs = {};
  s.hits = [makeSearchHit(1), makeSearchHit(2, { policy: { verdict: "blocked", reason: "allergen:dairy" } }), makeSearchHit(3)];
  s.search.mockReset().mockImplementation(async () => online(s.hits));
  s.adopt.mockReset().mockResolvedValue({ foodRefId: "ref", per100g: {} }); s.catalogAdd.mockReset();
});
afterEach(() => { cleanup(); __resetScrollLockForTests(); vi.restoreAllMocks(); });

describe("AddFoodSheet", () => {
  it("re-adds bundled bean preserving metadata and requires two taps from Avoid", async () => {
    const id = await bundledFoodUserId(bean.id, TEST_USER);
    const prior = makeFood({ id, name: beanName, role: "carb", perUnit: { protein: 1, carbs: 2, fat: 3 },
      status: "neutral", note: "Good with rice", updatedAt: "2026-01-01T00:00:00.000Z" });
    s.search.mockResolvedValue(offline(searchDb("bean")));
    let onAdd = mount({ existing: { [id]: prior } }); typeSearch("bean");
    const row = await findBtn(beanRe);
    expect([row.textContent?.includes("USDA"), /\d+ kcal/.test(row.textContent ?? "")]).toEqual([true, true]);
    fireEvent.click(row); await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(s.adopt).not.toHaveBeenCalled();
    expect(onAdd.mock.calls[0][0]).toMatchObject({ id, status: "eats", note: prior.note, role: prior.role, perUnit: prior.perUnit });
    onAdd = mount({ existing: { [id]: { ...prior, status: "avoid", note: "hurt" } } }); typeSearch("bean");
    const avoidRow = await findBtn(beanRe); fireEvent.click(avoidRow);
    expect(screen.getByText(/This food is on Avoid/)).toBeTruthy(); expect(s.adopt).not.toHaveBeenCalled();
    fireEvent.click(avoidRow); await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(onAdd.mock.calls[0][0]).toMatchObject({ status: "eats", note: "hurt" });
  });

  it("adopts a new bundled bean for Avoid and forwards Avoid for catalog hits", async () => {
    const id = await bundledFoodUserId(bean.id, TEST_USER);
    s.search.mockResolvedValue(offline());
    let onAdd = mount({ targetStatus: "avoid" }); typeSearch("bean"); fireEvent.click(await findBtn(beanRe));
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(s.adopt).toHaveBeenCalledWith(bean.id, { account: handle });
    expect(onAdd.mock.calls[0][0]).toMatchObject({ status: "avoid", id });
    s.search.mockResolvedValue(online([{ catalogFoodId: 7, revisionId: 11, description: "White rice",
      brand: null, source: "fdc_sr_legacy", qualityFlags: [], prefStatus: null, score: 100 }]));
    s.catalogAdd.mockResolvedValue(makeFood({ id: "rice", name: "White rice", role: "carb", status: "avoid" }));
    onAdd = mount({ targetStatus: "avoid" }); typeSearch("rice"); fireEvent.click(await findBtn(/White rice/i));
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect([s.catalogAdd.mock.calls, onAdd.mock.calls[0][0].status]).toEqual([[[7, 11, "avoid"]], "avoid"]);
  });

  it("takes a saved food back for the same catalog food only, never for its name", async () => {
    const hit = (catalogFoodId: number) => ({ catalogFoodId, revisionId: catalogFoodId * 10, description: "Protein bar", brand: "Acme",
      source: "fdc_branded", qualityFlags: [], prefStatus: null, score: 100 });
    const first = makeFood({ id: "first", name: "Protein bar", catalogFoodId: 7, note: "Note of the first", status: "neutral" });
    const picked = makeFood({ id: "second", name: "Protein bar", catalogFoodId: 8 });
    s.catalogAdd.mockResolvedValue(picked);
    const pick = async (existing: Food[], id: number, taps = 1) => {
      s.search.mockResolvedValue(online([hit(id)]));
      const onAdd = mount({ existing: Object.fromEntries(existing.map((f) => [f.id, f])) }); typeSearch("protein bar");
      const row = await findBtn(/Protein bar/);
      for (let i = 0; i < taps; i += 1) { expect(onAdd).not.toHaveBeenCalled(); fireEvent.click(row); }
      await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
      return onAdd.mock.calls[0][0];
    };
    const typed = { ...first, catalogFoodId: undefined };
    for (const other of [first, typed, { ...typed, ownLabel: true as const }]) {
      const food = await pick([other], 8);
      expect([food.id, food.note, food.catalogFoodId, food.status]).toEqual(["second", undefined, 8, "eats"]);
    }
    expect(s.catalogAdd).toHaveBeenCalledTimes(3);
    expect(await pick([typed, first], 7)).toMatchObject({ id: "first", note: "Note of the first", status: "eats" });
    expect(s.catalogAdd).toHaveBeenCalledTimes(3);
    // A food of the name that is on Avoid asks first, and so does the same catalog food under an older name.
    expect((await pick([first, { ...typed, id: "avoided", status: "avoid" }], 8, 2)).id).toBe("second");
    expect((await pick([{ ...first, name: "Bar", status: "avoid" }], 7, 2)).id).toBe("first");
  });

  it("takes a saved food back for a built-in food only with the same numbers and no label", async () => {
    const h = await resetTestAccount(), row = { offline: true, offlineFoodId: bean.id, offlineSource: "db" } as unknown as CatalogRow;
    const { protein, carbs, fat } = dbFood(bean.id)!.per100g, own = await bundledFoodUserId(bean.id, h.userId);
    const same = makeFood({ id: "starter-row", name: beanName, unit: "g", perUnit: { protein: protein / 100, carbs: carbs / 100, fat: fat / 100 } });
    const idFor = async (food: Food) => (await addBundledRow(row, { [food.id]: food }, h)).id;
    expect([await idFor(same), await idFor({ ...same, ownLabel: true }), await idFor({ ...same, catalogFoodId: 7 }),
      await idFor({ ...same, perUnit: { ...same.perUnit, protein: 0.5 } })]).toEqual(["starter-row", own, own, own]);
  });

  it("shows an actionable error on search failure and drops stale account results", async () => {
    s.search.mockRejectedValueOnce(new Error("network failed")); mount(); typeSearch("bean");
    expect(await screen.findByRole("alert")).toHaveProperty("textContent",
      "Search could not finish. Try again or use Something else below.");
    expect(screen.queryByText(/Nothing matches/)).toBeNull();
    const pending = deferred<unknown>(); s.search.mockReturnValueOnce(pending.promise);
    mount(); typeSearch("bean"); await waitFor(() => expect(s.search).toHaveBeenCalledTimes(2));
    unbindAccount(); pending.resolve(offline(searchDb("bean")));
    await waitFor(() => expect(screen.queryByText(/\d+ kcal/)).toBeNull());
  });

  it("ranks starred allowed hits first, leaving starred blocked hits and unstarred order alone", async () => {
    mount(); typeSearch("yogurt"); await screen.findByText("Yogurt plain 1");
    expect(order()).toEqual(["Yogurt plain 1", "Yogurt plain 2", "Yogurt plain 3"]);
    s.refs = { "catalog:2": "ref-2", "catalog:3": "ref-3" };
    s.favorites = [{ kind: "food", id: "ref-2", name: "Yogurt", sort: 1, foodRefId: "ref-2" },
      { kind: "food", id: "ref-3", name: "Yogurt", sort: 2, foodRefId: "ref-3" }];
    mount(); typeSearch("yogurt"); await screen.findByText("Yogurt plain 1");
    await waitFor(() => expect(order()).toEqual(["Yogurt plain 3", "Yogurt plain 1", "Yogurt plain 2"]));
  });

  it("uses account-scoped ids for addBundledRow, keeps legacy ids, and preserves avoided notes in reAddedFood", async () => {
    const row = { offline: true, offlineFoodId: bean.id, offlineSource: "db" } as unknown as CatalogRow;
    const h = await resetTestAccount(), added = await addBundledRow(row, {}, h);
    expect([added.id === await bundledFoodUserId(bean.id, h.userId), added.id !== await bundledFoodUserId(bean.id)])
      .toEqual([true, true]);
    expect(s.adopt).toHaveBeenCalledWith(bean.id, { account: h }); s.adopt.mockClear();
    const legacy = await bundledFoodUserId(bean.id);
    const priorLegacy = makeFood({ id: legacy, name: "Renamed beans", role: "carb", status: "neutral" });
    expect(await addBundledRow(row, { [legacy]: priorLegacy }, h)).toMatchObject({ id: legacy, name: "Renamed beans", status: "eats" });
    expect(s.adopt).not.toHaveBeenCalled();
    const seed = makeFood({ id: "chicken-breast", unit: "oz", perUnit: { protein: 8, carbs: 0, fat: 1 } });
    const now = "2026-09-14T18:00:00.000Z";
    const prior: Food = { ...seed, status: "avoid", note: "hurt on 9/12", perUnit: { protein: 9, carbs: 1, fat: 2 }, unit: "g" };
    expect(reAddedFood(prior, seed, now))
      .toMatchObject({ note: "hurt on 9/12", status: "eats", updatedAt: now, perUnit: prior.perUnit, unit: "g" });
    expect(reAddedFood(undefined, seed, now)).toEqual({ ...seed, status: "eats", updatedAt: now });
    expect(reAddedFood({ ...seed, status: "avoid", note: "" }, seed, now).note).toBe("");
  });

  it("focuses search with preventScroll, hangs above Add, and preserves auto-height room", async () => {
    function ListWithAdd() {
      const [open, setOpen] = useState(false);
      return <><button type="button" onClick={() => setOpen(true)}>Add</button>
        {open && <AddFoodSheet existing={{}} onAdd={NOOP} onClose={() => setOpen(false)} />}</>;
    }
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true, get(this: HTMLElement) { return this.classList.contains("sheet-surface") ? 400 : 0; },
    });
    let add!: HTMLElement;
    try {
      draw(<ListWithAdd />); add = btn("Add");
      add.getBoundingClientRect = () => ({ top: 640, bottom: 684, left: 16, right: 1008, width: 992,
        height: 44, x: 16, y: 640, toJSON: () => ({}) });
      add.focus(); fireEvent.click(add);
    } finally { Object.defineProperty(HTMLElement.prototype, "offsetHeight", desc); }
    const dialog = screen.getByRole("dialog", { name: "Add a food" });
    expect([document.activeElement, searchBox().hasAttribute("autofocus")]).toEqual([searchBox(), false]);
    expect(focus.mock.calls.filter((_, i) => focus.mock.instances[i] !== add)).toEqual([[{ preventScroll: true }]]);
    const card = dialog.querySelector<HTMLElement>(".sheet-surface")!;
    expect([card.getAttribute("data-popover-side"), card.style.top, card.style.bottom]).toEqual(["above", "auto", `${768 - 632}px`]);
    expect(card.style.transformOrigin).toMatch(/px .*px/);
    const reply = deferred<unknown>(); s.search.mockReturnValueOnce(reply.promise);
    const region = dialog.querySelector<HTMLElement>("[data-auto-height]")!;
    expect(region.className).toContain("min-h-72");
    typeSearch("oats"); expect(region.textContent).toContain("Searching…");
    reply.resolve(offline([])); expect(region.contains(await screen.findByText(/Nothing matches/))).toBe(true);
  });
});
