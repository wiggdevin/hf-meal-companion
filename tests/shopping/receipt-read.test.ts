/** What the app keeps of a receipt, and how its prices stand next to the published averages. */
import { describe, expect, it } from "vitest";
import type { AveragePrices } from "@/lib/shopping/average/estimate";
import { FOOD_DB } from "@/lib/food-db";
import { chainOf } from "@/lib/shopping/chains";
import { againstAverage, draftOf, foodName, quoteOf, receiptDay, receiptLevel, stateCode, storeName, type ReceiptLine } from "@/lib/shopping/receipt/read";
import { costOfNet, VALID_BASIS_UNITS } from "@/lib/shopping/pricing";

const PRICES: AveragePrices = { month: "2026-11", produceYear: 2024, levelYear: 2024, readOn: "2026-12-25", states: {}, eaten: { "ers:Fresh:Avocados": 0.74 },
  usd: { APU0000711211: 0.6, APU0000708111: 3, APU0000709112: 4, FF: 1, APU0000FF1101: 4, "ers:Fresh:Avocados": 2, "ers:Canned:Black beans": 1.2, APU0000714233: 1.6, APU0000717311: 9, APU0000FJ1101: 4 } };
const TODAY = "2026-12-31";
const line = (name: string, paid: number, size: number, unit: ReceiptLine["unit"], more: Partial<ReceiptLine> = {}): ReceiptLine => ({ name, paid, size, unit, count: 1, weighed: false, ...more });
const ratio = (l: ReceiptLine) => againstAverage(l, PRICES)?.ratio ?? null;

describe("the chain behind a store name", () => {
  it.each([
    ["WAL*MART", "Walmart"], ["Walmart Supercenter", "Walmart"], ["Walmart Neighborhood Market", "Walmart"], ["ALDI", "Aldi"], ["TRADER JOE'S #552", "Trader Joe's"], ["Trader Joe’s", "Trader Joe's"],
    ["WHOLEFOODS MARKET", "Whole Foods"], ["Costco Wholesale", "Costco"], ["SAMS CLUB", "Sam's Club"], ["H-E-B plus!", "H-E-B"], ["Publix Super Market", "Publix"], ["Stop & Shop", "Stop & Shop"], ["Giant Food Stores", "Giant"],
    ["Giant Eagle", "Giant Eagle"], ["Ralphs", "Ralphs"], ["Welcome to Target", "Target"],
  ])("%s is %s", (name, chain) => expect(chainOf(name)).toBe(chain));
  it.each(["", "Corner Market", "Giant Wok", "Maria's Tienda", "Targeted Nutrition", "Aldine Grocery"])("knows no chain for %j", (name) => expect(chainOf(name)).toBeNull());
});

describe("what is kept of a receipt", () => {
  it.each([["Bananas", "Bananas"], ["  Milk*  ", "Milk"], ["Vitamin D milk", "Vitamin D milk"], ["Red wine vinegar", "Red wine vinegar"], ["Bananas 4111 2222 3333 4444", "Bananas"], ["Chobani Greek yogurt", "Greek yogurt"], ["Ground beef (93/7)", "Ground beef (93/7)"], ["2% milk", "2% milk"], ["Jalapeño peppers", "Jalapeño peppers"],
    ["Granny Smith apples", "Granny Smith apples"], ["Hash browns", "Hash browns"], ["Mac and cheese", "Mac and cheese"], ["Coconut aminos", "Coconut aminos"], ["Bananas 🍌", "Bananas"]])("keeps %j as %j", (raw, name) => expect(foodName(raw)).toBe(name));
  it.each(["Paper towels", "Ibuprofen 200 mg", "Melatonin gummies", "Vitamin D", "Cough drops", "Red wine", "Beer", "Insulin for my diabetes", "4111 1111 1111 1111", "7", "", "Zyrtec", "Truvada", "Plan B", "Narcan", "Chardonnay", "Bud Light", "Gift card", "VISA 1234", "Subtotal", "Socks",
    "Member John Smith", "Mary Brown", "Cherry Jones", "Olive Garcia", "Basil Smith", "CBD gummies", "Granny"])("drops %j", (raw) => expect(foodName(raw)).toBeNull());
  it("knows every food of the app but the alcohol, and one that is single letters", () => expect(FOOD_DB.map((food) => food.name).filter((name) => foodName(name) === null)).toEqual(["M&M's", "Beer", "Light beer", "Red wine", "White wine", "Vodka / spirits, 80 proof"]));
  it("cuts a long name between two letters, and drops half of an emoji", () => {
    expect(foodName(`${"Bananas ".repeat(12)}🍌`)!.length).toBeLessThanOrEqual(80); expect([foodName("Bananas \ud83c"), storeName("Corner Market \ud83c")]).toEqual(["Bananas", "Corner Market"]);
  });
  it("keeps the chain, or the name of the shop without its street", () => {
    expect(["Walmart 123 Main Street Springfield", "Corner Market 123 Main Street", "Maria's Tienda, 45 Oak Ave", "Super 1 Foods", "Market 32"].map(storeName)).toEqual(["Walmart", "Corner Market", "Maria's Tienda", "Super 1 Foods", "Market 32"]);
  });
  it("keeps no long number in the name of the store, and only a real state", () => {
    expect([storeName("Corner Market 555-010-2233 #"), storeName("  "), storeName(null)]).toEqual(["Corner Market", null, null]);
    expect([stateCode("tx"), stateCode("Texas"), stateCode("XX"), stateCode(null)]).toEqual(["TX", null, null, null]);
  });
  it.each([["2026-12-31", "2026-12-31"], ["2026-01-02", "2026-01-02"], ["2027-01-01", null], ["2025-12-01", null], ["2026-02-30", null], ["12/30/2026", null], [null, null]])("reads the day %j as %j", (raw, day) => expect(receiptDay(raw, TODAY)).toBe(day));
  it("makes lines to check: no size is guessed, but the common pack is offered", () => {
    const draft = draftOf({ store: "WAL*MART #1234", state: "tx", date: "2026-12-30", lines: [
      { name: "Bananas", paid: 1.386, count: 3, size: 2.31, unit: "lb", weighed: true }, { name: "Large eggs", paid: 2.99, count: 1, size: null, unit: null, weighed: false },
      { name: "Avocados", paid: 1.98, count: 2, size: 1, unit: "each", weighed: true }, { name: "Coupon", paid: -1, count: 1, size: null, unit: null, weighed: false },
      { name: "Shampoo", paid: 5, count: 1, size: 12, unit: "fl_oz", weighed: false }, { name: "Granola", paid: 4, count: 0.5, size: 0, unit: "oz", weighed: false }] }, PRICES, TODAY);
    expect(draft).toEqual({ store: "Walmart", chain: "Walmart", state: "TX", date: "2026-12-30", full: false, lines: [
      { name: "Bananas", paid: 1.39, count: 1, size: 2.31, unit: "lb", weighed: true, common: null },
      { name: "Large eggs", paid: 2.99, count: 1, size: null, unit: null, weighed: false, common: { size: 12, unit: "each" } },
      { name: "Avocados", paid: 1.98, count: 2, size: 1, unit: "each", weighed: false, common: null },
      { name: "Granola", paid: 4, count: 1, size: null, unit: null, weighed: false, common: null }] });
  });
});

describe("the price next to the average", () => {
  it("compares the same amount", () => {
    expect(ratio(line("Bananas", 1.2, 2, "lb", { weighed: true }))).toBe(1);
    expect(ratio(line("Large eggs", 4.5, 18, "each")), "18 at three dollars a dozen").toBe(1);
    expect(ratio(line("Whole milk", 3, 128, "fl_oz"))).toBeCloseTo(0.75, 2);
    expect(ratio(line("Whole milk", 6, 64, "fl_oz", { count: 2 })), "two half gallons").toBeCloseTo(1.5, 2);
    expect(ratio(line("Ground coffee", 6.75, 12, "oz")), "beans in the bag, not cups").toBeCloseTo(1, 2);
  });
  it("weighs a piece with its peel, and does not take one milk for an amount", () => {
    const one = ratio(line("Avocados", 1, 1, "each"));
    expect(one).toBeGreaterThan(0.5); expect(ratio(line("Avocados", 2, 1, "each", { count: 2 }))).toBe(one);
    expect(ratio(line("Milk", 4, 1, "each"))).toBeNull();
  });
  it("takes a can for a can", () => {
    expect(againstAverage(line("Black beans", 0.9, 15.5, "oz"), PRICES)?.key).toBe("ers:Canned:Black beans");
    expect(againstAverage(line("Black beans", 1.6, 1, "lb"), PRICES)?.key).toBe("APU0000714233");
    for (const [size, unit] of [[439, "g"], [29, "oz"]] as const) expect(againstAverage(line("Black beans", 1.5, size, unit), PRICES)?.key).toBe("ers:Canned:Black beans");
    for (const name of ["Black beans, dry", "Dried black beans"]) expect(againstAverage(line(name, 1.5, 15, "oz"), PRICES)?.key).not.toBe("ers:Canned:Black beans");
  });
  it("takes a bag from the freezer, and a fresh one, for no can", () => {
    const usd = { "ers:Canned:Corn": 1.2, "ers:Frozen:Corn": 2, "ers:Canned:Green beans": 1.1, "ers:Fresh:Green beans": 2.4 }, key = (name: string, size: number) => againstAverage(line(name, 1.5, size, "oz"), { ...PRICES, usd })?.key;
    expect([key("Frozen corn", 15), key("Corn", 15), key("Green beans", 14.5), key("Fresh green beans", 15)]).toEqual(["ers:Frozen:Corn", "ers:Canned:Corn", "ers:Canned:Green beans", "ers:Fresh:Green beans"]);
  });
  it("gives nothing for a food with no average, or a price that is far off", () => {
    expect(ratio(line("Oat milk", 4, 64, "fl_oz"))).toBeNull();
    expect(ratio(line("Bananas", 13.9, 2.31, "lb"))).toBeNull(); expect(ratio(line("Bananas", 0.1, 2.31, "lb"))).toBeNull();
  });
  it("says how the store stands from three foods on, each counted once", () => {
    const at = (key: string, r: number) => ({ key, ratio: r });
    expect(receiptLevel([at("a", 0.8), at("b", 0.8), at("b", 0.8)])).toBeNull();
    expect(receiptLevel([at("a", 0.8), at("b", 0.8), at("c", 0.8), at("c", 0.8)])).toEqual({ percent: -20, foods: 3 });
    expect(receiptLevel([at("a", 2), at("b", 0.5), at("c", 1)]), "twice and half cancel out").toEqual({ percent: 0, foods: 3 });
  });
});

describe("the line in the price book", () => {
  it.each([
    ["pieces", line("Large eggs", 3, 12, "each"), { basis: "each", amount: 0.25, quantity: 1, unit: "each" }],
    ["a weight", line("Bananas", 1.2, 2, "lb", { weighed: true }), { basis: "per_weight", amount: 0.6, quantity: 1, unit: "lb" }],
    ["packs", line("Whole milk", 6, 64, "fl_oz", { count: 2 }), { basis: "package", amount: 3, quantity: 64, unit: "fl_oz" }],
  ] as const)("keeps the price of %s", (_, l, quote) => { expect(quoteOf(l)).toEqual(quote); expect(VALID_BASIS_UNITS[quote.basis]).toContain(quote.unit); });
  it("costs as much again when the same is bought", () => {
    const quote = { ...quoteOf(line("Large eggs", 3, 12, "each")), id: "q", key: "k", storeId: null, storeName: null, gramsPerUnit: null, currency: "USD", source: "receipt", observedAt: "", createdAt: "" } as const;
    expect(costOfNet(600, quote, 50)).toBe(3);
  });
});
