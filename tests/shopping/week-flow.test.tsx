// @vitest-environment jsdom
/** The one sheet that makes the week's list: foods, then the store, then the list is ready. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PlaceStore } from "@/lib/shopping/contracts";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { PlannedPart } from "@/lib/shopping/week/foods";
import type { WeekKnown } from "@/lib/shopping/week/load";
import type { SavePorts } from "@/lib/shopping/week/save";

const fx = vi.hoisted(() => ({ saveStore: vi.fn(), removeStore: vi.fn() }));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()), saveStore: fx.saveStore, removeStore: fx.removeStore,
}));
vi.mock("next/dynamic", () => ({ default: () => function FakeMap({ stores, onPick }: { stores: PlaceStore[]; onPick: (s: PlaceStore) => void }) {
  return <>{stores.map((s) => <button key={s.id} type="button" onClick={() => onPick(s)}>{`Pin ${s.name}`}</button>)}</>;
} }));
import WeekFlow, { type WeekFlowProps } from "@/components/shopping/flow/WeekFlow";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultShoppingDraft } from "@/lib/shopping/contracts";
import { ShoppingRequestFailed } from "@/lib/shopping-client";
import { StoreRequestFailed } from "@/lib/shopping/stores-client";
import { PLACES, type PlacesPort } from "@/lib/shopping/week/places";
import { saveRunning } from "@/lib/shopping/week/save";
import { shopLine } from "./_s2_plan";

const TODAY = "2026-12-14", UNSURE = { verdict: "unknown" as const, reason: "It could not be checked." };
const part = (name: string, qty: number, unit: string, over: Partial<PlannedPart> = {}): PlannedPart =>
  ({ mealKey: `${TODAY}:meal-1`, name, qty, unit, role: null, mark: null, ...over });
const known = (over: Partial<WeekKnown> = {}): WeekKnown => ({
  today: TODAY, metric: false, avoid: ["Peanuts"], pantry: ["Brown rice"],
  liked: [{ name: "Avocado", why: "starred", role: null, mark: null }, { name: "Peanuts", why: "often", role: null, mark: null }],
  parts: async (days) => [
    ...Array.from({ length: days }, (_, i) => part("Chicken breast, cooked", 8, "oz", { mealKey: `day-${i}:meal-3` })),
    part("Broccoli", 2, "cup"), part("Brown rice", 1, "cup"), part("Eggs", 2, "whole"), part("Salmon fillet", 6, "oz", { mark: UNSURE }),
    part("Shrimp", 6, "oz", { mark: { verdict: "blocked", reason: "Shellfish." } })],
  ...over,
});
const store = (id: string, name: string, metres: number, full = true): PlaceStore =>
  ({ id, name, lat: 37.76 + metres / 111_195, lon: -122.42, distanceM: metres, full });
const [DELI, ALDER, BIRCH, WHOLE] = [store("n/1", "Corner Deli", 100, false), store("n/2", "Alder Market", 500),
  store("n/3", "Birch Foods", 900), store("n/4", "Whole Foods Market", 4000)];
const savedAt = (s: PlaceStore, over: Partial<SavedStore> = {}): SavedStore =>
  ({ placeId: s.id, name: s.name, lat: s.lat, lon: s.lon, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1, ...over });
type Fakes = { [K in keyof PlacesPort]: Mock<PlacesPort[K]> };
const findPlaces = (over: Partial<Fakes> = {}): Fakes => ({
  geocode: vi.fn<PlacesPort["geocode"]>(async () => ({ status: "ok", place: { lat: 40.01, lon: -105.27, label: "Boulder" } })),
  stores: vi.fn<PlacesPort["stores"]>(async () => ({ status: "ok", stores: [DELI, ALDER, BIRCH, WHOLE] })),
  locate: vi.fn<PlacesPort["locate"]>(async () => ({ lat: 37.76, lon: -122.42 })), ...over,
});
const savePorts = () => ({
  create: vi.fn<SavePorts["create"]>(async () => ({ id: "list-1" }) as Awaited<ReturnType<SavePorts["create"]>>),
  add: vi.fn<SavePorts["add"]>(async (periodId, name) => shopLine({ name, periodId })),
});
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 0); }); });
async function mount(over: Partial<WeekFlowProps> = {}, places = findPlaces()) {
  const calls = { onSaved: vi.fn(), onClose: vi.fn(), onStoreForLines: vi.fn<WeekFlowProps["onStoreForLines"]>(async () => []), places, ports: savePorts() };
  const plan = known(), read = async () => plan;
  render(<WeekFlow account={bindAccount("u1")} country="US" today={TODAY} start="foods" periodId={null} draft={defaultShoppingDraft(TODAY, "UTC")}
    lines={[]} store={null} stores={[]} read={read} {...calls} {...over} />);
  await settle();
  return calls;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const tap = async (name: string | RegExp) => { fireEvent.click(button(name)); await settle(); };
/** The open sheet. There is only ever one: a sheet never opens on another. */
function sheet(title: string) {
  const open = screen.getAllByRole("dialog");
  expect(open.length).toBe(1);
  expect(within(open[0]).getByRole("heading", { level: 2 }).textContent).toBe(title);
  return open[0];
}
const label = (name: string) => screen.getByRole("checkbox", { name: new RegExp(`^${name}`) }).getAttribute("aria-label");
const tick = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^${name}`) }));
const ticks = () => Object.fromEntries(screen.queryAllByRole("checkbox")
  .map((el) => [el.getAttribute("aria-label")!.split(",")[0], el.getAttribute("aria-checked") === "true"]));
const said = () => screen.getByRole("alert").textContent;
const sent = (ports: ReturnType<typeof savePorts>) => ports.add.mock.calls.map(([list, name, , , extra]) => [list, name, extra?.storePlaceId ?? null]);
const week = (storeId: string | null) => ["Broccoli", "Chicken breast", "Eggs"].map((name) => ["list-1", name, storeId]);
const offline = async () => { throw new TypeError("Failed to fetch"); };
const NEXT = "Find a store near me";
const shut = () => fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
/** An answer that comes when the test says so. */
const held = () => { let go = () => {}; const wait = new Promise<void>((r) => { go = r; }); return { wait, answer: async () => { await act(async () => { go(); }); await settle(); } }; };

beforeEach(() => { window.localStorage.clear(); fx.saveStore.mockReset().mockResolvedValue({}); fx.removeStore.mockReset().mockResolvedValue(undefined); });
afterEach(() => { cleanup(); unbindAccount(); vi.unstubAllGlobals(); });

describe("the foods step", () => {
  it("ticks the week's foods, but never one it could not check, one in the kitchen or one on the list", async () => {
    await mount({ lines: [shopLine({ name: "Egg" })] }); sheet("This week's foods");
    expect(ticks()).toEqual({ Broccoli: true, "Salmon fillet": false, "Chicken breast": true, Eggs: false, "Brown rice": false });
    expect(["Salmon fillet", "Brown rice", "Eggs"].map(label)).toEqual(["Salmon fillet, About 6 oz · 1 meal, Check",
      "Brown rice, In your kitchen · About 1 cup · 1 meal", "Eggs, On your list · About 2 · 1 meal"]);
    expect(screen.queryByText(/Shrimp|Peanuts/)).toBeNull();
    expect(screen.getByText("2 foods left out because of your food rules.")).toBeTruthy();
    expect(screen.getByText("2 foods")).toBeTruthy();
    tick("Broccoli"); tick("Salmon fillet"); await tap("Avocado");
    expect([ticks().Broccoli, ticks()["Salmon fillet"]]).toEqual([false, true]);
    expect(screen.getByText("3 foods")).toBeTruthy();
    tick("Chicken breast"); tick("Salmon fillet"); await tap("Avocado");
    expect(screen.getByText("0 foods")).toBeTruthy();
    expect(button(NEXT).disabled).toBe(true);
  });

  it("asks only for people and days: both change the amounts, and an untick stays", async () => {
    await mount(); tick("Broccoli");
    expect(label("Chicken breast")).toBe("Chicken breast, About 3.5 lb cooked · 7 meals");
    await tap(/^For 1 person, 7 days/); await tap("More people");
    expect(label("Chicken breast")).toBe("Chicken breast, About 7 lb cooked · 7 meals");
    for (let i = 0; i < 3; i++) await tap("Fewer days");
    expect(label("Chicken breast")).toBe("Chicken breast, About 4 lb cooked · 4 meals");
    expect(button(/^For 2 people, 4 days/)).toBeTruthy();
    expect(ticks().Broccoli).toBe(false);
  });

  it("offers nothing until the food rules are read, and tries again when that failed", async () => {
    const plan = known(), read = vi.fn(async () => plan).mockImplementationOnce(offline);
    await mount({ read });
    expect(said()).toContain("Your foods could not be checked.");
    expect([ticks(), button(NEXT).disabled]).toEqual([{}, true]);
    await tap("Try again");
    expect([read.mock.calls.length, screen.queryByRole("alert"), ticks()["Chicken breast"]]).toEqual([2, null, true]);
  });

  it("offers nothing when more days could not be checked", async () => {
    const plan = known(), checked = { ...plan, parts: (days: number) => (days > 7 ? offline() : plan.parts(days)) };
    await mount({ read: async () => checked });
    await tap(/^For 1 person/); await tap("More days");
    expect(said()).toContain("Nothing is picked until your food rules are read.");
    expect([ticks(), button(NEXT).disabled]).toEqual([{}, true]);
  });
});

describe("the store step", () => {
  const main = () => sheet("Your store").querySelector(".week-store")!.textContent;

  it("asks the phone where it is only after the tap, and takes a typed place when that is refused", async () => {
    const ask = vi.fn((_ok: PositionCallback, no: PositionErrorCallback) => no({ code: 1 } as GeolocationPositionError));
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), { geolocation: { getCurrentPosition: ask } }));
    const { places } = await mount({}, findPlaces({ locate: vi.fn(PLACES.locate) }));
    await tap("Avocado"); expect(ask).not.toHaveBeenCalled();
    await tap(NEXT); sheet("Your store");
    expect([ask.mock.calls.length, places.stores.mock.calls.length, said()]).toEqual([1, 0, "Location is off for this app. Type where you shop instead."]);
    await tap("Find stores"); expect(said()).toBe("Type your ZIP code or city.");
    fireEvent.change(screen.getByLabelText("ZIP code or city"), { target: { value: "80301" } }); await tap("Find stores");
    expect([places.geocode.mock.calls, places.stores.mock.calls, ask.mock.calls.length]).toEqual([[["80301", "US"]], [[40.01, -105.27]], 1]);
    expect(screen.getByText(/^Near Boulder/)).toBeTruthy();
  });

  it("needs a country for a typed place, and looks there again the next time without asking the phone", async () => {
    const first = await mount({ country: null }, findPlaces({ locate: vi.fn<PlacesPort["locate"]>(async () => null) })); await tap(NEXT);
    expect(said()).toBe("Your location isn't available. Type where you shop instead.");
    fireEvent.change(screen.getByLabelText("Postcode or city"), { target: { value: "D02" } }); await tap("Find stores");
    expect([said(), first.places.geocode.mock.calls]).toEqual(["Pick your country first.", []]);
    await tap("IE"); await tap("Find stores"); expect(first.places.geocode.mock.calls).toEqual([["D02", "IE"]]);
    cleanup(); const again = await mount({ country: null }); await tap("Next: your store");
    expect([again.places.geocode.mock.calls, again.places.locate.mock.calls]).toEqual([[["D02", "IE"]], []]);
  });

  it("starts at a store the person has, and never asks where the phone is", async () => {
    const { places } = await mount({ stores: [savedAt(BIRCH)] }); await tap("Next: your store");
    expect([places.locate.mock.calls.length, places.stores.mock.calls]).toEqual([0, [[37.77, -122.42]]]);
    expect(main()).toBe("1Birch FoodsOne of your stores · 0.6 mi");
  });

  it("picks the closest full store, not a deli, and names a backup close to it", async () => {
    await mount(); await tap(NEXT); expect(main()).toBe("1Alder MarketClosest full grocery store · 0.3 mi");
    expect(screen.getByText(/^Backup:/).textContent).toBe("Backup: Birch Foods, 0.2 mi from Alder Market, for anything it doesn't have.");
    await tap("Pin Corner Deli"); expect(main()).toBe("1Corner DeliSmaller shop · 0.1 mi");
    expect(button("Make my list")).toBeTruthy();
  });

  it("does not call a store the closest one when the person tapped one farther away", async () => {
    await mount(); await tap(NEXT); await tap("Pin Whole Foods Market");
    expect([main(), screen.queryByText(/^Backup:/)]).toEqual(["1Whole Foods MarketFull grocery store · 2.5 mi", null]);
  });

  it("still makes the list when the store search is off", async () => {
    const { places, ports } = await mount({}, findPlaces({ stores: vi.fn<PlacesPort["stores"]>(async () => ({ status: "unavailable" })) }));
    await tap(NEXT); expect(screen.getByText("Store search isn't available right now.")).toBeTruthy();
    expect([places.stores.mock.calls.length, screen.queryByRole("button", { name: "Make my list" })]).toEqual([1, null]);
    await tap("Make it without a store"); sheet("Your list is ready");
    expect([fx.saveStore.mock.calls.length, sent(ports)]).toEqual([0, week(null)]);
    expect(screen.getByText("3 things to get")).toBeTruthy();
    expect(button("Find a store near me")).toBeTruthy();
  });
});

describe("saving the list", () => {
  it("saves the store first, then one list with one line for each ticked food at that store", async () => {
    const m = await mount(); await tap(NEXT);
    fireEvent.click(button("Make my list")); fireEvent.click(button("Make my list")); await settle();
    expect(fx.saveStore.mock.calls.map((c) => c[1])).toEqual([{ placeId: "n/2", name: "Alder Market", lat: ALDER.lat, lon: ALDER.lon }]);
    expect(fx.saveStore.mock.invocationCallOrder[0]).toBeLessThan(m.ports.create.mock.invocationCallOrder[0]);
    expect(m.ports.create.mock.calls.map(([draft]) => [draft.startDate, draft.endDate, draft.people])).toEqual([[TODAY, "2026-12-20", 1]]);
    expect(sent(m.ports)).toEqual(week("n/2"));
    expect(m.ports.add.mock.calls[1][4]).toEqual({ note: "About 3.5 lb cooked · 7 meals", storePlaceId: "n/2", suggested: true });
    expect([m.onSaved.mock.calls, m.onClose.mock.calls]).toEqual([[["list-1"]], []]);
    sheet("Your list is ready"); expect(screen.getByText("3 things to get at Alder Market")).toBeTruthy();
  });

  it("names the foods that did not save, and sends only those again, to the same list and store", async () => {
    const m = await mount(); m.ports.add.mockImplementationOnce(offline); await tap(NEXT); await tap("Make my list"); const box = sheet("Almost there");
    expect([said().startsWith("1 of 3 foods did not save."), within(box).getAllByRole("listitem").map((el) => el.textContent), m.onSaved.mock.calls])
      .toEqual([true, ["Broccoli"], []]);
    await tap("Try again"); sheet("Your list is ready");
    expect([m.ports.create.mock.calls.length, m.ports.add.mock.calls.map((c) => c[1])]).toEqual([1, ["Broccoli", "Chicken breast", "Eggs", "Broccoli"]]);
    expect(m.ports.add.mock.calls[3].slice(2)).toEqual(m.ports.add.mock.calls[0].slice(2));
    expect(screen.getByText("3 things to get at Alder Market")).toBeTruthy();
  });

  it("goes on without the foods that did not save, but only when some did", async () => {
    const m = await mount(); m.ports.add.mockImplementationOnce(offline); await tap(NEXT); await tap("Make my list");
    await tap("Go on without them"); sheet("Your list is ready");
    expect([m.onSaved.mock.calls, screen.getByText("2 things to get at Alder Market")]).toEqual([[["list-1"]], expect.anything()]);
    cleanup(); const none = await mount(); none.ports.add.mockImplementation(offline); await tap(NEXT); await tap("Make my list"); sheet("Almost there");
    expect([said().startsWith("Your foods did not save."), screen.queryByRole("button", { name: "Go on without them" })]).toEqual([true, null]);
  });

  it("makes the list again when it was deleted on another device, and keeps the store again when that was", async () => {
    const answer = (status: number) => async () => { throw new ShoppingRequestFailed("gone", status); };
    const m = await mount({ periodId: "old-list" }); m.ports.add.mockImplementationOnce(answer(404)); await tap(NEXT); await tap("Make my list"); sheet("Your list is ready");
    expect([m.ports.create.mock.calls.length, sent(m.ports).filter(([list]) => list === "list-1").map(([, name]) => name).sort()]).toEqual([1, ["Broccoli", "Chicken breast", "Eggs"]]);
    // The old lines went with the old list: none of them is moved.
    cleanup(); const o = await mount({ periodId: "old-list", lines: [shopLine({ name: "Milk" })] }); o.ports.add.mockImplementationOnce(answer(404));
    await tap(NEXT); await tap("Make my list"); sheet("Your list is ready"); expect(o.onStoreForLines).not.toHaveBeenCalled();
    cleanup(); fx.saveStore.mockClear(); const n = await mount(); n.ports.add.mockImplementationOnce(answer(422)); await tap(NEXT); await tap("Make my list");
    sheet("Your list is ready"); expect([fx.saveStore.mock.calls.length, n.ports.create.mock.calls.length]).toEqual([2, 1]);
  });

  it("counts and copies the new foods too when they join an open list", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), { clipboard: { writeText } }));
    const m = await mount({ periodId: "list-7", lines: [shopLine({ name: "Milk" })] }); await tap(NEXT); await tap("Make my list");
    expect([m.ports.create.mock.calls.length, new Set(m.ports.add.mock.calls.map(([list]) => list))]).toEqual([0, new Set(["list-7"])]);
    fireEvent.click(screen.getByRole("link", { name: "Instacart" })); await settle();
    expect(writeText.mock.calls[0][0].split("\n").sort()).toEqual(["Broccoli", "Chicken breast", "Eggs", "Milk"]);
    expect(screen.getByText("4 things to get at Alder Market")).toBeTruthy();
  });

  it("shows the list it began when the sheet is closed after a part was saved", async () => {
    const m = await mount(); m.ports.add.mockImplementationOnce(offline); await tap(NEXT); await tap("Make my list");
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect([m.onSaved.mock.calls, m.onClose.mock.calls.length]).toEqual([[["list-1"]], 1]);
    // The answers were lost, but the foods may be there: the page reads the list again.
    cleanup(); const n = await mount({ periodId: "list-7" }); n.ports.add.mockImplementation(offline); await tap(NEXT); await tap("Make my list"); shut();
    expect([n.onSaved.mock.calls, n.onClose.mock.calls.length]).toEqual([[["list-7"]], 1]);
  });

  it("moves what was already on the list too when it goes on without the foods that did not save", async () => {
    const milk = shopLine({ name: "Milk", storePlaceId: "n/2" }), m = await mount({ periodId: "list-7", lines: [milk] });
    m.ports.add.mockImplementationOnce(offline); await tap(NEXT); await tap("Pin Birch Foods"); await tap("Make my list"); await tap("Go on without them");
    expect([m.onStoreForLines.mock.calls, screen.getByText("3 things to get at Birch Foods")]).toEqual([[[[milk], "n/3"]], expect.anything()]);
  });

  it("ends a save before it closes, and closes by itself then", async () => {
    const hold = held(), m = await mount(), made = await m.ports.create.getMockImplementation()!(defaultShoppingDraft(TODAY, "UTC"), "id");
    m.ports.create.mockImplementation(async () => { await hold.wait; return made; }); await tap(NEXT); await tap("Make my list"); shut(); shut();
    expect([m.onClose.mock.calls.length, screen.getByText("Saving 0 of 3… This closes when it is saved.")]).toEqual([0, expect.anything()]);
    await hold.answer(); expect([sent(m.ports), m.onSaved.mock.calls, m.onClose.mock.calls.length]).toEqual([week("n/2"), [["list-1"]], 1]);
    cleanup(); const again = held(), n = await mount({ start: "store", periodId: "list-7", lines: [shopLine({ name: "Milk" })] });
    n.onStoreForLines.mockImplementation(async () => { await again.wait; return []; }); await tap("Shop here"); shut();
    expect([n.onClose.mock.calls.length, screen.getByText("Saving… This closes when it is saved.")]).toEqual([0, expect.anything()]);
    await again.answer(); expect(n.onClose).toHaveBeenCalledOnce();
  });

  it("counts the foods of this save, also when the page reads the list again in the middle of it", async () => {
    const hold = held(), plan = known(), ports = savePorts(), props: WeekFlowProps = { account: bindAccount("u1"), country: "US", today: TODAY, start: "foods", periodId: "list-7", lines: [],
      draft: defaultShoppingDraft(TODAY, "UTC"), store: null, stores: [], read: async () => plan, places: findPlaces(), ports, onStoreForLines: async () => [], onSaved: vi.fn(), onClose: vi.fn() };
    ports.add.mockImplementationOnce(async (periodId, name) => { await hold.wait; return shopLine({ name, periodId }); });
    const view = render(<WeekFlow {...props} />); await settle(); await tap(NEXT); await tap("Make my list"); expect(screen.getByText("Saving 2 of 3…")).toBeTruthy();
    view.rerender(<WeekFlow {...props} lines={[shopLine({ name: "Eggs" })]} />); expect(screen.getByText("Saving 2 of 3…")).toBeTruthy();
    await hold.answer(); expect([sent(ports).length, screen.getByText("3 things to get at Alder Market")]).toEqual([3, expect.anything()]);
  });

  it("stays open and says what did not save when it was asked to close, and closes on the next tap", async () => {
    const hold = held(), m = await mount(); m.ports.add.mockImplementationOnce(async () => { await hold.wait; return offline(); });
    await tap(NEXT); await tap("Make my list"); shut(); await hold.answer(); const open = sheet("Almost there");
    expect([m.onClose.mock.calls.length, within(open).getByText("Broccoli"), screen.queryByText(/This closes/)]).toEqual([0, expect.anything(), null]);
    await tap("Try again"); sheet("Your list is ready"); expect(m.onClose).not.toHaveBeenCalled(); shut(); expect(m.onClose).toHaveBeenCalledOnce();
  });

  it("tells the page that a save goes on when the page itself was left", async () => {
    const hold = held(), m = await mount(); m.ports.add.mockImplementationOnce(async (periodId, name) => { await hold.wait; return shopLine({ name, periodId }); });
    expect(saveRunning("u1")).toBeNull(); await tap(NEXT); await tap("Make my list"); cleanup(); expect([saveRunning("u1") !== null, saveRunning("u2")]).toEqual([true, null]);
    await hold.answer(); expect([sent(m.ports).length, saveRunning("u1"), m.onSaved.mock.calls]).toEqual([3, null, []]);
  });

  it("moves a food that only a later week needs too, and what moved on the second try is done", async () => {
    const milk = shopLine({ name: "Milk" }), beans = shopLine({ name: "Beans" }), done = shopLine({ name: "Tea", checked: true }), m = await mount({ start: "store", periodId: "list-7", lines: [milk], later: [beans, done] });
    m.onStoreForLines.mockResolvedValueOnce([beans]).mockResolvedValueOnce([]); await tap("Shop here"); sheet("Your list is ready");
    expect([m.onStoreForLines.mock.calls, fx.saveStore.mock.calls.length, screen.getByText("1 thing to get at Alder Market")]).toEqual([[[[milk, beans], "n/2"], [[beans], "n/2"]], 2, expect.anything()]);
  });

  it("moves nothing on a list the page has not read, and reads it again", async () => {
    const m = await mount({ start: "store", periodId: "list-7", loaded: false }); await tap("Shop here"); sheet("Your store");
    expect([said(), m.onSaved.mock.calls, m.onStoreForLines.mock.calls]).toEqual(["Your list did not load yet. Try again.", [["list-7"]], []]);
  });

  it("makes no list when the store did not save, and frees a place when the account has 12 stores", async () => {
    fx.saveStore.mockRejectedValueOnce(new Error("That store didn't save. Try again."))
      .mockRejectedValueOnce(new StoreRequestFailed("You can save up to 12 stores.", 409, "store_limit"));
    const m = await mount({ stores: [savedAt(store("n/9", "Old Grocer", 9000), { lat: null, lon: null })] }); await tap(NEXT);
    await tap("Make my list"); expect(said()).toBe("That store didn't save. Try again.");
    await tap("Make my list"); await tap("Remove Old Grocer"); sheet("Your store");
    expect([fx.removeStore.mock.calls[0][1], m.ports.create.mock.calls, m.ports.add.mock.calls]).toEqual(["n/9", [], []]);
    await tap("Make my list"); expect(sent(m.ports)).toEqual(week("n/2"));
  });

  it("moves the open lines of a list to the picked store, keeps a removed store again, and says when one still did not move", async () => {
    const lines = [shopLine({ name: "Milk" }), shopLine({ name: "Rice", storePlaceId: "n/2" }), shopLine({ name: "Tea", checked: true })];
    const read = vi.fn(async () => known()), m = await mount({ start: "store", periodId: "list-7", lines, read });
    m.onStoreForLines.mockResolvedValueOnce([lines[0]]).mockResolvedValueOnce([lines[0]]); await tap("Shop here"); sheet("Your store");
    expect([m.onStoreForLines.mock.calls, fx.saveStore.mock.calls.length, said()])
      .toEqual([[[[lines[0]], "n/2"], [[lines[0]], "n/2"]], 2, "1 food did not move to Alder Market. Try again."]);
    await tap("Shop here"); sheet("Your list is ready"); await tap("Start shopping");
    expect([read, m.ports.create, m.ports.add, m.onClose].map((f) => f.mock.calls.length)).toEqual([0, 0, 0, 1]);
  });
});

describe("the keyboard's place", () => {
  it("goes to the top of each new step, and stays where it is when the sheet opens", async () => {
    await mount(); expect(document.activeElement?.getAttribute("aria-label")).not.toBe("This week's foods");
    await tap(NEXT); expect(document.activeElement?.getAttribute("aria-label")).toBe("Your store");
    await tap("Make my list"); expect(document.activeElement?.getAttribute("aria-label")).toBe("Your list is ready");
  });
  it("comes back to the store step when a tap takes its own button away", async () => {
    await mount({}, findPlaces({ locate: vi.fn<PlacesPort["locate"]>().mockResolvedValueOnce(null).mockResolvedValue({ lat: 37.76, lon: -122.42 }) })); await tap(NEXT);
    const at = () => document.activeElement?.getAttribute("aria-label"), press = async (name: string) => { button(name).focus(); await tap(name); };
    await press("Use my location"); expect([at(), screen.getByText("4 stores near you. Alder Market is picked.")]).toEqual(["Your store", expect.anything()]);
    await press("Change"); expect([at(), button("Use my location")]).toEqual(["Your store", expect.anything()]);
  });
});

describe("the ready step", () => {
  const ready = () => mount({ start: "ready", periodId: "list-7", store: savedAt(WHOLE), stores: [savedAt(WHOLE)],
    lines: [shopLine({ name: "Milk" }), shopLine({ name: "Tea", checked: true }), shopLine({ name: "Rice" })] });

  it("opens directions and delivery services in a new tab, copies the list, and never says it was ordered", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), { clipboard: { writeText } }));
    await ready(); const box = sheet("Your list is ready"), links = within(box).getAllByRole("link") as HTMLAnchorElement[];
    expect(links.map((a) => a.textContent)).toEqual(["Directions to Whole Foods Market", "Amazon", "Instacart", "Uber Eats", "DoorDash"]);
    expect(links.filter((a) => a.target !== "_blank" || a.rel !== "noreferrer" || !a.href.startsWith("https://"))).toEqual([]);
    expect(new URL(links[0].href).searchParams.get("destination")).toBe(`${WHOLE.lat},${WHOLE.lon}`);
    fireEvent.click(links[2]); await settle();
    expect(writeText.mock.calls).toEqual([["Milk\nRice"]]);
    expect(box.textContent).toContain("Your list is copied. Search for it in Instacart.");
    writeText.mockRejectedValueOnce(new Error("blocked")); fireEvent.click(links[3]); await settle();
    expect(box.textContent).toContain("Uber Eats is open, but your list could not be copied.");
    expect(box.textContent).not.toMatch(/order|bought|purchase|paid/i);
  });

  it("changes the store in the same sheet", async () => {
    const m = await ready(); await tap("Change store"); sheet("Your store"); await tap("Pin Alder Market"); await tap("Shop here");
    expect(m.onStoreForLines.mock.calls.map(([lines, id]) => [lines.map((l) => l.name), id])).toEqual([[["Milk", "Rice"], "n/2"]]);
    sheet("Your list is ready"); expect(screen.getByText("2 things to get at Alder Market")).toBeTruthy();
  });

  it("does not ask the phone where it is for a store whose place is not known", async () => {
    const old = savedAt(WHOLE, { lat: null, lon: null }), { places } = await mount({ start: "ready", periodId: "list-7", store: old, stores: [old], lines: [shopLine({ name: "Milk" })] });
    await tap("Change store"); sheet("Your store"); expect([places.locate.mock.calls, button("Use my location")]).toEqual([[], expect.anything()]);
  });
});
