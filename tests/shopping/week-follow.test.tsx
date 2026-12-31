// @vitest-environment jsdom
/** The list after the meals changed: what it finds, what it asks, and what one tap writes. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ avoid: new Set<string>(), focus: null as string | null, /** False: nobody answered if the meals follow the list. */ asked: true }));
vi.mock("@/lib/coach/avoid-now", () => ({ nameOnAvoid: (_: unknown, name: string) => fx.avoid.has(name) }));
vi.mock("@/lib/shopping/focus-client", () => ({ refreshShoppingFocus: async () => undefined, heldShoppingFocus: () => (fx.asked ? { until: fx.focus, keys: [] } : null) }));
import WeekChanges, { type WeekChangesProps } from "@/components/shopping/WeekChanges";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { RECIPE_SELECTIONS_EVENT, SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { SHOPPING_CHANGED } from "@/lib/shopping/changed";
import type { ShoppingLine } from "@/lib/shopping/types";
import { followWeek, isChanged, rememberWeek, type FollowInput } from "@/lib/shopping/week/follow";
import { listNote, noteOf, weekFoods, type PlannedPart } from "@/lib/shopping/week/foods";
import type { WeekKnown } from "@/lib/shopping/week/load";
import { keepWeek, keptWeek, mealStamp } from "@/lib/shopping/week/memory";
import { saveRunning } from "@/lib/shopping/week/save";
import { loadStore } from "@/lib/store";
import { mkLine, mkPeriod } from "./_s3_ui";

const [YESTERDAY, TODAY, MON, TUE, END] = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-20"], LIST = "p1";
const UNSURE = { verdict: "unknown" as const, reason: "It could not be checked." }, BLOCKED = { verdict: "blocked" as const, reason: "Fish." };
/** One food of one planned meal, in ounces unless it says so. */
const part = (date: string, name: string, qty = 6, over: Partial<PlannedPart> = {}, slotId = "meal-1"): PlannedPart =>
  ({ mealKey: `${date}:${slotId}`, of: { localDate: date, slotId, recipeId: null, recipeRevisionId: null, ingredientSeq: 1 }, name, qty, unit: "oz", role: null, mark: null, grams: qty * 28.35, ...over });
/** The rows as "Make my list" saves them for these meals. */
const made = (parts: PlannedPart[], people = 1): ShoppingLine[] => weekFoods({ parts, liked: [], avoid: [], pantry: [], listed: [], people, metric: false }).foods
  .map((f) => mkLine({ id: f.name, periodId: LIST, name: f.name, identity: f.identity, note: listNote(f, false), sources: f.sources, purchaseConversionStatus: "estimated" }));
const BEFORE = [part(TODAY, "Chicken breast"), part(TODAY, "Rice", 4), part(MON, "Chicken breast"), part(MON, "Rice", 4)];
const NOW = [part(TODAY, "Chicken breast"), part(TODAY, "Rice", 4), part(MON, "Salmon"), part(MON, "Rice", 4)];
const memoryOf = (parts: PlannedPart[], people = 1) => rememberWeek(parts, people, END);
const follow = (parts: PlannedPart[], rows: ShoppingLine[], over: Partial<FollowInput> = {}) => {
  const found = followWeek({ parts, rows, memory: memoryOf(BEFORE), avoid: [], pantry: [], metric: false, eaten: new Set(), people: 1, today: TODAY, ...over });
  return { ...found, said: { add: found.add.map((f) => `${f.name}: ${f.note}`), off: found.off.map((r) => r.name), change: found.change.map((c) => `${c.row.name}: ${c.note}`), check: found.check } };
};
const nothing = { add: [], off: [], change: [], check: [] };

describe("what a changed meal does to the list", () => {
  it("does nothing while the meals are the same", () => {
    expect(follow(BEFORE, made(BEFORE)).said).toEqual(nothing);
    expect(isChanged(follow(BEFORE, made(BEFORE)))).toBe(false);
  });
  it("adds what is new, lowers what one meal less needs, and drops what no meal needs", () => {
    expect(follow(NOW, made(BEFORE)).said).toEqual({ ...nothing, add: ["Salmon: About 6 oz · 1 meal"], change: ["Chicken breast: About 6 oz · 1 meal"] });
    const none = [part(TODAY, "Salmon"), part(MON, "Salmon")];
    expect(follow(none, made(BEFORE)).said).toEqual({ ...nothing, add: ["Salmon: About 12 oz · 2 meals"], off: ["Chicken breast", "Rice"] });
  });
  it("follows an amount, for everybody who eats", () => {
    const more = [part(TODAY, "Chicken breast", 8), ...BEFORE.slice(1)];
    expect(follow(more, made(BEFORE, 2), { memory: memoryOf(BEFORE, 2) }).said).toEqual({ ...nothing, change: ["Chicken breast: About 1.8 lb · 2 meals"] });
    // Once it is written, the same change is not there any more.
    expect(isChanged(follow(more, made(more, 2), { memory: memoryOf(BEFORE, 2) }))).toBe(false);
  });
  it("does not ask about a little more or less, until it is a lot or something else changed", () => {
    const eats = (qty: number) => [part(TODAY, "Chicken breast"), part(TODAY, "Rice", 4), part(MON, "Chicken breast", qty), part(MON, "Rice", 4)], by = (qty: number) => follow(eats(qty), made(BEFORE));
    expect([7.5, 5, 8.5, 3].map((qty) => [by(qty).change.map((c) => c.by), isChanged(by(qty))])).toEqual([[[null], false], [[null], false], [["More"], true], [["Less"], true]]);
    const both = follow([...eats(7), part(MON, "Beef")], made(BEFORE));
    expect([isChanged(both), both.said]).toEqual([true, { ...nothing, add: ["Beef: About 6 oz · 1 meal"], change: ["Chicken breast: About 13 oz · 2 meals"] }]);
    // A cup and an ounce do not add up.
    expect(follow([...BEFORE.slice(0, 3), part(MON, "Rice", 1, { unit: "cup" })], made(BEFORE)).change.map((c) => c.by)).toEqual([expect.stringMatching(/More|Less/)]);
  });
  it("knows a food that only moved to another day, and says nothing about it", () => {
    const later = [part(TODAY, "Rice", 4), part(TUE, "Chicken breast"), part(MON, "Chicken breast"), part(MON, "Rice", 4)], found = follow(later, made(BEFORE));
    expect([isChanged(found), found.change[0].sources.map((s) => s.localDate)]).toEqual([false, [MON, TUE]]);
  });
  it("never brings back what the person left out or took off", () => {
    const rows = made(BEFORE).filter((r) => r.name !== "Rice");
    expect(follow(NOW, rows).said).toEqual({ ...nothing, add: ["Salmon: About 6 oz · 1 meal"], change: ["Chicken breast: About 6 oz · 1 meal"] });
  });
  it("leaves alone what is bought, what the person wrote, and what is at home", () => {
    const [chicken, rice] = made(BEFORE), none = [part(TODAY, "Salmon")];
    expect(follow(none, [{ ...chicken, checked: true }, { ...rice, note: "the big bag" }]).said).toEqual({ ...nothing, add: ["Salmon: About 6 oz · 1 meal"] });
    expect(follow(none, [mkLine({ name: "2 salmon fillets" }), mkLine({ name: "Salmon" })]).said.add).toEqual([]);
    expect(follow(none, [], { pantry: [{ name: "Salmon", grams: 500, fresh: true, cooked: false }] }).said.add).toEqual([]);
    expect(follow(none, [], { pantry: [{ name: "Salmon", grams: 50, fresh: true, cooked: false }] }).said.add).toHaveLength(1);
  });
  it("buys a food again when it is in the cart and a new meal needs more", () => {
    const rows = made(BEFORE).map((r) => ({ ...r, checked: true }));
    expect(follow([...BEFORE, part(TUE, "Chicken breast")], rows).said.add).toEqual(["Chicken breast: About 6 oz · 1 meal"]);
  });
  it("does not touch a meal that is over, eaten, or later than the list looks", () => {
    const past = [...BEFORE, part(YESTERDAY, "Beef")], after = [...BEFORE, part("2026-12-21", "Beef")];
    expect(follow(BEFORE, made(past), { memory: memoryOf(past) }).said).toEqual(nothing);
    expect(follow(after, made(BEFORE)).said).toEqual(nothing);
    expect(follow(BEFORE.slice(2), made(BEFORE), { eaten: new Set([`${TODAY}:meal-1`]) }).said).toEqual(nothing);
  });
  it("does not say less because a meal of the row is over, and still says it when the meals to come need less", () => {
    const three = [...BEFORE, part(TUE, "Chicken breast"), part(TUE, "Rice", 4)], eaten = new Set([`${TODAY}:meal-1`]), over = { memory: memoryOf(three), eaten };
    const eats = (qty: number) => [part(MON, "Chicken breast", qty), part(MON, "Rice", 4), ...three.slice(4)], by = (parts: PlannedPart[], more = over) => follow(parts, made(three), more);
    for (const found of [by(eats(6.1)), by([...three.slice(0, 2), ...eats(6.1)], { ...over, eaten: new Set(), today: MON } as typeof over)]) {
      expect([isChanged(found), found.change.map((c) => [c.row.name, c.by, c.sources.map((s) => s.localDate)])]).toEqual([false, [["Chicken breast", null, [TUE, MON]]]]);
    }
    expect([by(eats(1)).change.map((c) => c.by), by(eats(20)).change.map((c) => c.by)]).toEqual([["Less"], ["More"]]);
  });
  it("lets a meal go that was taken off its day, but not a whole day that nobody could plan", () => {
    const two = [...BEFORE, part(TODAY, "Beef", 6, {}, "meal-2")];
    expect(follow(two.slice(2), made(two), { memory: memoryOf(two) }).said).toEqual({ ...nothing, change: ["Chicken breast: About 6 oz · 1 meal", "Rice: About 4 oz · 1 meal"] });
    // Without targets or food rules a day has no meals. A recipe on it is still there.
    expect([follow(BEFORE.slice(2), made(BEFORE)).said, follow([], made(BEFORE)).said]).toEqual([nothing, nothing]);
    const bowl = { of: { localDate: TODAY, slotId: "meal-2", recipeId: "bowl", recipeRevisionId: "v1", ingredientSeq: 1 } };
    expect(follow([...BEFORE.slice(2), part(TODAY, "Beef", 6, bowl, "meal-2")], made(two), { memory: memoryOf(two) }).said).toEqual(nothing);
  });
  it("puts nothing on the list that a food rule blocks, or that nobody could check", () => {
    const next = [...BEFORE.slice(0, 2), part(MON, "Salmon", 6, { mark: UNSURE }), part(MON, "Shrimp", 6, { mark: BLOCKED }), part(MON, "Peanuts", 1), part(MON, "Tuna", 6, { dropped: true })];
    expect(follow(next, made(BEFORE), { avoid: ["Peanuts"] }).said).toEqual({ ...nothing, change: ["Chicken breast: About 6 oz · 1 meal", "Rice: About 4 oz · 1 meal"], check: ["Salmon"] });
    // A food that is blocked by now leaves the list.
    expect(follow(BEFORE.map((p) => (p.name === "Rice" ? { ...p, mark: BLOCKED } : p)), made(BEFORE)).said.off).toEqual(["Rice"]);
  });
  it("takes a food on Avoid off, also when one of its meals is eaten by now", () => {
    const off = follow(BEFORE, made(BEFORE), { avoid: ["Chicken breast"], eaten: new Set([`${TODAY}:meal-1`]) }).said;
    expect(off).toEqual({ ...nothing, off: ["Chicken breast"] });
    // Nobody shops for the meal that is eaten either.
    expect(follow(NOW, made(BEFORE), { eaten: new Set([`${TODAY}:meal-1`]) }).said).toEqual({ ...nothing, add: ["Salmon: About 6 oz · 1 meal"], off: ["Chicken breast"] });
    // The amount of the recipe that somebody put on that row stays.
    const [chicken, rice] = made(BEFORE), soup = { localDate: TODAY, slotId: "recipe", recipeId: "r", recipeRevisionId: "v", ingredientSeq: 1, batchId: null, requiredGrams: null, amount: { qty: 1, unit: "lb" } };
    expect(follow(BEFORE, [{ ...chicken, sources: [...chicken.sources, soup], note: noteOf([...chicken.sources, soup], false) }, rice], { avoid: ["Chicken breast"] }).change[0].sources).toEqual([soup]);
  });
  it("leaves a food alone that the person typed, with or without an amount", () => {
    const own = mkLine({ name: "Chicken breast" }), [, rice] = made(BEFORE);
    expect(follow([...BEFORE, part(TUE, "Chicken breast")], [own, rice]).said).toEqual(nothing);
    expect(follow(NOW, [...made(BEFORE), mkLine({ name: "2 lb salmon" })]).said.add).toEqual([]);
  });
  it("does not buy again what is in the cart for a meal that went", () => {
    const bought = made(BEFORE).map((r) => ({ ...r, checked: true })), swapped = [part(MON, "Chicken breast"), part(MON, "Rice", 4), part(TUE, "Chicken breast"), part(TUE, "Rice", 4), part(TODAY, "Beef")];
    expect(follow(swapped, bought).said).toEqual({ ...nothing, add: ["Beef: About 6 oz · 1 meal"] });
    // Two more meals than there is chicken for: then it is bought.
    expect(follow([...swapped, part(TUE, "Chicken breast", 12, {}, "meal-2")], bought).said.add).toHaveLength(2);
  });
  it("asks nobody to check a food that is at home or on the list already", () => {
    const unsure = [...NOW.slice(0, 2), part(MON, "Salmon", 6, { mark: UNSURE }), NOW[3]];
    expect(follow(unsure, made(BEFORE), { pantry: [{ name: "Salmon", grams: null, fresh: true, cooked: false }] }).said.check).toEqual([]);
    expect(follow(unsure, [...made(BEFORE), mkLine({ name: "Salmon" })]).said.check).toEqual([]);
  });
  it("reads the meals from the rows when this phone did not make the list", () => {
    const rows = made(BEFORE), none = { memory: null };
    expect(follow(BEFORE, rows, none).said).toEqual(nothing);
    expect(follow(NOW, rows, none).said).toEqual({ ...nothing, add: ["Salmon: About 6 oz · 1 meal"], change: ["Chicken breast: About 6 oz · 1 meal"] });
    // The food that was left out may be new, or not. A meal that kept all of its foods is the same meal.
    expect(follow([...BEFORE, part(MON, "Broccoli")], rows, none).said).toEqual(nothing);
    // Left out at a meal that stayed, so it is not new at the one that changed either.
    expect(follow([...NOW, part(TODAY, "Broccoli"), part(MON, "Broccoli")], rows, none).said.add).toEqual(["Salmon: About 6 oz · 1 meal"]);
    // A recipe that somebody put on the list is no planned meal, and a list of before has no meals on its rows.
    expect(follow(NOW, [mkLine({ name: "Onion", sources: [{ localDate: TODAY, slotId: "recipe", recipeId: "r", recipeRevisionId: "v", ingredientSeq: 1, batchId: null, requiredGrams: null }] }), mkLine({ name: "Rice" })], none).said).toEqual(nothing);
  });
  it("finds nothing more once another phone has put it right", () => {
    const [chicken, rice] = made(NOW), salmon = made(NOW)[2] ?? made(NOW).find((r) => r.name === "Salmon")!;
    expect(isChanged(follow(NOW, [chicken, rice, salmon]))).toBe(false);
  });
});

let account: AccountHandle;
const known = (parts: PlannedPart[], over: Partial<WeekKnown> = {}): WeekKnown =>
  ({ today: TODAY, metric: false, liked: [], avoid: [], pantry: [], eaten: new Set(), sure: true, stamp: () => "now", parts: async () => parts, holds: async () => true, propose: async () => null, ...over });
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 0); }); });
type Ports = NonNullable<WeekChangesProps["ports"]>;
async function mount(parts: PlannedPart[], { read: other, lines = made(BEFORE), ...over }: Partial<WeekChangesProps> & { read?: Ports["read"] } = {}) {
  /** What the server holds. */
  const held = { rows: [...lines] };
  const read = vi.fn(other ?? (async () => known(parts)));
  const ports = { read, stamp: vi.fn(async () => "now"), period: vi.fn(async () => ({ period: { ...mkPeriod(LIST, TODAY, END), people: 1 }, lines: held.rows, readComplete: true })), add: vi.fn(async (periodId: string, name: string) => mkLine({ name, periodId })), patch: vi.fn(async (row: ShoppingLine) => row), remove: vi.fn(async () => undefined) };
  const calls = { onShown: vi.fn(), onDone: vi.fn(), ports: ports as unknown as Ports & typeof ports };
  const props: WeekChangesProps = { account, period: { ...mkPeriod(LIST, TODAY, END), people: 1 }, lines, today: TODAY, storePlaceId: "n/1", ...calls, ...over };
  const view = render(<WeekChanges {...props} />);
  await settle();
  return { ...calls, read, held, page: async (more: Partial<WeekChangesProps>) => { view.rerender(<WeekChanges {...props} {...more} />); await settle(); } };
}
const tap = async (name: string) => { fireEvent.click(screen.getByRole("button", { name })); await settle(); };
const rows = () => screen.queryAllByRole("listitem").map((li) => li.textContent);
beforeEach(() => { window.localStorage.clear(); unbindAccount(); account = bindAccount("u1"); fx.avoid.clear(); fx.focus = null; keepWeek(account, { ...memoryOf(BEFORE), periodId: LIST, stamp: "old" }); });
afterEach(() => { cleanup(); unbindAccount(); });

describe("the question on the shop page", () => {
  it("is not there while the meals are the same, and does not plan the week again for them", async () => {
    const { read, onShown } = await mount(BEFORE);
    expect([screen.queryByRole("heading"), onShown.mock.lastCall, read.mock.calls.length]).toEqual([null, [false], 1]);
    expect(keptWeek(account, LIST)?.stamp).toBe("now");
    cleanup();
    expect((await mount(NOW)).read).not.toHaveBeenCalled();
  });
  it("says what changes and puts the list right with one tap", async () => {
    const heard = vi.fn(); window.addEventListener(SHOPPING_CHANGED, heard);
    const { ports, onShown, onDone } = await mount(NOW);
    expect(screen.getByRole("heading").textContent).toBe("Your meals changed");
    expect(rows()).toEqual(["AddSalmonAbout 6 oz · 1 meal", "LessChicken breastAbout 6 oz · 1 meal"]);
    expect(onShown).toHaveBeenLastCalledWith(true);
    await tap("Update my list");
    expect(ports.add).toHaveBeenCalledExactlyOnceWith(LIST, "Salmon", expect.any(String), account, expect.objectContaining({ note: "About 6 oz · 1 meal", suggested: true, storePlaceId: "n/1", sources: [expect.objectContaining({ localDate: MON })] }));
    expect(ports.patch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "Chicken breast" }), { note: "About 6 oz · 1 meal", sources: [expect.objectContaining({ localDate: TODAY })] }, account);
    expect([ports.remove.mock.calls.length, heard.mock.calls.length, screen.queryByRole("heading")]).toEqual([0, 1, null]);
    expect(onDone).toHaveBeenCalledWith("Your list fits your meals again.");
    expect(keptWeek(account, LIST)?.meals[`${MON}:meal-1`]).toEqual({ salmon: "6 oz", rice: "4 oz" });
    window.removeEventListener(SHOPPING_CHANGED, heard);
  });
  it("keeps the list as it is, and does not ask that again", async () => {
    const { ports, onDone } = await mount(NOW);
    await tap("Keep my list");
    expect([ports.add.mock.calls.length + ports.patch.mock.calls.length, screen.queryByRole("heading")]).toEqual([0, null]);
    expect(onDone).toHaveBeenCalledWith("Your list stays as it is.");
    cleanup(); keepWeek(account, { ...keptWeek(account, LIST)!, stamp: "old" });
    await mount(NOW); expect(screen.queryByRole("heading")).toBeNull();
    cleanup(); keepWeek(account, { ...keptWeek(account, LIST)!, stamp: "old" });
    await mount([...NOW, part(TUE, "Beef")]); expect(rows()).toEqual(["AddBeefAbout 6 oz · 1 meal"]);
  });
  it("asks for the rest once more when something did not save, and adds nothing twice", async () => {
    const { ports, onDone, page, held } = await mount(NOW);
    ports.add.mockRejectedValueOnce(new Error("down"));
    await tap("Update my list");
    expect([screen.getByRole("alert").textContent, onDone.mock.calls.length]).toEqual([expect.stringContaining("1 food did not change. Try again."), 0]);
    // The page has read the list again: the chicken is right by now.
    held.rows = made(NOW).filter((r) => r.name !== "Salmon"); await page({ lines: held.rows });
    expect(rows()).toEqual(["AddSalmonAbout 6 oz · 1 meal"]);
    await tap("Update my list");
    expect([ports.patch.mock.calls.length, ports.add.mock.calls.map((c) => (c as unknown[])[2])]).toEqual([1, [expect.any(String), (ports.add.mock.calls[0] as unknown[])[2]]]);
    expect(onDone).toHaveBeenCalledOnce();
  });
  it("writes nothing when a food rule changed since, and looks again", async () => {
    const { ports, read } = await mount(NOW);
    fx.avoid.add("Salmon"); read.mockResolvedValue(known(NOW.filter((p) => p.name !== "Salmon"), { avoid: ["Salmon"] }));
    await tap("Update my list");
    expect([ports.add.mock.calls.length, ports.patch.mock.calls.length, read.mock.calls.length, rows()]).toEqual([0, 0, 2, ["LessChicken breastAbout 6 oz · 1 meal"]]);
    expect(screen.getByRole("alert").textContent).toContain("Your food rules changed just now.");
  });
  it("writes only what is still open on the server, when another phone was faster", async () => {
    const { ports, held, onDone } = await mount(NOW);
    held.rows = [...made(BEFORE).filter((r) => r.name === "Rice"), made(BEFORE)[0], made(NOW).find((r) => r.name === "Salmon")!];
    await tap("Update my list");
    expect([ports.add.mock.calls.length, ports.patch.mock.calls.length, onDone.mock.calls.length]).toEqual([0, 1, 1]);
    cleanup(); keepWeek(account, { ...memoryOf(BEFORE), periodId: LIST, stamp: "old" });
    const half = await mount(NOW); half.ports.period.mockResolvedValue({ period: { ...mkPeriod(LIST, TODAY, END), people: 1 }, lines: [], readComplete: false });
    await tap("Update my list");
    expect([half.ports.add.mock.calls.length, half.onDone.mock.calls.length, screen.getByRole("alert").textContent]).toEqual([0, 0, expect.stringContaining("Your list did not load.")]);
  });
  it("tells the page to read the list only when nothing is being saved any more", async () => {
    const free: boolean[] = [], heard = () => { free.push(saveRunning(account.userId) === null); }; window.addEventListener(SHOPPING_CHANGED, heard);
    await mount(NOW); await tap("Update my list"); window.removeEventListener(SHOPPING_CHANGED, heard);
    expect(free).toEqual([true]);
  });
  it("lets a food on Avoid be lowered, as less of it is what the rule wants", async () => {
    fx.avoid.add("Chicken breast"); const { ports } = await mount(NOW); await tap("Update my list");
    expect([ports.patch.mock.calls.length, ports.add.mock.calls.length]).toEqual([1, 1]);
    // Also when it was so little of its row that nobody is asked about it.
    cleanup(); fx.avoid.add("Rice"); const many = [...BEFORE, part(TUE, "Rice", 40)], now = [...many.filter((p) => p !== BEFORE[3]), part(MON, "Salmon")];
    keepWeek(account, { ...memoryOf(many), periodId: LIST, stamp: "old" });
    const little = await mount(now, { lines: made(many) }); expect(rows()).toEqual(["AddSalmonAbout 6 oz · 1 meal"]);
    await tap("Update my list"); expect([little.ports.patch.mock.calls.length, little.ports.add.mock.calls.length, little.onDone.mock.calls.length]).toEqual([1, 1, 1]);
  });
  it("does not offer again what the person takes off after another phone put it there", async () => {
    const { page } = await mount(NOW, { lines: made(NOW) }); expect(screen.queryByRole("heading")).toBeNull();
    await page({ lines: made(NOW).filter((r) => r.name !== "Salmon") }); expect(screen.queryByRole("heading")).toBeNull();
  });
  it("asks nothing while the meals follow the list, or while the food rules are not read", async () => {
    fx.focus = "2999-01-01T00:00:00Z"; expect((await mount(NOW)).read).not.toHaveBeenCalled(); cleanup(); fx.focus = null;
    fx.asked = false; expect((await mount(NOW)).read).not.toHaveBeenCalled(); cleanup(); fx.asked = true;
    for (const read of [async () => known(NOW, { sure: false }), async () => known([])]) { await mount(NOW, { read }); expect(screen.queryByRole("heading")).toBeNull(); cleanup(); }
    // Nothing is noted for them: the next look compares with the same meals as this one.
    expect(keptWeek(account, LIST)).toMatchObject({ stamp: "old", meals: memoryOf(BEFORE).meals });
  });
  it("looks again on the way back to the page, after a sync that changed the meals, and when a recipe went into a meal", async () => {
    const { ports, read } = await mount(BEFORE), looks = () => [ports.stamp.mock.calls.length, read.mock.calls.length];
    expect(looks()).toEqual([1, 1]);
    await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); }); await settle(); expect(looks()).toEqual([1, 1]);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await settle(); expect(looks()).toEqual([2, 1]);
    ports.stamp.mockResolvedValue("a recipe more"); read.mockResolvedValue(known(NOW, { stamp: () => "a recipe more" }));
    await act(async () => { window.dispatchEvent(new Event(RECIPE_SELECTIONS_EVENT)); }); await settle();
    expect([looks(), rows()[0]]).toEqual([[3, 2], "AddSalmonAbout 6 oz · 1 meal"]);
  });
  it("goes on with what the chat kept when it put more on the open list", async () => {
    keepWeek(account, { ...rememberWeek(BEFORE.slice(0, 2), 1, TODAY), periodId: LIST, stamp: "old" });
    const { read, page } = await mount(BEFORE.slice(0, 2), { lines: made(BEFORE.slice(0, 2)) }), later = { ...memoryOf(BEFORE), periodId: LIST, stamp: "now" };
    const told = () => act(async () => { window.dispatchEvent(new Event(SHOPPING_CHANGED)); });
    keepWeek(account, later); await told(); await page({ lines: made(BEFORE) });
    expect([read.mock.calls.length, rows(), keptWeek(account, LIST)], "nothing to plan again, and the later days stay known").toEqual([1, [], later]);
    keepWeek(account, { ...later, stamp: "older" }); read.mockResolvedValue(known(NOW)); await told(); await settle();
    expect([read.mock.calls.length, rows()[0]]).toEqual([2, "AddSalmonAbout 6 oz · 1 meal"]);
    await told(); await settle(); expect(read, "a change of the list alone").toHaveBeenCalledTimes(2);
  });
  it("counts many little changes together until they are a lot", async () => {
    const eats = (qty: number) => [...BEFORE.slice(0, 2), part(MON, "Chicken breast", qty), BEFORE[3]];
    await mount(eats(7.5)); expect([rows(), keptWeek(account, LIST)?.stamp]).toEqual([[], "now"]); cleanup();
    keepWeek(account, { ...keptWeek(account, LIST)!, stamp: "old" }); await mount(eats(9)); expect(rows()).toEqual(["MoreChicken breastAbout 15 oz · 2 meals"]);
  });
  it("says nothing when the meals cannot be read, and names what nobody could check", async () => {
    await mount(NOW, { read: async () => { throw new Error("down"); } });
    expect(screen.queryByRole("heading")).toBeNull();
    cleanup();
    await mount([...NOW.filter((p) => p.name !== "Salmon"), part(MON, "Salmon", 6, { mark: UNSURE })]);
    expect(screen.getByText("Not checked against your food rules, so not on the list: Salmon.")).toBeTruthy();
    // Alone it is still said, and there is nothing to update.
    cleanup();
    const { onDone } = await mount([...BEFORE, part(TUE, "Salmon", 6, { mark: UNSURE })]);
    expect([rows(), screen.getAllByRole("button").map((b) => b.textContent)]).toEqual([[], ["OK"]]);
    await tap("OK"); expect([onDone.mock.calls.length, screen.queryByRole("heading")]).toEqual([1, null]);
  });
  it("shows five changes and counts the others", async () => {
    await mount([...NOW, ...["Beef", "Kale", "Eggs", "Oats", "Milk"].map((name) => part(TUE, name))]);
    expect([rows().length, screen.getByText("and 2 more")]).toEqual([5, expect.anything()]);
  });
});

describe("what this phone remembers", () => {
  it("is of one list and one account, and a broken copy is none", () => {
    expect([keptWeek(account, "another"), keptWeek({ ...account, userId: "u2" } as AccountHandle, LIST)]).toEqual([null, null]);
    window.localStorage.setItem(Object.keys(window.localStorage).find((k) => k.endsWith("shop-week-meals"))!, "{");
    expect(keptWeek(account, LIST)).toBeNull();
  });
  it("is of the last three lists", () => {
    for (const id of ["p2", "p3", LIST, "p4"]) keepWeek(account, { ...memoryOf(BEFORE), periodId: id, stamp: id });
    expect(["p4", LIST, "p3", "p2"].map((id) => keptWeek(account, id)?.stamp ?? null)).toEqual(["p4", LIST, "p3", null]);
  });
  it("is another word when a recipe goes into a meal", () => {
    const recipe = { id: "s1", localDate: MON, slotId: "meal-1", recipeRevisionId: "v1", servingFraction: 1, ruleMark: null } as unknown as Parameters<typeof mealStamp>[2][number];
    const words = [[], [recipe], [{ ...recipe, servingFraction: 0.5 }]].map((recipes) => mealStamp(loadStore(), TODAY, recipes));
    expect([new Set(words).size, mealStamp(loadStore(), TODAY, [recipe])]).toEqual([3, words[1]]);
  });
  it("keeps the later days when a shorter week is looked at again", () => {
    const both = rememberWeek(BEFORE.slice(0, 2), 1, TODAY, memoryOf(BEFORE));
    expect([both.until, Object.keys(both.meals).sort()]).toEqual([END, [`${TODAY}:meal-1`, `${MON}:meal-1`]]);
    // A list that is used for months does not keep every meal of it.
    expect(Object.keys(rememberWeek([part("2027-02-01", "Beef")], 1, "2027-02-07", both).meals)).toEqual(["2027-02-01:meal-1"]);
  });
});
