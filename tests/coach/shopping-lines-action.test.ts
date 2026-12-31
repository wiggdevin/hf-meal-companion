/** "Got the milk, take the bread off the list": what the server reads, which lines it finds, and that the words of the answer pass the food check. */
import { describe, expect, it, vi } from "vitest";
import { claimsAction, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { MAX_LINES } from "@/lib/coach/actions/change-shopping-list";
import { shoppingItemNames, withoutShoppingConfirmations } from "@/lib/coach/shopping-confirmation";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const PERIOD = "11111111-1111-4111-8111-111111111111", idOf = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
const NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" };
const row = (n: number, name: string, over: object = {}) => ({ id: idOf(n), name, manual: true, checked: false, ...over });
const LIST = [row(1, "Whole milk"), row(2, "Oat milk", { checked: true }), row(3, "Rice, white", { manual: false }), row(4, "Bread"), row(5, "Eggs", { manual: false }), row(6, "eggs"), row(7, "Apples", { checked: true })];
const read = (...wishes: string[]) => coachActionWireSchemaFor("2027-03-08").safeParse({ kind: "change_shopping_list", stringArgs: wishes });
const ground = async (wishes: string[], lines: object[] | null = LIST) => {
  const shopLines = async () => lines && { periodId: PERIOD, lines };
  const { actions, clarifications } = await groundActions("u1", [read(...wishes).data] as never, NO_RULES, { ...groundPorts(), shopLines } as never);
  return { lines: (actions as unknown as { lines: object[] }[]).flatMap((a) => a.lines), said: clarifications };
};

describe("what the server reads", () => {
  it("one string for each change", () => {
    expect(read("tick: milk", "Untick the eggs", "remove: bread", "rename: milk > oat milk", "note: rice > 2 bags", "note: rice >").data).toEqual({ kind: "change_shopping_list", wishes: [
      { does: "tick", name: "milk" }, { does: "untick", name: "the eggs" }, { does: "remove", name: "bread" }, { does: "rename", name: "milk", to: "oat milk" }, { does: "note", name: "rice", to: "2 bags" }, { does: "note", name: "rice", to: "" }] });
    expect(read("buy milk", "rename: milk").data).toEqual({ kind: "change_shopping_list", wishes: [], unread: ["buy milk", "rename: milk"] });
    expect([read().success, read(" ").success]).toEqual([false, false]);
  });
});

describe("the lines that it finds", () => {
  it("a line by its short name, and the one without a tick first", async () => {
    expect(await ground(["tick: milk", "remove: bread"])).toEqual({ said: [], lines: [{ lineId: idOf(1), name: "Whole milk", checked: true }, { lineId: idOf(4), name: "Bread", remove: true }] });
    expect(await ground(["untick: milk"])).toEqual({ said: [], lines: [{ lineId: idOf(2), name: "Oat milk", checked: false }] });
    expect(await ground(["tick: rice"])).toMatchObject({ lines: [{ lineId: idOf(3) }] }); expect(await ground(["tick: my bread"])).toMatchObject({ lines: [{ lineId: idOf(4) }] });
  });
  it("one line gets all its changes at once", async () => {
    expect(await ground(["rename: bread > rye bread", "note: bread > sliced", "tick: bread"])).toEqual({ said: [], lines: [{ lineId: idOf(4), name: "Bread", rename: "rye bread", note: "sliced", checked: true }] });
    expect((await ground(["note: bread >"])).lines).toEqual([{ lineId: idOf(4), name: "Bread", note: null }]);
  });
  it("the same food twice, everything, and all that is ticked", async () => {
    expect((await ground(["tick: eggs"])).lines).toHaveLength(2);
    expect((await ground(["tick: everything"])).lines).toHaveLength(5); expect((await ground(["untick: all"])).lines).toHaveLength(2);
    for (const all of [["tick: everything", "untick: milk"], ["untick: milk", "tick: everything"]]) expect((await ground(all, [row(1, "Whole milk"), row(4, "Bread")])).lines).toEqual([{ lineId: idOf(4), name: "Bread", checked: true }]);
    expect((await ground(["remove: ticked"])).lines).toEqual([{ lineId: idOf(2), name: "Oat milk", remove: true }, { lineId: idOf(7), name: "Apples", remove: true }]);
  });
  it.each<[string, string]>([
    ["tick: butter", "I could not find butter on your shopping list."],
    ["note: milk > 2 cartons", "\"milk\" can be Whole milk or Oat milk. Which one do you mean?"],
    ["remove: rice", "Rice, white is on the list for the meals that you planned, so I did not remove it. I can tick it off."],
    ["rename: rice > brown rice", "Rice, white is on the list for the meals that you planned, so the name stays. I can put a note on it."],
    ["tick: apples", "Apples is that way already."], ["buy milk", "I could not read \"buy milk\", so I left that out."],
  ])("says why nothing changed: %s", async (wish, line) => { expect(await ground([wish])).toEqual({ lines: [], said: [line] }); });
  it.each([["butter", "Peanut butter"], ["the cream", "Ice cream"], ["potatoes", "Sweet potatoes"]])("does not take another food off the list for %s", async (said, name) => {
    const ask = { lines: [], said: [`I could not find ${said.replace("the ", "")} on your shopping list. Do you mean ${name}?`] };
    expect(await ground([`remove: ${said}`], [row(1, name)])).toEqual(ask); expect(await ground([`rename: ${said} > ghee`], [row(1, name)])).toEqual(ask);
  });
  it.each([["milk", "Whole milk"], ["bread", "Sliced white bread"], ["milk", "2% milk"], ["almonds", "Nuts, almonds"], ["eggs", "Free-range eggs"], ["rice", "Basmati rice"], ["olive oil", "Extra virgin olive oil"]])("but takes %s for %s", async (said, name) => { expect((await ground([`remove: ${said}`], [row(1, name)])).lines).toEqual([{ lineId: idOf(1), name, remove: true }]); });
  it("does what it can, and says the rest", async () => {
    expect(await ground(["tick: bread", "tick: butter"])).toEqual({ lines: [{ lineId: idOf(4), name: "Bread", checked: true }], said: ["I could not find butter on your shopping list."] });
  });
  it("says so when two wishes take each other back", async () => {
    expect(await ground(["tick: bread", "untick: bread"])).toEqual({ lines: [], said: ["Those wishes take each other back, so nothing changed on your list."] });
  });
  it("says when there is no list, when it cannot be read, and when it is too much at once", async () => {
    for (const none of [null, []]) expect(await ground(["tick: milk"], none)).toEqual({ lines: [], said: ["There is nothing on your shopping list for today, so there is nothing to change."] });
    const quiet = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken = await groundActions("u1", [read("tick: milk").data] as never, NO_RULES, { ...groundPorts(), shopLines: async () => { throw new Error("down"); } } as never); quiet.mockRestore();
    expect(broken).toMatchObject({ actions: [], clarifications: ["I could not read your shopping list just now, so I changed nothing. Please ask me again."] });
    expect(await ground(["tick: everything"], Array.from({ length: MAX_LINES + 1 }, (_, n) => row(n, `Food ${n}`)))).toEqual({ lines: [], said: [`That is ${MAX_LINES + 1} lines, and I can change ${MAX_LINES} at once. Tell me which ones, or do it on the Shop page.`] });
  });
});

describe("the words of the answer", () => {
  const actions = [{ kind: "change_shopping_list", wishes: [{ does: "tick", name: "milk" }, { does: "remove", name: "bread" }, { does: "rename", name: "butter", to: "vegan butter" }] }];
  it.each(["Ticked off the milk and removed the bread.", "Done, I have ticked the milk.", "The bread is no longer on your list, and I\u2019ve crossed off the milk!", "Renamed butter to vegan butter.", "I\u2019ve ticked off the milk now.", "Ticked off the milk for you.", "The bread is off your list.", "Everything except the bread is ticked."])(
    "tell only what happened, so a food rule does not hold them: %s", (text) => { expect(withoutShoppingConfirmations(text, actions)).toBe(""); });
  it("know a line by its short name", () => { expect(withoutShoppingConfirmations("Ticked off the milk.", [{ kind: "change_shopping_list", lines: [{ name: "Whole milk", checked: true }] }])).toBe(""); });
  it.each(["Noted 2 cartons on the milk.", "I added a note to the milk: 2 cartons."])("know an amount that is noted: %s", (text) => {
    for (const change of [{ wishes: [{ does: "note", name: "milk", to: "2 cartons" }] }, { lines: [{ name: "Whole milk", note: "2 cartons" }] }]) expect(withoutShoppingConfirmations(text, [{ kind: "change_shopping_list", ...change }])).toBe("");
  });
  it.each(["Ticked off the milk. I checked, and the milk is okay.", "Put milk on the bread, as noted.", "Noted: have it with cheese.", "OK, noted: milk is fine."])("are checked when they call a food okay, or tell a note: %s", (text) => {
    const all = [{ kind: "change_shopping_list", wishes: [{ does: "tick", name: "milk" }, { does: "tick", name: "bread" }, { does: "note", name: "bread", to: "have it with cheese" }] }];
    expect(withoutShoppingConfirmations(text, all)).toContain(text.split(". ").at(-1));
  });
  it.each(["Have the milk.", "Ticked off the milk, and cheese is a good snack.", "Milk is fine for you.", "Removed the cheese.", "The milk is for you, noted.", "The milk is marked for you."])(
    "are checked when they say more: %s", (text) => { expect(withoutShoppingConfirmations(text, actions)).toBe(text); });
  it("a new name is a food that comes on the list", () => { expect(shoppingItemNames(actions)).toEqual(["vegan butter"]); expect(shoppingItemNames([{ kind: "change_shopping_list", lines: [{ name: "Butter", rename: "ghee" }] }])).toEqual(["ghee"]); });
  it("are a claim when nothing is done", () => { for (const text of ["Ticked off the milk.", "I've renamed the bread."]) expect(claimsAction(text), text).toBe(true); for (const text of ["I checked your list.", "Ticked off: milk and eggs. Still to buy: bread.", "Checked off another week of training, great job!"]) expect(claimsAction(text), text).toBe(false); });
});

it("hands the lines over in a turn, also to somebody who avoids milk, and says what it could not do", async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  const searchFoods = async (_user: string, q: string) => (/milk/i.test(q) ? [{ foodRefId: idOf(90), name: "Milk", brand: null, kcalPer100g: 60, prefStatus: null, allergenTags: ["dairy"], category: null }] : []);
  const turn = async (user: string, text: string, stringArgs: string[]) => {
    const db = makeFakeDb({ tables: { constraint_profiles: [{ user_id: user, rev: 1, ...NO_RULES, avoid_allergens: ["dairy"] }] } } as never);
    const out = await runFakeTurn(db.client, user, { threadId: null, messageId: crypto.randomUUID(), text: "got the milk", now: "2027-03-08T18:00:00.000Z", tz: "UTC" } as never, {
      generate: vi.fn().mockResolvedValue({ kind: "final", text, actions: [{ kind: "change_shopping_list", stringArgs }] }) as never,
      ports: { ...emptyCoachPorts, ...groundPorts(), searchFoods, dayTotals: async () => ({ local_date: "2027-03-08", nutrients: [] }) } as never, now: () => 0,
    }) as unknown as { actions: { kind: string; lines?: object[] }[]; messages: { role: string; content: string }[] };
    return { kinds: out.actions.map((a) => a.kind), lines: out.actions.flatMap((a) => a.lines ?? []), answer: out.messages.findLast((m) => m.role === "assistant")!.content };
  };
  shop.mockResolvedValue({ periodId: PERIOD, lines: LIST });
  try {
    expect(await turn("u-s1", "Ticked off the milk.", ["tick: milk"])).toMatchObject({ kinds: ["change_shopping_list"], answer: "Ticked off the milk." });
    const none = await turn("u-s2", "Ticked off the butter.", ["tick: butter"]); expect(none.kinds).toEqual([]); expect(none.answer).toContain("I could not find butter on your shopping list."); expect(none.answer).not.toContain("Ticked off");
    expect((await turn("u-s3", "Ticked off the milk. Have some milk.", ["tick: milk"])).answer).not.toContain("Have some milk");
    // The new name breaks a food rule, and another wish finds no line: the bread keeps its name, and gets its tick.
    const both = await turn("u-s4", "Renamed the bread and ticked off the jam.", ["rename: bread > milk", "tick: jam", "tick: bread"]);
    expect(both.lines).toEqual([{ lineId: idOf(4), name: "Bread", checked: true }]); expect(both.answer).toContain("I did not rename Bread to milk: I could not confirm it fits your food rules.");
    expect((await turn("u-s5", "Renamed the bread.", ["rename: bread > milk", "tick: jam"])).kinds).toEqual([]);
  } finally { vi.unstubAllEnvs(); }
});
const shop = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/coach-shopping", async (o) => ({ ...(await o<object>()), shopLinesNow: shop }));
