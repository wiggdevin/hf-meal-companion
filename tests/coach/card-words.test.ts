/** What a generated card says, read for the food check: no word is passed over, and no plain word is a food. */
import { describe, expect, it } from "vitest";
import raw from "@/lib/food-db.json";
import { cardLines, namesAround, readText } from "@/lib/coach/card-words";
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
      "nutty", "mayo", "gravy", "scrambled", "wings", "bites", "bar", "balls", "wrap", "melt", "chowder"]) expect([word, isPlainWord(word)]).toEqual([word, false]);
  });

  it("knows the words that a coach uses, with their endings", () => {
    const said = "You're halfway through the day, so plan something lighter tonight and don't skip your warm-up. "
      + "Which of these mornings suits you? You've trained hard: rest, stretch and sleep early. Carbs help on squat days.";
    expect(read(said)).toEqual([[], []]);
    for (const choice of ["More protein", "Something lighter", "A different meal", "Move it to 6:30 pm", "3 days a week", "Fat-free, please",
      "New squat PB", "New PB!", "Chase a PB this week", "Boost your energy", "Boost protein at lunch", "Gluten free options", "Slow cooker", "Chin-ups",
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
      "Pot-stickers", "Low-country boil", "100 Grand", "Good & Plenty", "Slow-cooked shoulder", "Soft serve"]) expect([text, read(text)]).toEqual([text, null]);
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

  it("tries the longer names around a word", () => {
    const [line] = cardLines("a bowl of rice krispies tonight", [])!;
    expect(namesAround(line, line.open[0])).toEqual(["krispies tonight", "rice krispies", "bowl of rice krispies"].slice(0, 2).concat("rice krispies tonight"));
  });
});
