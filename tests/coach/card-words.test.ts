/** What a generated card says, read for the food check: no word is passed over, and no plain word is a food. */
import { describe, expect, it } from "vitest";
import raw from "@/lib/food-db.json";
import { withoutLeftOutCard } from "@/lib/coach/card-left-out";
import { capitalNames, foodsOfChoice, headingNames, maybeFoods, productsIn } from "@/lib/coach/card-answers";
import { cardLines, longerNames, namesAround, readText, spoken, spokenNames, withoutHow, wordKey, wordKeys } from "@/lib/coach/card-words";
import { isPlainWord } from "@/lib/coach/plain-words";
import { lexiconMentions } from "@/lib/coach/reply-mentions";
import { ALLERGEN_RULES } from "@/lib/policy/allergens";
import { DISH_MARKERS } from "@/lib/search/rerank";

/** The foods and the unknown words of a text, or null when it cannot be read. */
const read = (text: string, checked: string[] = []) => {
  const lines = cardLines(text, checked);
  return lines && [lines.flatMap((l) => l.foods), lines.flatMap((l) => l.open.map((at) => l.tokens[at]))];
};

describe("the plain words of a card", () => {
  it("holds no word that names a food, a dish or an allergen", () => {
    const heads = (raw as { name: string }[]).map((food) => food.name.split(",")[0].toLowerCase()).filter((name) => /^[a-z]+$/.test(name));
    const named = [...heads, ...Object.values(ALLERGEN_RULES).flatMap((rule) => rule.keywords), ...DISH_MARKERS].filter((word) => !word.includes(" ") && word !== "water");
    const forms = named.flatMap((word) => [word, /(?:s|x|z|ch|sh|o)$/.test(word) ? `${word}es` : `${word}s`, word.replace(/y$/, "ies")]);
    // To stir fry is a way to cook, one spreads meals over a day, and dips are an exercise. With a food, the food is looked up.
    expect([...new Set(forms.filter((word) => isPlainWord(word)))].sort()).toEqual(["dips", "fry", "spread"]);
    for (const word of ["seed", "herring", "chops", "fries", "whites", "links", "sweets", "stuffing", "hams", "dates", "orange", "creamy", "cheesy", "mars",
      "nutty", "sugar", "sugars", "salt", "salted", "salty", "alcohol", "spirits", "mayo", "gravy", "scrambled", "wings", "bites", "bar", "balls", "wrap", "melt", "chowder"]) expect([word, isPlainWord(word)]).toEqual([word, false]);
  });

  it("knows the words that a coach uses, with their endings", () => {
    const said = "You're halfway through the day, so plan something lighter tonight and don't skip your warm-up. "
      + "Which of these mornings suits you? You've trained hard: rest, stretch and sleep early. Carbs help on squat days.";
    expect(read(said)).toEqual([[], []]);
    for (const choice of ["More protein", "Something lighter", "A different meal", "Move it to 6:30 pm", "3 days a week", "Fat-free, please", "Gluten-free options",
      "New squat PB", "New PB!", "Chase a PB this week", "Boost your energy", "Boost protein at lunch", "Slow cooker", "Chin-ups",
      "Fill half your plate with vegetables", "Something grilled tonight", "Grilled or baked?", "Roasted mixed vegetables", "Stretch your calves after the run",
      "Hit a PB on squats", "Rest 2 min, take 5", "Ensure protein at lunch", "5x5 at 80%", "Yes 👍", "Something Italian", "Less than 30 min"]) expect([choice, read(choice)]).toEqual([choice, [[], []]]);
  });
});

describe("the foods of a card", () => {
  it.each<[string, string[], string[]]>([
    ["Cheese-stuffed peppers", ["cheese"], ["stuffed", "peppers"]],
    ["Egg‑white wrap", ["egg white wrap"], []],
    ["Mac & cheese", ["macaroni and cheese"], []],
    ["PB&J", ["peanut butter"], []],
    ["Snickers", [], ["snickers"]],
    ["Eggs, toast/jam", ["egg", "toast"], ["jam"]],
    ["Greek bowl", [], ["greek"]],
    ["Protein drink", ["protein drink"], []],
    ["Passion fruit", ["passion fruit"], []],
    ["Have a frozen dessert or a vegetable spread", ["frozen dessert", "vegetable spread"], []],
    ["Crispy skin", ["crispy skin"], []],
    ["Chicken strips", ["chicken", "chicken strips"], []],
    ["Carrot sticks", ["carrot"], []],
    ["Egg free-range", ["egg"], []],
    ["Rice cakes with PB for the ride", ["rice cake", "peanut butter"], []],
    ["Pre-ride PB and banana", ["peanut butter", "banana"], []],
    ["Drink an Ensure protein", [], ["ensure"]],
    ["Grilled halloumi with steamed greens", [], ["halloumi"]],
    ["Big Mac", [], ["mac"]],
    ["Coffee with ½ & ½", ["half and half", "coffee"], []],
    ["Swap butter for shortening", ["butter"], ["shortening"]],
    ["New PB cookies", ["peanut butter cookies"], []],
    ["Dairy-free yogurt", ["yogurt"], []],
    ["Finish strong with rice krispies.", ["rice"], ["krispies"]],
  ])("reads %s", (text, foods, open) => { expect(read(text)).toEqual([foods, open]); });

  it("does not claim to read what it cannot", () => {
    for (const text of ["M&Ms", "M&M’s", "Special K", "A V8", "Lunch 🥜", "Tofu or 🧀?", "花生酱面", "Bœuf",
      "Pot-stickers", "Low-country boil", "100 Grand", "Good & Plenty", "Slow-cooked shoulder", "Soft serve", "Flat, white", "Soft / serve", "Protein: isolate", "🅜🅘🅛🅚", "⠍⠊⠇⠅"]) expect([text, read(text)]).toEqual([text, null]);
  });

  it("leaves out a name that is checked, and only as a whole", () => {
    expect(read("Barilla red lentil penne tonight", ["Barilla Red Lentil Penne"])).toEqual([[], []]);
    expect(read("Barilla penne", ["Barilla Red Lentil Penne"])).toEqual([[], ["barilla", "penne"]]);
    expect(read("Rice with chicken breast", ["Chicken breast"])).toEqual([["rice"], []]);
    // A checked food says nothing about the dish that is made from it.
    for (const [text, checked, food] of [["Fried rice", "Rice", "fried rice"], ["Fried chicken breast", "Chicken breast", "fried chicken breast"], ["Potato salad", "Potato", "potato salad"]]) {
      expect(read(text, [checked])).toEqual([[food], []]);
    }
    expect(read("Thai noodles", ["Noodles"])).toEqual([[], ["thai"]]);
    expect(read("Chicken salad", ["Chicken", "Salad"])).toEqual([["chicken salad"], []]);
  });

  it("never joins two pieces of text into one name", () => {
    expect(readText("Toast with almond, butter and jam").clauses).toEqual(["toast with almond", "butter and jam"]);
    expect(lexiconMentions("almond butter")).toEqual(["almond butter"]);
  });

  it("keeps the everyday words of a line, and those that are a food too", () => {
    const [line] = cardLines("Coffee with sugar and a salty spring mix", [])!;
    expect([line.foods, line.open, line.also]).toEqual([["coffee"], [], ["sugar", "salty"]]);
    for (const text of ["Low blood sugar after a sugar-free day", "A low-salt lunch", "Something non-alcoholic", "Lift your spirits", "In good spirits"]) {
      expect([text, cardLines(text, [])!.flatMap((l) => l.also)]).toEqual([text, []]);
    }
    expect(readText("An alcoholic drink, or spirits").clauses).toEqual(["an alcohol drink", "or alcohol"]);
    // Without its hyphen it can be the food, and what is free is something else.
    expect([readText("Get peanut free today").clauses, readText("Get peanut-free snacks today").clauses]).toEqual([["get peanut free today"], ["get snacks today"]]);
  });

  it.each([
    ["5-Hour Energy", "a 5-hour energy at noon", true], ["7UP", "One 7 Up", true], ["7 Up", "Warm up first, 7 min", false],
    ["Mom’s Mix", "Mom's mix", true], ["Grab & Go Mix", "a grab and go mix", true], ["Big Easy Morning Mix Plus", "Big easy morning mix plus fruit", true],
    ["Sugar-Free Gum", "some sugar free gum", true], ["Low Fat Granola", "low-fat granola", true], ["Pretzels & Cheese", "Pretzels 'n' cheese", true], ["Salted butter", "low-salt butter", false], ["Sugar Free Gum", "sugar gum", false], ["Nuts, salted", "salty nuts", false], ["Spring Mix", "Spring, or a mix", false],
  ])("reads the name %s in %s the way it is said", (name, text, there) => {
    expect(spokenNames(text, new Set([spoken(name)])).includes(spoken(name))).toBe(there);
  });

  it("tries the longer names around a word", () => {
    const [line] = cardLines("a bowl of rice krispies tonight", [])!;
    expect(namesAround(line, line.open[0])).toEqual(["krispies tonight", "rice krispies", "bowl of rice krispies"].slice(0, 2).concat("rice krispies tonight"));
  });
});

describe("a choice for an account with food rules", () => {
  /** The foods that have to be found before the choice is shown: none for an answer that is no food. */
  const wanted = (choice: string, checked: string[] = []) => [...productsIn(choice).map((product) => [product]), ...cardLines(choice, checked)!.flatMap(foodsOfChoice)];

  it("needs no food for a listed answer", () => {
    for (const choice of ["Yes", "No, thanks", "Not now", "Maybe later", "Monday", "Tuesday and Thursday", "In the morning", "At 6:30 pm", "2 cups", "Half a plate", "One big bowl", "3 days a week", "Under 15 minutes",
      "Breakfast", "A light lunch", "Move it to tomorrow", "Swap this meal", "Skip it", "More protein", "Less fat", "More vegetables", "Something lighter", "A different meal", "Something sweet", "Something Italian",
      "Upper body", "Legs and core", "A short run", "30 min of yoga", "Rest day", "Strength training", "Grilled or baked?", "Raw", "More water", "Lose weight", "Build muscle", "Show my shopping list", "I don't know",
      "I've already eaten", "Surprise me", "Gluten-free options", "Eat more protein", "Time to rest", "A good day to train", "Fat free", "Zone 2 ride", "Badly", "To failure", "Stay the same", "Yes, a bit", "Order groceries",
      "Sounds good", "Sure, go ahead", "Just me", "Plant-based", "Pre-workout snack", "Leftovers", "Takeout", "Fast food", "Grab and go", "Air fryer", "Frozen", "Mexican food", "Greek or Thai", "Sparkling water", "5 lbs", "Bulk", "Deload week",
      "Foam rolling", "Track my weight", "Adjust my macros", "Double protein", "Eat a good meal", "After 8 pm",
      "Not yet", "Need a break", "Take five", "Time out", "More volume", "Just water", "Cheap eats", "Birthday dinner", "The whole week", "Kid-friendly"]) expect([choice, wanted(choice)]).toEqual([choice, []]);
  });

  it.each<[string, string[][]]>([
    ["Salmon", [["salmon"]]], ["Some salmon with rice tonight", [["salmon", "some salmon"], ["rice"]]], ["Eggs on toast for breakfast", [["eggs"], ["toast"]]],
    ["Chicken caesar wrap", [["chicken caesar wrap"]]], ["Halloumi stack", [["halloumi stack"]]], ["Protein oats", [["protein oats"]]], ["Breakfast bar", [["breakfast bar"]]], ["Greek plate", [["greek plate"]]],
    // Products with an everyday name, and words of another language that look English.
    ["Smart Food", [["smart food"]]], ["Good Culture", [["good culture"]]], ["Frozen dessert", [["frozen dessert"]]], ["Vegetable spread", [["vegetable spread"]]], ["Protein blend", [["protein blend"]]],
    ["Pain", [["pain"]]], ["Pan", [["pan"]]], ["White", [["white"]]], ["Serve", [["serve"]]], ["Mix", [["mix"]]], ["Fruit snacks", [["fruit snacks"]]], ["Protein drink", [["protein drink"]]],
    ["Protein water", [["protein water"]]], ["A fried breakfast", [["fried breakfast", "a fried breakfast"]]], ["Fiber One", [["fiber one"]]], ["After Eight", [["after eight"]]], ["Up & Go", [["up and go"]]], ["Eat More", [["eat more"]]], ["A scoop of protein", [["scoop", "a scoop"]]],
    ["Protein bowl", [["protein bowl"]]], ["A vegan plate", [["vegan plate", "a vegan plate"]]], ["Now & Later", [["now and later"]]], ["A cold one", [["cold one"]]],
    ["A 7 Up", [["7 up"]]], ["A glass of 2%", [["glass of 2"]]], ["After 8", [["after 8"]]], ["2%", [["2"]]], ["Whole", [["whole"]]], ["A glass of whole", [["whole"]]], ["Greek style", [["greek style"]]], ["After Eight or Fiber One", [["after eight"], ["fiber one"]]], ["Fiber: One", [["fiber one"]]],
    ...["Healthy choice", "High noon", "Hour energy", "In and out", "Late july", "Night train", "Too good", "Better half", "Seven sundays", "Way better snacks", "Vegan slices", "Good day", "So good", "Two percent"].map((name): [string, string[][]] => [name, [[name.toLowerCase()]]]),
    // A style of cooking is an answer by itself, and a part of a dish beside anything else.
    ["Turkish breakfast", [["turkish breakfast"]]], ["Greek and granola", [["greek"], ["granola"]]], ["Thai with chicken", [["thai"], ["chicken"]]], ["Plant protein", [["plant protein"]]],
    ["The laughing cow", [["laughing cow", "the laughing cow"]]], ["Two eggs", [["two eggs", "eggs"]]], ["Half a banana", [["half a banana", "banana"]]],
  ])("needs every food of %s", (choice, foods) => { expect(wanted(choice)).toEqual(foods); });

  it("needs nothing more for a name that a search has found, and only as a whole", () => {
    expect(wanted("Some Good Culture with oats", ["Good Culture"])).toEqual([["oats"]]);
    expect([wanted("Protein oats", ["Oats"]), wanted("Potato salad", ["Potato", "Salad"])]).toEqual([[["protein oats"]], [["potato salad"]]]);
  });

  it("takes capitals in the middle of a sentence for the name of a product", () => {
    expect(capitalNames("Try a Good Culture cup, or Smart Food. Then rest on Monday.")).toEqual([["good culture"], ["smart food"]]);
    expect(capitalNames("Have a Fiber One tonight, a Healthy Choice or a Two Good.")).toEqual([["fiber one"], ["healthy choice"], ["two good"]]);
    expect(capitalNames("Good Culture tonight?")).toEqual([["good culture", "culture"]]);
    // A short sentence is no heading, and a name can be in capitals or have a hyphen.
    for (const [text, name] of [["Try a Good Culture cup.", "good culture"], ["Have you had Smart Food?", "smart food"], ["Try a SMART FOOD bag tonight.", "smart food"], ["Have a Good-Culture tonight", "good culture"],
      ["Have an After Eight tonight after dinner.", "after eight"], ["Have Smart Food with Rice.", "smart food"], ["Good Culture from the Store", "good culture"], ["Get Good Culture at Costco.", "good culture"]]) expect([text, capitalNames(text).some((names) => names.includes(name))]).toEqual([text, true]);
    expect([headingNames("Try Good Culture Tonight"), headingNames("Your Evening Snack Plan"), headingNames("try a good culture tonight")]).toEqual([["good culture", "culture tonight"], [], []]);
    for (const text of ["Your day so far", "Lunch is next. Rest after that!", "Dinner Ideas", "Fuel Your Long Run", "I think I'm done on Sunday", "NEXT UP", "Mother's Day", "New Year's Eve", "Check in with Coach", "Pre-Workout Snack", "Do NOT skip the rest day", "Your Garmin says Zone 2, so Dash moved the Bulgarian squats"]) expect([text, capitalNames(text)]).toEqual([text, []]);
  });
});

describe("a choice that can be a food after all", () => {
  it.each<[string, string[], string[]]>([
    ["Move lunch", [], ["move lunch"]], ["More protein", [], []], ["Boost protein", [], ["boost protein"]], ["Something Italian", [], []], ["Grab and go", [], []], ["Move my lunch to the end of the day", [], []],
    ["Rice with bangers and mash", [], ["rice with bangers and mash", "bangers and mash"]], ["Some fish and chips", ["Fish", "Chips"], ["fish and chips"]], ["Quinoa", ["Quinoa"], []],
    ["Two bubble and squeak and rice", [], ["two bubble and squeak and rice", "bubble and squeak", "squeak and rice"]],
  ])("looks up %s", (choice, checked, names) => { expect(maybeFoods(choice, cardLines(choice, checked)!)).toEqual(names); });

  it("reads a product over a question and its choice, and an hour as an hour", () => {
    expect([productsIn("Eight", "Want an After"), productsIn("One", "Do you want Fiber?"), productsIn("Slices", "Which American"), productsIn("Yes", "A Fiber One?")]).toEqual([["after eight"], ["fiber one"], ["american slices"], []]);
    expect([productsIn("After 8", "Which treat?"), productsIn("After 8", "When do you have dinner?"), productsIn("After Eight", "When do you want an"), productsIn("One egg", "How much protein?")]).toEqual([["after 8"], [], ["after eight"], []]);
  });

  it("tries the name of a checked food together with the food beside it", () => {
    expect(cardLines("A chicken caesar salad tonight", ["Caesar salad"])!.flatMap(longerNames)).toEqual(["chicken caesar salad"]);
    expect(cardLines("Your caesar salad tonight", ["Caesar salad"])!.flatMap(longerNames)).toEqual([]);
  });
});

describe("a checked name on a card", () => {
  it("counts only where the text says all of it", () => {
    for (const [name, plain] of [["Gluten-Free Bread", "bread"], ["Low-sugar granola", "granola"], ["Non-alcoholic beer", "beer"], ["2% milk", "milk"]]) {
      expect([name, read(name, [name]), read(plain, [name]), read(`${name} or ${plain}`, [name])![0].includes(plain)]).toEqual([name, [[], []], [[plain], []], true]);
    }
  });

  it("has the same key in any order and with any ending, and also without the way it is cooked", () => {
    for (const [name, said] of [["Candies, dark", "Dark candy"], ["Milk 2%", "2% milk"], ["Kidney", "Grilled kidneys"], ["Tomato", "Stuffed tomatoes"], ["Cookies", "Cookie"], ["Berry", "Berries"], ["Radish", "Radishes"], ["Quiche", "Quiches"], ["Bass", "Smoked basses"],
      ["Skim milk", "Skimmed milk"], ["Mac & Cheese", "Macaroni and cheese"], ["2% milk", "2 percent milk"]]) expect([name, wordKeys(said).includes(wordKey(name))]).toEqual([name, true]);
    for (const [name, said] of [["Rice", "Rice cakes"], ["Fried rice", "Rice"], ["Cod", "Code"], ["Wine", "Win"], ["Bass", "Base"]]) expect([name, wordKeys(said).includes(wordKey(name))]).toEqual([name, false]);
    expect(["Shrimp, cooked", "Fried rice", "Rice, white, cooked"].map(withoutHow)).toEqual(["Shrimp", "Fried rice", "Rice, white"]);
  });
});

describe("the reply without its card", () => {
  const NOTE = "I left out the card that I made for this, because I could not check every food on it against your food rules.";
  const ASK = "Can you tell me in your own words what you need?";

  it.each(["Tap the ones that look good.", "You have 1.5 cups to go. Tap the ones that look good.", "Here are a few ideas for dinner. Pick one and I will plan it.",
    "You trained hard, so eat soon. Which of these sounds right?", "Protein is on track.\n\nHere's your day:", "Here’s where you stand.", "Here are some ideas! 👇", "**Here are a few ideas.**",
    "Here are three breakfasts that fit. Let me know what you think.", "I made a card with your options.", "See the options above.", "Your options are ready.",
    "Choose your breakfast.", "Pick two.", "Use the buttons to choose.", "Answer the two questions and I will plan dinner.", "Look below.",
    "I put together a few options for you.", "Tick every food you like.", "Select all that apply.", "Tap a choice to go on.",
    "This card shows your day.", "Check the card.", "Pick from the list below.", "Everything you need is below.", ""])("a note takes the place of: %s", (text) => {
    expect(withoutLeftOutCard(text, "", "unchecked")).toBe(`${NOTE} ${ASK}`);
  });

  it.each(["Pick up the pace on Friday. Your week is on track.", "Your bench press went up 2.5 kg this week.", "Do the leg press before the squat.",
    "You are below your protein target, so make dinner count.", "Chicken is on your list already.", "Choose water with some fruit today.", "Tap water is fine.",
    "Select a rest day this week.", "Today so far:\n- Protein is done\n- Carbs are not", "Here is why: you slept badly.", "Here are two ideas: eggs or tofu.",
    "Which food should I leave out of breakfast?", "Eat e.g. the salmon at 1.30 p.m. today.",
    "Your best option is an early dinner.", "You are well below. Eat a full dinner.", "Here's to a good week.", "Your list is ready for Saturday.",
    "Which of your sessions was the hardest?", "Pick it up again on Friday.", "This list is long, so take your time.", "In your question you said rice.",
    "The best option here is rest.", "Which one of the two sessions did you skip?", "Which ones hurt your knee?", "Tick that off, well done.",
    "Pick them up at the store tomorrow.", "Choose what feels easy today.", "Pick your battles this week.", "Swipe your card at the gym."])("keeps every word of: %s", (text) => {
    expect(withoutLeftOutCard(text, "", "unchecked")).toBe(`${NOTE}\n\n${text}`);
  });

  it("keeps the app's own sentences, and what a change says about itself", () => {
    const notice = "I did not add Tofu to your shopping list: I could not confirm it fits your food rules.";
    expect(withoutLeftOutCard(`Tap the ones you like. ${notice}`, notice, "untrue"))
      .toBe(`I left out the card that I made for this, because it said that I did something I have not done. ${notice} ${ASK}`);
    const own = "I could not find that entry. Which one do you mean?";
    expect(withoutLeftOutCard(own, null, "unchecked")).toBe(`${NOTE}\n\n${own}`);
    expect(withoutLeftOutCard("I added quinoa to your list.", "", "action")).toBe("I added quinoa to your list.");
    expect(withoutLeftOutCard("I added quinoa to your list. Tap the ones you like.", "", "action"))
      .toBe("I left out the card that I made for this, because I do not show one beside a change.\n\nI added quinoa to your list. Tap the ones you like.");
  });
});
