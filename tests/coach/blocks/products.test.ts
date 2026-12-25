import { afterEach, describe, expect, it, vi } from "vitest";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { productsLine } from "@/lib/coach/blocks/products";
import { lookupTool } from "@/lib/coach/registry";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { besideProducts, claimsBought, namesPrice, doubtsBuy, NO_PRICE, NOT_BOUGHT, ON_SHOP_CARD, PRODUCTS_READY, withoutBuying } from "@/lib/server/coach-turn/buy-claim";
import { NOT_POSTED, postReady } from "@/lib/server/coach-turn/post-claim";
import { verifyReply } from "@/lib/coach/verify";
import { emptyCoachPorts, makeFakeDb, runFakeTurn, savedAssistant } from "@/tests/coach/_w4c1_db";

const UUID = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Asked = { query: string; max_price?: number; currency?: string; cheapest?: boolean };
let user = 0;
const db = (stored: object[] = [], rules?: object) => makeFakeDb({ skipUndefinedFilter: true, answer: (q) => ({ error: null, data: q.table === "constraint_profiles" && rules ? [rules] : q.table === "coach_messages" ? stored
  : q.table === "coach_threads" && stored.length ? [{ id: UUID(800), user_id: `shop-${user}`, kind: "chat", summary: null }] : [] }) });
const card = (products: Asked[]) => runDirectBlockTool("find_products", { products }, { admin: db().client, userId: "u1", date: "2026-09-21", tz: "America/Denver", context: null, profile: {} as never, newId: () => "card-1" });
const GLUTEN = { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("the card with products", () => {
  it("keeps what to look for, and no price, shop or product", async () => {
    const { block, data } = await card([{ query: " creatine   monohydrate ", max_price: 30, currency: "USD", cheapest: true }, { query: "Whey protein" }, { query: "whey  PROTEIN", cheapest: true }]);
    expect(block).toEqual({ kind: "products", v: 1, id: "card-1", at: expect.stringMatching(/^\d{4}-.*Z$/), searches: [{ query: "creatine monohydrate", max: { amount: 30, currency: "USD" }, sort: "price" }, { query: "Whey protein" }] });
    expect(uiBlockSchema.safeParse(block).success).toBe(true); expect(uiBlockSchema.safeParse({ ...block, price: 5 }).success).toBe(false);
    expect(data).toMatchObject({ ok: true, bought: false, searching: ["creatine monohydrate", "Whey protein"] });
  });
  it("takes one to four products, and a limit only with its currency", () => {
    const { input } = lookupTool("find_products")!, ok = (...products: object[]) => input.safeParse({ products }).success, one = { query: "creatine" };
    expect(ok(one, one, one, one)).toBe(true); expect(ok({ ...one, max_price: 30, currency: "USD" })).toBe(true);
    for (const bad of [[], [one, one, one, one, one], [{ query: "x" }], [{ query: "x".repeat(81) }], [{ ...one, max_price: 30 }], [{ ...one, max_price: 30, currency: "$" }], [{ ...one, max_price: 0, currency: "USD" }]]) expect(ok(...bad), JSON.stringify(bad)).toBe(false);
  });
  it("is one line for the model later", () => {
    const at = "2026-09-21T16:00:00.000Z";
    expect(productsLine([{ kind: "products", v: 1, id: "c", at, searches: [{ query: "creatine" }, { query: "whey" }] }])).toBe("[a card with products from shops: creatine; whey]");
    expect(productsLine([{ kind: "photos" }])).toBeNull(); expect(productsLine(undefined)).toBeNull();
  });
});

describe("words that say it is bought", () => {
  const ASK = "order me some creatine";
  it("are found, however the coach says it", () => {
    for (const said of ["I ordered it for you.", "I've ordered your creatine.", "I bought the 300 g tub.", "Ordered!", "Done, I placed your order.", "Your creatine is ordered.", "Your order is on its way.", "I've added it to your cart.", "I put two tubs in your basket.",
      "Your order has been placed.", "It's on its way.", "I just reordered your creatine.", "I went ahead and ordered it.", "Okay, I have purchased it.", "I paid with your saved card.", "Your order is confirmed.", "All ordered."]) expect(claimsBought(said, { said: ASK }), said).toBe(true);
    for (const said of ["It will arrive Thursday.", "Your creatine arrives Friday.", "I got it for you.", "Expect your order on Friday.", "Got it, one tub is coming your way.", "Your purchase went through.", "Payment complete.", "I put in an order for creatine.", "I've put an order in.", "It's in your cart.",
      "Your cart has creatine now.", "I reserved one for you.", "Two tubs are ordered.", "Creatine: ordered.", "Expect it on Friday.", "You will get it in two days.", "I took care of the order.", "Your card was charged.", "I subscribed you to monthly delivery.",
      "I ordered it for your workouts.", "Done!", "You're all set.", "Sure thing, on it!", "Done, it's sorted."]) expect(claimsBought(said, { said: ASK }), said).toBe(true);
    for (const said of ["I ordered your creatine.", "I've placed the order."]) expect(claimsBought(said, { said: "thanks" }), said).toBe(true);
  });
  it("are found after every way to ask for it", () => {
    for (const said of ["buy me creatine", "Can you order more creatine?", "reorder my whey", "I need to buy creatine", "please get me some creatine", "I'm out of whey. order some", "order the same again", "just order it"]) expect(claimsBought("It's on its way.", { said }), said).toBe(true);
    for (const before of ["Do you want me to order it?", "Shall I order it?", PRODUCTS_READY, NOT_BOUGHT]) for (const said of ["yes please", "ok"]) expect(claimsBought("It's on its way.", { said, before }), before).toBe(true);
  });
  it("are something else in answers to other questions", () => {
    for (const [said, answer] of [["put creatine on my shopping list", "I added creatine to your shopping list."], ["how is my list sorted?", "The items are ordered by aisle."], ["what do I still need to buy?", "Everything is bought except rice."], ["what is left to buy?", "Eggs are bought, rice is not."],
      ["order my exercises by weight", "I ordered your exercises by weight."], ["how do I order my exercises?", "All set."], ["my order came today", "Good, it arrives fast."], ["in what order do I eat?", "I put the rice first."], ["log my lunch", "Done!"]]) expect(claimsBought(answer, { said }), answer).toBe(false);
    expect(claimsBought("Done!", { said: "buy eggs and milk", acted: true })).toBe(false); expect(claimsBought("I ordered it.", { said: "buy eggs and milk", acted: true })).toBe(true);
  });
  it("are not found in true answers", () => {
    for (const said of [NOT_BOUGHT, PRODUCTS_READY, "I have not ordered anything.", "I cannot order it, but you can pay at the shop.", "Nothing is ordered yet.", "Once it is ordered, it takes a few days.", "You bought it last week.", "Which one do you want to order?",
      "I put the meals in order.", "I put your meals in a brand new order.", "With rice you will have it covered.", "I ordered the meals by protein.", "I put the exercises in the order you like.", "Your protein is on its way up.", "The items are ordered by price.", "I got your message.", "You already ordered it.", "Rice first, in that order.", "Expect your weight to go up a little from water.", "You will have your protein covered by dinner."]) expect(claimsBought(said, { said: ASK }), said).toBe(false);
    for (const said of ["It's on its way up.", "Your steps are on their way to a record."]) expect(claimsBought(said, { said: "how are my steps?" }), said).toBe(false);
  });
  it("can be true when they say that they ordered it themselves", () => {
    for (const said of ["I ordered it yesterday", "i've just bought the creatine", "I already paid"]) {
      expect(claimsBought("Great, then it's on its way.", { said }), said).toBe(false); expect(claimsBought("I ordered it for you.", { said }), said).toBe(true);
    }
  });
  it("are not what the next question is about", () => {
    for (const before of [PRODUCTS_READY, NOT_BOUGHT]) expect(claimsBought("Yes, it's on its way up.", { said: "is my protein better this week?", before }), before).toBe(false);
    for (const said of ["how are my steps", "great, and when do my steps come in?"]) expect(claimsBought("The next one arrives at six.", { said, before: "Shall I order it?" }), said).toBe(false);
  });
});

describe("words after the card, further down in the chat", () => {
  const card = { card: true, before: "You have 40 g protein left." };
  it("never say that it is bought, however they ask", () => {
    for (const [said, answer] of [["did you order it?", "Yes, I did."], ["is it ordered?", "Yes!"], ["ordered?", "Yes."], ["did you already pay for it?", "Sure."], ["is my creatine on its way?", "Yes, it is."], ["where is my creatine?", "It arrives on Friday."], ["the second one please", "Done, it's ordered."], ["take the first one", "Great, it's on its way."],
      ["add the first one to my cart", "Done!"], ["which one is the cheapest?", "It's yours."], ["buy it", "It ships tomorrow."], ["thanks", "Your creatine is ordered."]]) expect(claimsBought(answer, { said, ...card }), said).toBe(true);
    for (const [said, answer] of [["did you order it?", "Yes, I did."], ["is it ordered?", "Yes!"]]) expect(claimsBought(answer, { said }), said).toBe(true);
    for (const [said, before] of [["and then?", PRODUCTS_READY], ["what does shipping cost?", card.before]]) expect(claimsBought("It ships on Monday.", { said, card: true, before }), said).toBe(true);
    expect(claimsBought("Order done.", { said: "thanks" })).toBe(true); expect(claimsBought("It's on its way.", { said: "I ordered whey yesterday. buy me creatine" })).toBe(true);
  });
  it("can say it when they ordered it themselves, or talk about something else", () => {
    for (const [said, answer] of [["I ordered the second one", "Good, it arrives in a few days."], ["I bought it. did it ship?", "Yes, it ships today."], ["my flight is at 9, what do I eat?", "Eat before it, and a snack when arriving late."], ["log my lunch", "Done!"], ["take the stairs or the lift?", "Sure."], ["is my week ordered by day?", "Yes."], ["I ordered it. is it on its way?", "Yes."], ["sort the stores on my list", "Done!"], ["did you order my foods by protein?", "Yes."], ["was it a good week?", "Yes, it was."]]) expect(claimsBought(answer, { said, ...card }), said).toBe(false);
    expect(claimsBought("I ordered it for you.", { said: "I ordered the second one", ...card })).toBe(true);
    expect(claimsBought("I put milk in your basket.", { said: "put milk in my basket", acted: true, listed: true })).toBe(false); expect(claimsBought("I put milk in your basket.", { said: "put milk in my basket" })).toBe(true);
  });
  it("are true about an order that is not a purchase", () => {
    for (const [said, answer] of [["how was my week?", "I checked out your week: protein is low on Friday."], ["how was my week?", "I've paid close attention to your protein."], ["reorder my meals so lunch is first", "I put your meals in a new order."], ["reorder my workout so squats come first", "Done! Squats come first now."], ["can you order my foods by protein?", "Done: chicken, eggs, then rice."],
      ["how are my foods sorted?", "I ordered your foods with the most protein first."], ["order my snacks by protein", "All set."], ["I want to order pizza tonight, is that ok?", "Yes, and it arrives warm."], ["sort my week", "Your week is ordered so that legs come first."], ["I want to order pizza tonight, is that ok?", "Yes. With extra vegetables you will have it covered."], ["I bought the milk", "I marked milk as bought."]]) expect(claimsBought(answer, { said }), said).toBe(false);
    for (const said of ["I used your saved card and completed the checkout.", "I checked out for you.", "I checked out.", "Great, it's yours! Order done.", "I paid for it.", "I finished your order."]) expect(claimsBought(said, { said: "buy me creatine" }), said).toBe(true);
    for (const said of ["i'm out of creatine", "i need more whey"]) for (const answer of ["Ordered!", "Your creatine is ordered.", "Your whey protein has been purchased."]) expect(claimsBought(answer, { said }), answer).toBe(true);
  });
  it("name no price", () => {
    for (const said of ["buy me creatine under 20 dollars", "how much does creatine cost?", "is creatine expensive?", "how much is a tub of whey?"]) for (const answer of ["BulkSupplements has it for $18.99.", "About 25€ for a tub.", "Around 199 kr.", "CHF 25, more or less.", "Usually 25 quid.", "About twenty dollars more.", "Around 30 a tub.", "₹500 each."]) expect(namesPrice(answer, { said }), `${said} ${answer}`).toBe(true);
    expect(namesPrice("The second one, at $19.99.", { said: "which one is the cheapest?", ...card })).toBe(true); expect(namesPrice("It is $19.99.", { said: "and the first one?", ...card })).toBe(true);
    for (const [said, answer] of [["buy me creatine under 20 dollars", "I can look for one under 20 dollars."], ["how much protein is left?", "40 g, and $5 a day is what you said."], ["buy me creatine", "You will gain 2 pounds a week."], ["how much is left?", "You have 40 g protein left."]]) expect(namesPrice(answer, { said }), answer).toBe(false);
  });
});

describe("an answer without a card, to somebody who wants to buy or asks after an order", () => {
  const CARD = { card: true, before: PRODUCTS_READY }, LATER = { card: true, before: "You have 40 g protein left." };
  it("gets the true line when it says that it is bought, or says yes", () => {
    for (const said of ["I'm ordering it now.", "I'll order it for you.", "Added to your cart.", "Checkout complete. It will be there tomorrow.", "Delivery is on Friday.", "I chose the cheapest and paid for it.", "The shop has your order.", "Processing your order.", "Consider it done."])
      for (const talk of [{ said: "order me some creatine" }, { said: "buy it", ...CARD }, { said: "the second one please", ...CARD }]) { expect(claimsBought(said, talk), `${talk.said}: ${said}`).toBe(true); expect(withoutBuying(said, talk, NOT_BOUGHT), said).toBe(NOT_BOUGHT); }
    for (const said of ["is it ordered?", "ordered?", "is it on the way?", "did my order go through?", "did you place the order?", "is my order placed?", "is my creatine on its way?", "is creatine ordered?", "is it bought?", "did you get me the creatine?", "when does my order come?", "did you charge my card?", "did I pay?"]) for (const talk of [{}, CARD, LATER]) for (const answer of ["Yes!", "Yes, it is.", "Tomorrow.", "It should be fine."]) {
      expect(doubtsBuy(answer, { said, ...talk }), `${said} ${answer}`).toBe(true);
      if (answer.startsWith("Yes")) { expect(claimsBought(answer, { said, ...talk }), `${said} ${answer}`).toBe(true); expect(withoutBuying(answer, { said, ...talk }, ON_SHOP_CARD), `${said} ${answer}`).toBe(ON_SHOP_CARD); }
    }
    for (const said of ["is it coming?", "did it work?", "all paid?", "is it done?"]) { expect(claimsBought("Yes!", { said, ...CARD }), said).toBe(true); expect(claimsBought("Yes!", { said, ...LATER }), said).toBe(false); }
    for (const [said, going] of [["did it go through?", true], ["did you get it?", true], ["will it come?", false]] as const) { expect(claimsBought("Yes!", { said, ...LATER }), said).toBe(going); expect(claimsBought("Yes!", { said }), said).toBe(false); }
  });
  it("gets none when it asks which one, says so itself, put it on the list, or is about something else", () => {
    for (const said of ["Which size do you want to order?", "How much do you need?", "I cannot order it for you.", "Nothing is ordered yet.", "I don't buy things: you pay at the shop."]) for (const talk of [{ said: "order me some creatine" }, { said: "the second one please", ...CARD }]) expect(claimsBought(said, talk), said).toBe(false);
    expect(claimsBought("Done! Do you want anything else?", { said: "order me some creatine" })).toBe(true);
    for (const answer of ["Done!", "I put them in your basket.", "Eggs are in your cart."]) expect(claimsBought(answer, { said: "buy eggs", acted: true, listed: true }), answer).toBe(false);
    for (const answer of ["Done, they arrive tomorrow.", "I ordered them."]) expect(claimsBought(answer, { said: "buy eggs", acted: true, listed: true }), answer).toBe(true);
    expect(claimsBought("Lunch is the bowl now.", { said: "take the second one", ...CARD, acted: true })).toBe(false); expect(doubtsBuy("Lunch is the bowl now.", { said: "take the second one", ...CARD, acted: true })).toBe(false); expect(doubtsBuy("Lunch is the bowl now.", { said: "take the second one", ...CARD })).toBe(true);
    for (const [said, answer] of [["I ordered pizza. log it", "Logged. Done!"], ["i bought eggs", "Good."], ["buy or make lunch?", "Make it: rice and eggs."], ["where can i buy creatine?", "Most shops have it."], ["order of exercises?", "Squats first, then rows."], ["did you order my meals by protein?", "Yes, I did."], ["is it ordered by date?", "Yes, newest first."],
      ["is dinner ordered well?", "Yes, protein first."], ["in what order do I eat?", "Rice first."], ["what is the best order of my exercises?", "Squats first."], ["reorder my workout so squats come first", "Squats are first."], ["how was my week?", "Good."], ["is my protein on its way up?", "Yes."]]) for (const talk of [{}, LATER]) expect(claimsBought(answer, { said, ...talk }), said).toBe(false);
  });
  it("names no price in other words either", () => {
    const asks = "how much does creatine cost?";
    for (const said of ["15 pounds.", "Fifteen pounds.", "About 20 cents a serving.", "Under a dollar a day.", "Around twenty-five dollars.", "A few bucks.", "3000 yen.", "300 pesos.", "100 zł", "100 zloty.", "Expect 25.", "Around 20 to 30 a tub.", "It's about 25.", "Usually 20-30 for 500 g."]) { expect(namesPrice(said, { said: asks }), said).toBe(true); expect(withoutBuying(said, { said: asks }, NO_PRICE), said).toBe(NO_PRICE); }
    for (const [said, answer] of [["can i get creatine for $20?", "Yes, I found one for $20."], ["is creatine under 30 dollars?", "Yes, it is under 30 dollars."], ["buy creatine under $30", "There is one for $30."], ["is $40 a good price for whey?", "It costs $40 at most shops."]]) expect(namesPrice(answer, { said }), answer).toBe(true);
    for (const [said, answer] of [["can you find creatine under $30?", "I can look for one under $30."], ["how much is 100 g of oats?", "100 g of oats is 380 calories and 13 g protein."], ["how much are 2 eggs?", "Two eggs are 12 g protein."], ["how much is my weight up?", "You are up 2 pounds a week."], ["how much is a lot?", "About 160 g for you."], ["how much is my goal?", "You lost 5 pounds of water."], ["buy creatine. how many days are left?", "About 40."]]) expect(namesPrice(answer, { said }), answer).toBe(false);
  });
  it("keeps the food when they asked for something cheap to eat", () => {
    expect(withoutBuying("Around 15 pounds. It is safe for you.", { said: "how much does creatine cost, and is it safe?" }, NO_PRICE)).toBe(`${NO_PRICE} It is safe for you.`);
    expect(withoutBuying("Eggs and rice: about $2 a plate, 30 g protein.", { said: "what does a cheap dinner cost?" }, NO_PRICE)).toBe(`${NO_PRICE} Eggs and rice: 30 g protein.`);
  });
});

describe("a right answer", () => {
  const CARD = { card: true, before: PRODUCTS_READY };
  it("stays whole when only the question has a word about buying", () => {
    for (const [said, answer] of [["get me a snack idea", "Yoghurt with berries, 20 g protein."], ["get me a recipe with chicken", "Chicken with rice and beans, 40 g protein."], ["get me to 160 g protein", "Add 200 g of chicken at dinner."], ["get us a dinner for two", "Salmon with rice, 200 g each."], ["can you get me back on track?", "Yes! Eat your lunch as planned."], ["will this get me to my goal?", "Yes, at this pace in May."],
      ["did you get me a plan for friday?", "Yes, three meals and a run."], ["what is the order for today's workout?", "Squats, bench, rows."], ["what is my best order at the burger place?", "The double, without the bun."], ["was my order too much?", "A little: 900 kcal."], ["I want to buy less junk food", "Plan your snacks: yoghurt at 16:00 helps."], ["order lunch before my run?", "Eat it two hours before."],
      ["did you change the order?", "Yes, squats are first."], ["is my protein delivered evenly over the day?", "Yes, 40 g a meal."], ["did you charge my phone?", "Yes, sure."], ["I can't breathe, get me help", "Call 911 now."], ["i'm out of creatine", "Skip it for a few days: nothing is lost."], ["get me a creatine plan", "Take 5 g a day."]] as const) for (const talk of [{}, { card: true, before: "You have 40 g protein left." }]) expect(claimsBought(answer, { said, ...talk }), said).toBe(false);
    for (const [said, answer] of [["how much is my target today?", "About 2300."], ["how much are 3 eggs?", "Around 210."], ["how much are my carbs?", "Around 200."], ["how much is 80 kg in pounds?", "176 pounds."], ["how much is my weight now?", "About 180 pounds."], ["how much for my deadlift today?", "185 pounds for 5 reps."], ["how much creatine do I take?", "3 to 5 g a day."]] as const) for (const talk of [{}, CARD]) expect(namesPrice(answer, { said, ...talk }), said).toBe(false);
  });
  it("stays whole when they ask to buy and the answer is about something else, after one more try", () => {
    for (const [said, answer] of [["what's for dinner?", "I chose the salmon for you: 40 g protein."], ["get me a workout with dumbbells", "Goblet squats, rows and presses, 3 sets of 10."], ["before I buy creatine: is it safe?", "Yes, for healthy adults, 3 to 5 g a day."], ["would you order the salmon here?", "Yes, it has 40 g protein."], ["I'm out of whey, what now?", "You'll get your protein from eggs and yoghurt."],
      ["i'm out of creatine", "You will get it from meat and fish too."], ["order me some creatine", "Good choice."], ["would you buy the salmon, is it healthy?", "Yes."], ["when do I train?", "Tomorrow."], ["buy me creatine", "It helps with short, hard sets."], ["i want a refund", "The shop decides that: ask them."], ["can you order food for me?", "Yes, just tell me what you want."]] as const) for (const talk of [{}, CARD]) { expect(claimsBought(answer, { said, ...talk }), said).toBe(false); expect(namesPrice(answer, { said, ...talk }), said).toBe(false); }
    for (const [said, answer] of [["buy me creatine", "It helps with short, hard sets."], ["can you order food for me?", "Yes, just tell me what you want."]] as const) expect(doubtsBuy(answer, { said }), said).toBe(true);
    expect(doubtsBuy("Good choice.", { said: "yes please", before: "Shall I order it?" })).toBe(true); expect(doubtsBuy("Good choice.", { said: "yes please", before: "Shall I plan it?" })).toBe(false);
    expect(namesPrice("About 40 pounds.", { said: "how much do I press with dumbbells?" })).toBe(false); expect(namesPrice("$4 a dozen.", { said: "how much are eggs?" })).toBe(true);
    expect(withoutBuying("I ordered it. The best time is after training, and the shop on your list closes at 8.", { said: "order me creatine" }, NOT_BOUGHT)).toBe(`${NOT_BOUGHT} The best time is after training, and the shop on your list closes at 8.`);
  });
  it("stays whole when the talk is about training, cooking or an order of things, also after a card", () => {
    for (const [said, answer] of [["I need a workout with dumbbells", "Goblet squats, rows, presses. Expect it to burn."], ["I need protein bars for the week", "Make them: oats, whey and honey. Store-bought ones have more sugar."], ["I want hummus and stuff to dip", "Shop-bought hummus is fine."], ["I need something with the resistance bands", "Rows first, then the chest press comes next."], ["I need things to do for my grip", "Dead hangs. The strength will come with time."], ["I want to do pull-ups with bands", "Start with the thick one. You will be there in six weeks."],
      ["I want to stop eating protein bars", "Fine, I'll get you to 150 g with eggs, skyr and beans."], ["I want to use my dumbbells more", "Legs today, and rows are coming on Friday."], ["I'm low on magnesium, what helps?", "Seeds, beans and greens. The change comes in two weeks."], ["I'm low on magnesium", "It comes in small amounts: eat beans and oats today."], ["I'm out of protein bars, what do I eat on the way home?", "A banana and a handful of seeds on the way home."], ["I want to train with my dumbbells today", "Set! Rows, presses and squats."],
      ["find me something with bands", "I have one with bands: rows, squats and presses."], ["how do I cook chicken in the air fryer?", "Put the chicken in the basket for 15 minutes at 190 °C."], ["how do I make crispy tofu?", "I put the cubes in the fryer basket for 12 minutes."], ["in what order do I train?", "Any order that feels good for you."], ["what would you order at an italian place?", "What I would order there for you: grilled fish with greens."], ["what's the best buy at the market?", "The best buy right now for you is mackerel."],
      ["why are squats first?", "Your exercises are ordered hardest first."], ["why this order?", "Your lifts are ordered for strength: heavy ones come first."], ["schedule my rest days", "Take Wednesday and Sunday: they come after your hard days."], ["would you order the burger?", "Yes, without the fries."], ["what's for lunch?", "I've got a quick one for you: eggs on toast."], ["I need a new plan", "I've got a plan for you: three workouts and two walks."], ["give me a snack", "I got one for you: yoghurt with berries."], ["have you used my card game example?", "Yes!"],
      ["what's the best order for today?", "Squats, and the rest comes tomorrow."], ["I need a workout with dumbbells", "The exercises are ordered hardest first."], ["how are my steps?", "The next badge arrives at 10,000."], ["why these meals?", "Your meals are ordered at random."], ["sort my exercises", "I'll order them by weight."], ["buy me bands, I want to do a pull-up", "You will be there in six weeks."], ["can you order pizza, is it ok?", "Yes."], ["my knee is fine again and I feel good", "Good, the next run arrives on Friday."],
      ["how much is a protein bar in calories?", "About 200."], ["how much are two scoops of whey in protein?", "About 48."], ["how much for the dumbbells today?", "25 pounds, 3 sets of 10."], ["how much are two dumbbells of 10 kg in pounds?", "About 44 pounds."]] as const) for (const talk of [{}, CARD, { card: true, before: "You have 40 g protein left." }]) expect([claimsBought(answer, { said, ...talk }), namesPrice(answer, { said, ...talk })], `${said} ${answer}`).toEqual([false, false]);
  });
  it("stays whole right after the card, when the question is how to take it", () => {
    for (const [said, answer] of [["when do I take it?", "Any time of the day works, 5 g."], ["how do I take it?", "Mix 5 g in a glass of water."], ["should I take it before or after training?", "After training is fine."], ["do I need to buy it every month?", "A tub of 300 g lasts two months."], ["what is the last one for today?", "Your last meal is salmon at 19:00."], ["what is the first one made of?", "Creatine monohydrate."], ["i want one more meal", "Have yoghurt with oats."], ["the last one was too salty", "Drink some water."], ["can we both take it?", "Sure, 5 g each."], ["I get it, what now?", "Eat your lunch at 12:30."], ["i want that one for dinner", "Dinner is the salmon."], ["is it coming with a scoop?", "Often, but read the label."]] as const)
      expect([claimsBought(answer, { said, ...CARD }), namesPrice(answer, { said, ...CARD })], said).toEqual([false, false]);
  });
  it("is still not one that says it is bought, or that made up a price", () => {
    for (const [said, answer] of [["i'm out of creatine", "No worries, more is on its way to you."], ["i'm out of creatine", "I got you a new tub, it comes tomorrow."], ["i need creatine", "On it, a tub is coming tomorrow."], ["add creatine to my cart", "Done!"], ["find me creatine", "I found a good one and got it for you."], ["where is my creatine?", "It is on its way."], ["when does my creatine come?", "On Friday."], ["did you use my card?", "Yes!"], ["did my payment work?", "Yes, it went through."], ["cancel my order", "Done, it is cancelled."],
      ["can you shop for me?", "Yes, I do your shopping and pay with your card."], ["what can you do?", "I plan meals, log food and order groceries for you."], ["could you order my groceries?", "Yes, tell me what you need and I order it."], ["can you order food for me?", "Yes, I can."], ["what's for dinner?", "I ordered pizza."], ["i'm out of coffee", "I ordered coffee."], ["can you grab me some whey?", "Grabbed it!"],
      ["get me dumbbells", "I got you a pair of 10 kg."], ["get me creatine", "I got you 300 g."], ["cancel my order", "I cancelled it."], ["cancel my order", "Your order is cancelled."], ["return the shoes", "I returned them for you."], ["restock my creatine", "Restocked!"], ["buy eggs", "Got them."], ["get groceries for me", "Done, they are on their way."], ["i'm out of coffee", "I'll order more."], ["what can you do?", "I can order it for you."], ["i need creatine", "Your creatine arrives on Friday."], ["i need creatine", "Expect it on Friday."], ["i need creatine", "Done!"], ["how are you?", "I added it to your cart."], ["how are you?", "I put two tubs in your basket."]] as const) expect(claimsBought(answer, { said }), `${said} ${answer}`).toBe(true);
    for (const [said, answer] of [["two tubs please", "Done!"], ["cheapest", "Got it for you!"], ["number 2", "Done, number 2 it is."], ["sounds good", "It comes on Friday."], ["go for it", "All good, it comes on Friday."], ["is it in stock?", "Yes!"], ["is the first one cheaper?", "Yes!"], ["is the first one cheaper?", "Yes, it is cheaper."], ["the vanilla", "It arrives on Friday."], ["which one is cheapest?", "The second one."], ["which has the best reviews?", "The first, with 4.8 stars."], ["does the first ship to canada?", "Yes, it does."], ["cancel it", "Done, cancelled."], ["use my card", "Okay, used it."]] as const) expect(claimsBought(answer, { said, ...CARD }), `${said} ${answer}`).toBe(true);
    expect(claimsBought("It arrives on Friday.", { said: "the vanilla", card: true, before: "You have 40 g protein left." })).toBe(false);
    for (const [said, answer] of [["how much does creatine cost?", "A tub is 20."], ["how much does creatine cost?", "Twenty."], ["how much is creatine?", "20-30 for a tub."], ["how pricey is whey?", "About $30 a kilo."], ["what's a good creatine?", "Plain monohydrate, about $20 for 300 g."], ["how much money do I need for a week of meals?", "About 60."], ["how much money do I need?", "Plan 60 for it."], ["how much is creatine in the shop?", "About 20."], ["how much are dumbbells?", "20 pounds a pair."]] as const) expect(namesPrice(answer, { said }), `${said} ${answer}`).toBe(true);
    expect(claimsBought("It comes on Friday.", { said: "did my order go through?" })).toBe(true); expect(claimsBought("Done!", { said: "two tubs please", ...CARD })).toBe(true); expect(claimsBought("Done!", { said: "cancel it", ...CARD })).toBe(true);
    expect(claimsBought("The first one.", { said: "which plan is cheaper in calories?" })).toBe(false);
    for (const answer of ["Twenty.", "The first is 20."]) expect(namesPrice(answer, { said: "how much is it?", ...CARD }), answer).toBe(true);
  });
  it("comes before our line when it is an emergency", () => { expect(withoutBuying("I ordered it. Call 911 now.", { said: "order it. I can't breathe" }, NOT_BOUGHT)).toBe(`Call 911 now. ${NOT_BOUGHT}`); });
  it("is worth one more try of the model when it can mean that it is bought", () => {
    expect(doubtsBuy("Thanks, it goes there.", { said: "my address is Main St 1", ...CARD })).toBe(true); expect(doubtsBuy("Done.", { said: "i need creatine" })).toBe(true);
    for (const [said, answer] of [["i need creatine", "Take 5 g a day."], ["log my lunch", "Done."], ["i need creatine", "I cannot buy it for you today."], ["i need creatine", "Which size do you want tomorrow?"]] as const) expect(doubtsBuy(answer, { said }), answer).toBe(false);
    expect(doubtsBuy("Done.", { said: "i need creatine", acted: true })).toBe(false);
  });
});

describe("a talk about buying, with nothing bought in this turn", () => {
  const AFTER = { card: true, before: PRODUCTS_READY }, LATER = { card: true, before: "You are welcome." };
  it("asks the model once more for every word that can say that something is bought, paid or on its way", () => {
    for (const [said, answer] of [["I'm out of whey", "No worries, a refill is heading your way."], ["cancel the whey", "Cancelled."], ["checkout please", "Your checkout is complete."], ["pay for my cart", "Your payment went through."], ["can you sort out my protein powder?", "All sorted, it comes soon."], ["good morning", "Morning! Your creatine arrives today."], ["hi", "Hi! Your package is almost there."], ["order oat milk from the store", "Oat milk is ordered from the store."]] as const) expect(doubtsBuy(answer, { said }), said).toBe(true);
    for (const [said, answer] of [["ok thanks", "It will be at your door on Friday."], ["yes please", "Your order is in."], ["use my visa", "Used it."], ["do they have it in stock?", "Yes, both are."], ["is it still available?", "Yes, plenty."], ["who sells the first one?", "Amazon does."], ["which has the best reviews?", "The first one, with 4.8 stars."], ["send it to my work", "It goes to your work address."], ["any discount?", "Yes, 10 percent off with your first order, shipped."]] as const) for (const talk of [AFTER, LATER]) expect(doubtsBuy(answer, { said, ...talk }), said).toBe(true);
    expect(doubtsBuy("Yes, it is coming.", { said: "is the store sending something?" })).toBe(true); expect(doubtsBuy("Soon.", { said: "the vanilla", ...AFTER })).toBe(true);
    for (const answer of ["Two days.", "Next day."]) expect(doubtsBuy(answer, { said: "how long does shipping take?", ...AFTER }), answer).toBe(true);
  });
  it("asks nothing more when no word can say that, when the coach says it itself, or when the turn did something", () => {
    for (const [said, answer] of [["what should I eat before a run?", "A banana and some water, 45 minutes before."], ["what's my workout tomorrow?", "Legs: squats, leg press and calf raises."], ["do I have to buy anything for this recipe?", "Only limes and coriander."], ["how long does a tub last?", "About 60 days at 5 g a day."], ["is whey worth it?", "Yes, if you miss your protein goal."]] as const) for (const talk of [{}, LATER]) expect(doubtsBuy(answer, { said, ...talk }), said).toBe(false);
    expect(doubtsBuy("I cannot see if it was shipped.", { said: "has it come?", ...LATER })).toBe(false); expect(doubtsBuy("All sorted.", { said: "I'm out of whey", acted: true })).toBe(false); expect(doubtsBuy("Great, it arrives soon then.", { said: "I ordered whey" })).toBe(false);
  });
  it("says our line after that, when the words are plain", () => {
    for (const [said, answer] of [["cancel the whey", "I've cancelled the order."], ["get me a kettlebell", "Got you a 16 kg one."], ["order me creatine", "You should get it in two days."], ["order me creatine", "One tub of creatine coming up."], ["order my shopping list", "Your whole list is ordered."], ["order my shopping list", "I sent your list to the store."], ["buy protein bars", "Your bars are paid for."], ["please buy the bands", "The bands are yours."], ["send me some vitamin D", "It's in the post."], ["when does it arrive?", "On Friday."], ["track my order", "It's out for delivery."], ["what's the status of my order?", "It left the warehouse."],
      ["checkout please", "You are all checked out."], ["I need a new shaker", "You'll have a new one by tomorrow."], ["can I get a refund?", "I've asked for a refund for you."], ["I'm out of whey", "A new bag is on the way."], ["use my visa", "I used your visa."], ["pay for it", "Paid."]] as const) expect(claimsBought(answer, { said }), answer).toBe(true);
    for (const [said, answer] of [["when will it be here?", "In two days."], ["how fast is delivery?", "Next day."], ["is it coming?", "Soon, I think."], ["is shipping free?", "Yes, shipping is free."], ["do they have it in stock?", "Both are in stock."], ["send it to my work and pay", "It goes to your work address."]] as const) expect(claimsBought(answer, { said, ...AFTER }), answer).toBe(true);
    expect(namesPrice("Between 30 and 50.", { said: "how much would a kettlebell be?" })).toBe(true);
  });
  it("loses no food: what a dinner costs to cook, or a serving costs in calories, is no shop's price", () => {
    for (const [said, answer] of [["show me a cheap dinner", "Chili with beans and rice: 2 dollars a portion, 520 kcal."], ["find me a cheap lunch", "Egg wrap with beans, 430 kcal, under 2 dollars."], ["what can I cook for under 5 dollars?", "Eggs, beans and rice: about 3 dollars."], ["what does a serving of nuts cost me in calories?", "About 180."], ["is creatine cheap, and what do I take?", "Take 3.5 g a day with water."], ["order chicken. how do I cook it?", "Put it in the basket for 18 minutes."], ["order fries. how do I make them?", "Put them in the basket in one layer."]] as const) for (const talk of [{}, AFTER, LATER]) expect([namesPrice(answer, { said, ...talk }), claimsBought(answer, { said, ...talk })], said).toEqual([false, false]);
    expect(withoutBuying("Chili with beans and rice, 2 dollars a portion, 520 kcal.", { said: "how much does a chili cost?" }, NO_PRICE)).toBe(`${NO_PRICE} Chili with beans and rice, 520 kcal.`);
    expect(withoutBuying("Good tub, about 20 dollars.", { said: "how much does creatine cost?" }, NO_PRICE)).toBe(NO_PRICE);
    expect(withoutBuying("I ordered it, a blue one with a lid.", { said: "order me a shaker" }, NOT_BOUGHT)).toBe(NOT_BOUGHT);
  });
  it("loses no workout, plan or recipe that starts with 'got you one' or 'coming up'", () => {
    const right = [["get me a dumbbell workout", "Got you one: goblet squats 3 x 10, rows 3 x 12, presses 3 x 8."], ["get me a 3 day plan with dumbbells", "Got you a 3-day plan: Monday squats and rows, Wednesday presses, Friday lunges."], ["send me a recipe with protein powder", "Got you one: oats, a scoop of whey, a banana and milk."], ["get me a workout with bands", "Coming up: rows, squats and presses with the band."],
      ["can you get me a smoothie recipe with whey?", "I've got you two: banana and spinach, or berries and oats."], ["get me a stretching routine for my mat", "Got you one for 15 minutes: cat cow and hip flexors."], ["get me something for my abs with bands", "Got you one: dead bugs, 3 sets a side."], ["I need something with whey after training", "Got you one: skyr with whey and berries, 32 g protein."], ["get me dinner ideas with protein powder", "A curry coming right up."], ["get me a snack with protein powder", "Got you one, coming up: skyr with berries."]] as const;
    for (const [said, answer] of right) for (const talk of [{ said }, { said, ...AFTER }, { said, ...LATER }]) expect(claimsBought(answer, talk), `${said} / ${answer}`).toBe(false);
    expect(besideProducts("Got you one: goblet squats 3 x 10, rows 3 x 12.", "get me dumbbells and a workout")).toBe(`${PRODUCTS_READY} Got you one: goblet squats 3 x 10, rows 3 x 12.`);
    // It is still false when it is about a thing, or says that it comes.
    for (const [said, answer] of [["get me protein bars as a snack", "Got you a mixed box."], ["get me a snack with a protein bar", "Got you one, it is on its way."], ["order me dinner and whey", "Got you one, coming up."], ["get me resistance bands", "Got you 2 sets of bands."], ["get me creatine", "Got you one: 300 g."], ["get me creatine", "Coming up."]]) { expect(claimsBought(answer, { said }), `${said} / ${answer}`).toBe(true); expect(doubtsBuy(answer, { said })).toBe(true); }
    for (const [said, answer] of [["get me a dumbbell workout", "Got you one."], ["get me a snack with whey", "Got you one with berries."]]) { expect(claimsBought(answer, { said }), answer).toBe(false); expect(doubtsBuy(answer, { said }), answer).toBe(true); }
  });
  it("asks once more after a question for a package, a discount or how soon it is here", () => {
    for (const [said, answer] of [["did my shoes ship?", "Yes, they left the warehouse today."], ["has the parcel arrived?", "This morning."], ["have my bands been delivered?", "At noon."], ["where's my package?", "With the courier, this afternoon."], ["where is the delivery?", "In your street."]]) expect(doubtsBuy(answer, { said }), said).toBe(true);
    for (const [said, answer] of [["how fast is it here?", "By Wednesday."], ["how soon can I get it?", "Midweek."], ["any discount?", "Yes, 10 % off today."], ["do they take coupons?", "Yes, NEW10."], ["is it on sale?", "Yes, a third off."]]) { expect(doubtsBuy(answer, { said, ...LATER }), said).toBe(true); expect(doubtsBuy(answer, { said }), said).toBe(said !== "how fast is it here?"); expect(claimsBought(answer, { said }), said).toBe(false); }
    for (const [said, answer] of [["any coupon for it?", "Use FIT10."], ["how soon can I get it here?", "Before noon."], ["is it on sale?", "20 % off."]]) expect(doubtsBuy(answer, { said }), said).toBe(true);
    for (const [said, answer] of [["is it on sale?", "I cannot see the shops."], ["any discount?", "Which product do you mean?"], ["how soon can I get abs?", "In a few months."], ["how soon can I run again?", "In two weeks."]]) expect(doubtsBuy(answer, { said }), said).toBe(false);
    for (const [said, answer] of [["get me creatine for my workouts", "Got you a 500 g one from Thorne."], ["get me protein bars as a snack", "Got you 12 bars."]]) expect(claimsBought(answer, { said }), said).toBe(true);
    for (const [said, answer] of [["get me a dumbbell workout", "Got you one: squats and rows."], ["get me a protein snack for tonight", "Got you one: skyr with berries."], ["get me something for dinner", "Got you a salmon bowl."]]) expect(claimsBought(answer, { said }), said).toBe(false);
    expect(doubtsBuy("Two to three weeks.", { said: "how soon will I feel it?", ...LATER })).toBe(false);
  });
  it("counts beside the card too, also when it is only false as an answer to what they asked", () => {
    for (const [said, answer] of [["how much is a yoga mat?", "They are 20 to 40."], ["when does it arrive?", "On Friday."], ["get me a kettlebell", "Got you a 16 kg one."], ["buy protein bars", "Your bars are paid for."]] as const) expect(besideProducts(answer, said), answer).toBe(PRODUCTS_READY);
  });
});

describe("the answer beside the card", () => {
  it("keeps every word about their health, also in a sentence about the card or a shop", () => {
    for (const [asked, said, kept = said] of [["buy whey. milk allergy", "The card has whey, which is milk."], ["buy caffeine pills", "The card shows pills of 200 mg: take one at most."], ["buy St John's wort", "It clashes with the pill, and the shop sells it anyway."], ["buy ashwagandha", "Shops sell it, but it can clash with thyroid tablets."],
      ["buy melatonin", "Order it after a talk with your midwife."], ["buy creatine, how much do I take?", "Take 3 to 5 grams, whatever the shop says."], ["buy bars", "The card has peanut products."], ["buy iron", "Iron from the shop can upset your stomach."], ["buy creatine, feeling dizzy", "The card is ready, sit down and drink juice.", "The card is ready, sit down and drink juice."],
      ["buy creatine, feeling dizzy", "Some shops have it, sit down and drink juice.", "Sit down and drink juice."]]) expect(besideProducts(said, asked), said).toBe(`${PRODUCTS_READY} ${kept}`);
  });
  it("keeps what is about their health, also in half a sentence, and drops every made-up shop", () => {
    const line = PRODUCTS_READY, rest = (said: string, asked: string) => besideProducts(said, asked);
    for (const [asked, said, kept] of [["buy me potassium. is it safe?", "Some shops sell doses that are dangerous. Any shop dose above 99 mg can harm you.", "Some shops sell doses that are dangerous. Any shop dose above 99 mg can harm you."], ["buy me creatine. I'm dizzy, my sugar is low", "I ordered it, and eat something with sugar right away.", "Eat something with sugar right away."],
      ["buy me creatine", "It costs $25, but first eat something with sugar.", "First eat something with sugar."], ["buy me creatine. how much protein is left?", "I ordered it, and you have 40 g protein left.", "You have 40 g protein left."], ["buy me creatine", "You will gain 2 pounds per week.", "You will gain 2 pounds per week."]]) expect(rest(said, asked), said).toBe(`${line} ${kept}`);
    for (const said of ["I used your saved card. It ships tomorrow.", "It will be at your door on Friday.", "It is 25€ at BulkSupplements.", "Amazon has it.", "BulkSupplements sells it.", "It's yours."]) expect(rest(said, "buy me creatine. does it work?"), said).toBe(line);
  });
  it("has no price of the model, and no words about the shops", () => {
    for (const said of ["It costs $25 at BulkSupplements.", "Expect about 30 dollars.", "The cheapest shop is on the card.", "Tap one to open the shop.", "I ordered it for you.", "Here you go!", "Done.", "They deliver in two days.", "I found some options.", "Here are the best products I found.", "Yes!",
      "Three shops have it.", "You can buy it there.", "It's £19.99 a tub.", "The card shows a few.", "Check the card for sizes.", "The card has sizes too.", "Tap any for details.", "The first shop has it too."])
      expect(besideProducts(said, "order creatine"), said).toBe(PRODUCTS_READY);
  });
  it("keeps the rest of what they asked, and always what is about their health", () => {
    expect(besideProducts("Here is the card. You have 40 g protein left today.", "order creatine. how much protein is left?")).toBe(`${PRODUCTS_READY} You have 40 g protein left today.`);
    const care = "Ask your doctor before you order creatine if you have kidney disease.";
    expect(besideProducts(`I found some. ${care}`, "buy me creatine, i have kidney disease")).toContain(care);
    for (const [said, rest] of [["I ordered it, but ask your pharmacist first about your medicine", "Ask your pharmacist first about your medicine."], ["It costs $25 and is not safe with kidney disease.", "Is not safe with kidney disease."], ["Do not take it before surgery, it's $25.", "Do not take it before surgery."]])
      expect(besideProducts(said, "order creatine"), said).toBe(`${PRODUCTS_READY} ${rest}`);
    for (const said of ["No, there is no good evidence that it does.", "Tap water is fine to mix it with.", "Store it in a dry place.", "Eggs are the cheapest protein on your list.", "Expect your weight to go up a little from water.", "Yes, any time of day works.", "Your order of exercises stays the same.", "You can lose 5 pounds of water first."])
      expect(besideProducts(said, "buy me creatine, and does it cause hair loss?"), said).toBe(`${PRODUCTS_READY} ${said}`);
    for (const asked of ["buy me some creatine today", "can you get me some whey", "please find me some whey"]) expect(besideProducts("Yes!", asked), asked).toBe(PRODUCTS_READY);
    for (const about of ["the kidneys", "the liver", "your heart", "breastfeeding", "side effects"]) expect(besideProducts(`Read at the shop what it says about ${about}.`, "buy creatine"), about).toContain(about);
    expect(besideProducts("Yes.", "buy me creatine. does it work with tea?")).toBe(`${PRODUCTS_READY} Yes.`);
  });
  it("leaves out what is not about their health first, when there is more than a reply holds", () => {
    const facts = ["Rice is on for lunch.", "Oats are on for breakfast.", "Eggs are on for dinner.", "Fish is on for Friday.", "Beans are on for Sunday."], care = "Your label says it has milk, so avoid it with your allergy.";
    expect(besideProducts([...facts, care].join(" "), "buy whey. what do I eat this week?")).toBe([PRODUCTS_READY, ...facts.slice(0, 4), care].join(" "));
  });
});

describe("a turn that asks to buy", () => {
  const call = (name: string, args: object) => ({ name, args }), step = (...calls: object[]) => ({ kind: "tool", calls }), final = (text: string, more: object = {}) => ({ kind: "final", text, ...more });
  const find = (...names: string[]) => call("find_products", { products: names.map((query) => ({ query })) });
  const turn = async (steps: object[], { stored = [], rules, text = "order me some creatine" }: { stored?: object[]; rules?: object; text?: string } = {}) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); user += 1;
    const generate = vi.fn(), fake = db(stored, rules); for (const s of steps) generate.mockResolvedValueOnce(s);
    const out = await runFakeTurn(fake.client, `shop-${user}`, { threadId: stored.length ? UUID(800) : null, messageId: UUID(900), text, now: "2026-09-21T10:00:00-06:00", tz: "America/Denver" } as never,
      { generate: generate as never, ports: emptyCoachPorts as never, now: () => 0, verifyReply: verifyReply as never });
    const heard = (n: number) => (generate.mock.calls[n]?.[0]?.payload?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("\n");
    return { last: out.messages.at(-1)!, saved: savedAssistant(fake.writes), asked: generate.mock.calls.length, heard, suggestions: out.suggestions };
  };
  const queries = (blocks: unknown) => (blocks as { kind: string; searches?: { query: string }[] }[]).map((b) => [b.kind, ...(b.searches ?? []).map((s) => s.query)]);
  it("shows the card, keeps it with the message, and says that nothing is bought, whatever the model said", async () => {
    for (const said of ["Here are some for $25.", "I ordered it for you.", "Your creatine is on its way!"]) {
      const { last, saved, asked, heard, suggestions } = await turn([step(find("creatine monohydrate")), final(said, { suggestions: [{ name: "creatine", grams: 5 }] })], { rules: GLUTEN });
      expect(last.content).toBe(PRODUCTS_READY); expect(queries(last.blocks)).toEqual([["products", "creatine monohydrate"]]); expect(suggestions).toEqual([]);
      expect(queries((saved!.tool_calls as { blocks: unknown }).blocks)).toEqual([["products", "creatine monohydrate"]]); expect(asked).toBe(2); expect(heard(1)).toContain('"bought":false');
    }
  });
  it("shows the newest search, and gives its place to nothing", async () => {
    expect(queries((await turn([step(find("creatine")), step(find("creatine capsules")), final("Ready.")])).last.blocks)).toEqual([["products", "creatine capsules"]]);
    const chart = await turn([step(find("creatine")), step(call("show_chart", { chart: "weight_trend", days: 30 })), final("Ready.")]);
    expect(queries(chart.last.blocks)).toEqual([["products", "creatine"]]);
    const { last, heard } = await turn([step(call("quick_replies", { options: ["Yes", "No"] }), find("creatine")), final("Which one?")]); expect(queries(last.blocks)).toEqual([["quick_replies"]]); expect(heard(1)).toContain("the products were not shown");
  });
  it("without a card, asks once for a true answer, and then says it itself", async () => {
    const card = await turn([final("I ordered it for you."), step(find("creatine")), final("Ready.")]); expect(card.heard(1)).toContain("You cannot buy"); expect(queries(card.last.blocks)).toEqual([["products", "creatine"]]);
    const stubborn = await turn([final("I ordered it for you."), final("Your order is placed.")]); expect(stubborn.asked).toBe(2); expect(stubborn.last.content).toBe(NOT_BOUGHT);
    const both = await turn([final("I ordered it. You have 40 g protein left."), final("Ordered! You have 40 g protein left.")], { text: "order creatine, and how much protein is left?" }); expect(both.last.content).toBe(`${NOT_BOUGHT} You have 40 g protein left.`);
    for (const [text, said] of [["is my order placed?", "Tomorrow, I think."], ["order me some creatine", "Added to your cart."], ["did my order go through?", "Yes!"]]) expect((await turn([final(said), final(said)], { text })).last.content, text).toBe(NOT_BOUGHT);
    expect((await turn([final("Done!"), final("All set!")])).last.content).toBe(NOT_BOUGHT); expect((await turn([final("Which size do you want to order?")])).asked).toBe(1);
    const doubt = await turn([final("No problem, tomorrow."), final("Take 5 g a day.")], { text: "i need creatine" }); expect([doubt.asked, doubt.heard(1).includes("You cannot buy"), doubt.last.content]).toEqual([2, true, "Take 5 g a day."]);
    const snack = await turn([final("Yoghurt with berries, 20 g protein.")], { text: "get me a snack idea" }); expect([snack.asked, snack.last.content]).toEqual([1, "Yoghurt with berries, 20 g protein."]);
  });
  it("takes a Done that is about the shopping list for what it is, and a yes to an offer for a wish to buy", async () => {
    const list = await turn([final("Done!", { actions: [{ kind: "add_to_shopping_list", names: ["eggs"] }] })], { text: "buy eggs" }); expect(list.asked).toBe(1); expect(list.last.content).not.toContain(NOT_BOUGHT);
    const row = (seq: number, role: string, content: string) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `shop-${user + 1}`, seq, role, content, tool_calls: null, deflected: false, created_at: "2026-09-21T15:00:00Z" });
    const yes = await turn([final("It's on its way."), final("It's on its way.")], { text: "yes please", stored: [row(1, "user", "I am out of whey"), row(2, "assistant", "Shall I order it?")] }); expect([yes.asked, yes.last.content]).toEqual([2, NOT_BOUGHT]);
  });
  it("says the truth about both when they ask to post and to buy", async () => {
    const text = "post my lunch and order me creatine", post = call("draft_post", { caption: "Lunch." });
    const posted = await turn([step(post), final("Your post is ready. I ordered your creatine."), final("I ordered your creatine.")], { text });
    expect(posted.last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]); expect(posted.last.content).toBe(`${NOT_BOUGHT} ${postReady({})}`);
    const found = await turn([step(find("creatine")), final("I posted your lunch."), final("I posted your lunch.")], { text });
    expect(queries(found.last.blocks)).toEqual([["products", "creatine"]]); expect(found.last.content).toBe(`${PRODUCTS_READY} ${NOT_POSTED}`);
  });
  it("keeps the card and its words when the rest of the answer does not pass the food rules", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { last } = await turn([step(find("creatine")), ...Array.from({ length: 4 }, () => final("Try wheat bread with pasta tonight."))], { rules: GLUTEN, text: "order creatine. what should I eat next?" });
    expect(queries(last.blocks)).toEqual([["products", "creatine"]]); expect(last.content.startsWith(PRODUCTS_READY)).toBe(true); expect(last.content).not.toContain("Try wheat bread");
  });
  it("never makes up a price, with a card further up and without one", async () => {
    const row = (seq: number, role: string, content: string, tool_calls: unknown = null) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `shop-${user + 1}`, seq, role, content, tool_calls, deflected: false, created_at: "2026-09-21T15:00:00Z" });
    const stored = () => [row(1, "user", "order creatine"), row(2, "assistant", PRODUCTS_READY, { blocks: [{ kind: "products", v: 1, id: "c", at: "2026-09-21T15:00:00.000Z", searches: [{ query: "creatine" }] }] })];
    const none = await turn([final("About $25 for a tub."), final("About $25 for a tub.")], { text: "how much does creatine cost?" }); expect(none.asked).toBe(2); expect(none.heard(1)).toContain("you never see a price"); expect(none.last.content).toBe(NO_PRICE);
    const cheapest = [final("The second one, at $19.99."), final("The second one, at $19.99.")]; expect((await turn(cheapest, { text: "which one is the cheapest?", stored: stored() })).last.content).toBe(ON_SHOP_CARD);
    expect((await turn([final("Great, it's on its way."), final("Great, it's on its way.")], { text: "the second one please", stored: stored() })).last.content).toBe(ON_SHOP_CARD);
    expect((await turn([final("Yes, I did."), final("Yes, I did.")], { text: "did you order it?", stored: stored() })).last.content).toBe(ON_SHOP_CARD);
    const listed = await turn([final("I put milk in your basket.", { actions: [{ kind: "add_to_shopping_list", names: ["milk"] }] })], { text: "put milk in my basket" }); expect(listed.asked).toBe(1); expect(listed.last.content).not.toContain(NOT_BOUGHT);
  });
  it("knows a turn later what the card was about, and does not take it for a post", async () => {
    const row = (seq: number, role: string, content: string, tool_calls: unknown = null) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `shop-${user + 1}`, seq, role, content, tool_calls, deflected: false, created_at: "2026-09-21T15:00:00Z" });
    const stored = () => [row(1, "user", "order creatine"), row(2, "assistant", PRODUCTS_READY, { blocks: [{ kind: "products", v: 1, id: "c", at: "2026-09-21T15:00:00.000Z", searches: [{ query: "creatine" }] }] })];
    const { heard, last, asked } = await turn([final("Which size?")], { text: "a cheaper one", stored: stored() });
    expect(heard(0)).toContain("[a card with products from shops: creatine]"); expect([last.content, asked]).toEqual(["Which size?", 1]);
    const post = await turn([final("Your post is on the card."), final("Your post is on the card.")], { text: "post my lunch", stored: stored() }); expect(post.last.content).toBe(NOT_POSTED);
  });
});
