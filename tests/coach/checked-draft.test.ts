/** The preview of a reply for an account with food rules: a sentence shows only after the food check has read it. */
import { describe, expect, it, vi } from "vitest";
import type { FoodHit } from "@/lib/coach/executors";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import { previewStream, sentenceStream } from "@/lib/server/coach-turn/checked-draft";
import { newModelState } from "@/lib/server/coach-turn/model-state";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { replyCheckPorts, type ReplyCheckPorts } from "@/lib/server/reply-check";
import { deferred } from "@/tests/coach/_w4c1_helpers";
import { allowedHit, evEntry, foodHit, refId } from "./_w4c3_reply_harness";

const raw = (text: string, done = false, kind = "final") => `{"kind":"${kind}","calls":[],"actions":[],"suggestions":[],"text":${JSON.stringify(text).slice(0, done ? undefined : -1)}`;
const settle = () => new Promise((done) => setTimeout(done, 5));

describe("sentenceStream", () => {
  const open = () => {
    const sent: string[] = [], asked: { text: string; answer: ReturnType<typeof deferred<boolean>> }[] = [];
    const stream = sentenceStream((text) => sent.push(text), (text) => { const answer = deferred<boolean>(); asked.push({ text, answer }); return answer.promise; });
    const answers = async (at: number, passed: boolean) => { asked[at].answer.resolve(passed); await settle(); };
    return { sent, asked, stream, answers };
  };
  it("shows what the check has passed, to the letter, and nothing before", async () => {
    const { sent, asked, stream, answers } = open();
    for (const text of ["You have 40 g", "You have 40 g left. Ha", "You have 40 g left. Have so"]) stream.onText(raw(text));
    expect([asked.map((x) => x.text), sent]).toEqual([["You have 40 g left."], []]);
    await answers(0, true); expect(sent).toEqual(["You have 40 g left."]);
    stream.onText(raw("You have 40 g left. Have some oats.", true)); await answers(1, true);
    expect(sent).toEqual(["You have 40 g left.", "You have 40 g left. Have some oats."]);
  });
  it("checks one at a time, and then all that is there by then", async () => {
    const { sent, asked, stream, answers } = open();
    for (const text of ["One. ", "One. Two. ", "One. Two. Three. "]) stream.onText(raw(text));
    await answers(0, true); expect(asked.map((x) => x.text)).toEqual(["One.", "One. Two. Three."]);
    await answers(1, true); expect(sent).toEqual(["One.", "One. Two. Three."]);
  });
  it.each(["does not pass", "cannot be checked"])("takes the words back when a later sentence %s, and shows no more of that reply", async (how) => {
    const { sent, asked, stream, answers } = open();
    stream.onText(raw("Sure. ")); await answers(0, true); stream.onText(raw("Sure. Have shrimp. "));
    if (how === "does not pass") await answers(1, false); else { asked[1].answer.reject(new Error("down")); await settle(); }
    stream.onText(raw("Sure. Have shrimp. Or oats. ")); await settle();
    expect([sent, asked.length]).toEqual([["Sure.", ""], 2]);
  });
  it("starts anew when the model writes the reply again, and forgets the check of the old one", async () => {
    const { sent, asked, stream, answers } = open();
    stream.onText(raw("Have shrimp. ")); stream.reset(); stream.onText(raw("Have oats. ")); await answers(0, true);
    expect([sent, asked.map((x) => x.text)]).toEqual([[], ["Have shrimp.", "Have oats."]]);
    await answers(1, true); expect(sent).toEqual(["Have oats."]); stream.onText(""); expect(sent).toEqual(["Have oats.", ""]);
  });
  it("shows nothing of a tool step, and nothing after the turn is over", async () => {
    const { sent, asked, stream, answers } = open();
    stream.onText(raw("Looking. ", true, "tool")); expect(asked).toEqual([]);
    stream.onText(raw("Have oats. ")); stream.close(); await answers(0, true); stream.onText(raw("Have oats. Now. ")); stream.reset();
    expect([sent, asked.length]).toEqual([[], 1]);
  });
});

describe("previewStream", () => {
  const seen = { checkedAllergens: ["shellfish"] };
  const FOODS: Record<string, FoodHit> = {
    shrimp: foodHit({ name: "Shrimp", foodRefId: refId(2), allergenTags: ["shellfish"], ...seen }), oats: allowedHit("Oats", { foodRefId: refId(3), ...seen }),
    rice: allowedHit("Rice", { foodRefId: refId(4), ...seen, prefStatus: "avoid" }), curry: foodHit({ name: "Curry", foodRefId: refId(5) }),
  };
  const down = async () => { throw new Error("down"); };
  const start = (over: { profile?: Partial<ConstraintProfile>; diet?: TurnKit["dietFlags"]; question?: string; ports?: Partial<ReplyCheckPorts>; evidence?: TurnKit["foodEvidence"] } = {}) => {
    const sent: string[] = [], searchFoods = vi.fn(async (_user: string, query: string) => Object.entries(FOODS).flatMap(([name, hit]) => query.includes(name) ? [hit] : []));
    const turn = { userId: "u1", question: over.question ?? "what can I eat?", replyDeadlineAt: Date.now() + 10_000, clock: { date: "2027-03-08" }, deps: { draft: (text: string) => { sent.push(text); } } };
    const kit = { profile: { ...EMPTY_PROFILE, ...over.profile }, dietFlags: over.diet ?? [], foodEvidence: over.evidence ?? {},
      replyPorts: { ...replyCheckPorts(searchFoods, [], over.diet), foodEvidence: async () => new Map(), hasAvoidFoods: async () => false, ...over.ports } };
    const stream = previewStream(turn as unknown as OpenTurn, kit as unknown as TurnKit, newModelState([], 0));
    const write = async (...texts: string[]) => { for (const text of texts) { stream.onText(raw(text)); await settle(); } };
    return { sent, stream, write, searchFoods };
  };
  const SHELLFISH = { avoid_allergens: ["shellfish"] };

  it("shows a reply that fits the food rules sentence by sentence", async () => {
    const { sent, write } = start({ profile: SHELLFISH });
    await write("You have 40 g of protein left", "You have 40 g of protein left. Have o", "You have 40 g of protein left. Have oats. ");
    expect(sent).toEqual(["You have 40 g of protein left.", "You have 40 g of protein left. Have oats."]);
  });
  it.each([["a food that is against them", "Have shrimp. "], ["the allergen by its name", "Shellfish is fine. "], ["a food that nobody has checked", "Have curry. "]])("never shows %s", async (_n, text) => {
    const { sent, write } = start({ profile: SHELLFISH });
    await write("Have oa", `Have oats. ${text}`, `Have oats. ${text}Enjoy. `);
    expect(sent).toEqual([]);
  });
  it("shows no yes to a question about a food that is against them", async () => {
    const { sent, write } = start({ profile: SHELLFISH, question: "can I have the shrimp tonight?" });
    await write("Yes, that is fine. "); expect(sent).toEqual([]);
    const after = start({ profile: SHELLFISH, question: "I had a long hard busy day at work, then trained legs with a friend. Can I have the curry tonight?" });
    await after.write("Yes, that is fine. "); expect(after.sent, "a food that nobody has checked, late in a long question").toEqual([]);
    const many = start({ profile: SHELLFISH, question: "I slept well. ".repeat(6) }); await many.write("Good. "); expect(many.sent).toEqual([]);
  });
  it.each<[string, string, string[]]>([
    ["shows the words beside a card with a food of this turn", `"actions":[],"suggestions":[{"name":"Oats","foodRefId":"${refId(3)}","grams":80}],`, ["This one fits your rules."]],
    ["shows nothing beside a card that nobody has checked", `"actions":[],"suggestions":[{"name":"Curry","foodRefId":null,"grams":80}],`, []],
    ["shows nothing beside a shopping list with a food that is against them", `"actions":[{"kind":"add_to_shopping_list","names":["shrimp"]}],"suggestions":[],`, []],
    ["shows nothing before it is known which cards come", `"actions":[],`, []],
  ])("%s", async (_n, beside, expected) => {
    const { sent, stream } = start({ profile: SHELLFISH, evidence: { Oats: evEntry({ foodRefId: refId(3), ...seen }) } });
    stream.onText(`{"kind":"final","calls":[],${beside}"text":"This one fits your rules. `); await settle();
    expect(sent).toEqual(expected);
  });
  it("checks the reply for an Avoid list too, and shows words as they come when there is none", async () => {
    const listed = start({ ports: { hasAvoidFoods: async () => true } }); await listed.write("Have oats. ", "Have oats. Or ri", "Have oats. Or rice. ");
    expect(listed.sent).toEqual(["Have oats.", ""]);
    const none = start(); await none.write("Have oats or ri"); expect(none.sent).toEqual(["Have oats or"]);
  });
  it("shows nothing until the Avoid list is read, and then what is there", async () => {
    const list = deferred<boolean>(), { sent, stream, write } = start({ ports: { hasAvoidFoods: () => list.promise } });
    await write("Have oats. "); stream.flush(); expect(sent).toEqual([]);
    list.resolve(false); await settle(); expect(sent).toEqual(["Have oats."]);
  });
  it.each<[string, Partial<ReplyCheckPorts>, Partial<ConstraintProfile>]>([
    ["the Avoid list", { hasAvoidFoods: down }, {}], ["the foods", { searchFoods: down }, SHELLFISH], ["the rules", { profileRules: down }, SHELLFISH],
  ])("shows nothing when %s cannot be read", async (_n, ports, profile) => {
    const { sent, write } = start({ ports, profile }); await write("Have oats. ", "Have oats. Enjoy. "); expect(sent).toEqual([]);
  });
  it("reads the foods again in the next round when one read failed", async () => {
    let fails = 1; const { sent, stream, write } = start({ profile: SHELLFISH, question: "Hi.", ports: { searchFoods: async (_user, query) => { if (query === "oats" && fails-- > 0) throw new Error("down"); return query === "oats" ? [FOODS.oats] : []; } } });
    await write("Have oats. "); expect(sent).toEqual([]); stream.reset(); await write("Have oats. "); expect(sent.at(-1)).toBe("Have oats.");
  });
  it("checks a diet choice of the setup", async () => {
    const { sent, write } = start({ diet: ["vegan"] }); await write("You slept well. ", "You slept well. Have shrimp. ");
    expect(sent).toEqual(["You slept well.", ""]);
  });
  it("looks a food up once, however many sentences name it", async () => {
    const { write, searchFoods } = start({ profile: SHELLFISH }); await write("Have oats. ", "Have oats. Oats are filling. ", "Have oats. Oats are filling. More oats. ");
    expect(searchFoods.mock.calls.filter(([, query]) => query === "oats")).toHaveLength(1);
  });
  it("does nothing without a phone that listens", () => {
    const stream = previewStream({ deps: {} } as OpenTurn, {} as TurnKit, newModelState([], 0));
    expect(() => { stream.onText(raw("x")); stream.reset(); stream.flush(); stream.close(); }).not.toThrow();
  });
});
