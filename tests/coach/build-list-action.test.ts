/** "Build my shopping list for this week": what the server reads, when it waits, and what a whole turn hands to the phone. */
import { describe, expect, it, vi } from "vitest";
import { actionSpecFor, claimsAction, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { listLast } from "@/lib/coach/actions/build-shopping-list";
import { LIST_WAITS } from "@/lib/server/coach-turn/early-list";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" }, KIND = "build_shopping_list";
const read = (...numericArgs: number[]) => coachActionWireSchemaFor("2027-03-08").safeParse({ kind: KIND, numericArgs });
const ground = async (...args: number[]) => { const { actions, clarifications } = await groundActions("u1", [read(...args).data] as never, NO_RULES, groundPorts() as never); return { actions, said: clarifications }; };

describe("what the server reads", () => {
  it("a week when they name no days, and no people when they name none", async () => {
    for (const args of [[], [0, 0], [7]]) expect(await ground(...args)).toEqual({ said: [], actions: [{ kind: KIND, days: 7, actionId: expect.any(String), flagged: [] }] });
    expect((await ground(3, 4)).actions).toMatchObject([{ days: 3, people: 4 }]);
  });
  it("says what is too much, and makes no list", async () => {
    expect(await ground(30)).toEqual({ actions: [], said: ["I can put the next 14 days on your shopping list at most, so nothing changed. How many days do you want?"] });
    expect(await ground(7, 60)).toEqual({ actions: [], said: ["I can count for 30 people at most, so nothing changed. For how many people do you shop?"] });
  });
  it("tells what the card is for", () => {
    const { card, history } = actionSpecFor(KIND)!, a = { kind: KIND, days: 7, people: 2, actionId: "a", flagged: [] } as never;
    expect([card.title(a), history(a)]).toEqual(["Your shopping list for 7 days", " for 7 days, 2 people"]);
  });
});

describe("the list comes from the plan", () => {
  const list = { kind: KIND, days: 7 };
  it.each<[string, object[], object[]]>([
    ["after a change that is saved at once", [list, { kind: "set_slot_meal", date: "2027-03-08" }], [{ kind: "set_slot_meal", date: "2027-03-08" }, list]],
    ["once", [list, { ...list, days: 3 }], [{ ...list, days: 3 }]],
    ["and leaves other answers alone", [{ kind: "log_water" }], [{ kind: "log_water" }]],
  ])("%s", (_name, asked, want) => { expect(listLast(asked as { kind: string }[])).toEqual(want); });
});

it("an answer that says it made the list needs the action, and a list in the words does not", () => {
  for (const text of ["Built your shopping list for the week.", "I've put together your grocery list.", "I made a shopping list from your plan!", "I put your shopping list together.", "Your shopping list for the week is ready on the Shop page.", "Making your list from the next 7 days of your plan."]) expect(claimsAction(text), text).toBe(true);
  for (const text of ["I made you a shopping list: eggs, rice and oats.", "Should I say I made your shopping list?", "I\u2019ve put together a grocery list for the week.\n\n- Eggs\n- Rice", "I made a shopping list with eggs, rice and oats.", "Is your shopping list ready?", "Your shopping list has 4 foods."]) expect(claimsAction(text), text).toBe(false);
});

it("hands the list to the phone in a turn, and says why there is none", async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  const turn = async (user: string, text: string, actions: object[]) => {
    const out = await runFakeTurn(makeFakeDb({} as never).client, user, { threadId: null, messageId: crypto.randomUUID(), text: "build my shopping list for this week", now: "2027-03-08T18:00:00.000Z", tz: "UTC" } as never, {
      generate: vi.fn().mockResolvedValue({ kind: "final", text, actions }) as never, ports: { ...emptyCoachPorts, ...groundPorts(), dayTotals: async () => ({ local_date: "2027-03-08", nutrients: [] }) } as never, now: () => 0,
    }) as unknown as { actions: { kind: string }[]; messages: { role: string; content: string }[] };
    return { kinds: out.actions.map((a) => a.kind), answer: out.messages.findLast((m) => m.role === "assistant")!.content };
  };
  const said = "Making your list from the next 7 days of your plan. You find it on the Shop page.";
  try {
    expect(await turn("u-b1", said, [{ kind: KIND, numericArgs: [7, 0] }])).toEqual({ kinds: [KIND], answer: said });
    const waits = await turn("u-b2", "Set your targets, and made your list.", [{ kind: KIND, numericArgs: [7, 0] }, { kind: "set_targets", numericArgs: [2300, 0], stringArgs: ["training"] }]);
    expect(waits.kinds).toEqual(["set_targets"]); expect(waits.answer).toContain(LIST_WAITS); expect(waits.answer).not.toContain("made your list");
    const unit = await turn("u-b3", said, [{ kind: KIND, numericArgs: [7, 0] }, { kind: "log_water", numericArgs: [300] }]); expect(unit.kinds).toEqual(["log_water", KIND]);
    const refused = await turn("u-b4", said, [{ kind: KIND, numericArgs: [7, 0] }, { kind: "delete_entry", entryId: "99999999-9999-4999-8999-999999999999" }]); expect(refused.kinds).toEqual([KIND]); expect(refused.answer).not.toContain(LIST_WAITS);
  } finally { vi.unstubAllEnvs(); }
});
