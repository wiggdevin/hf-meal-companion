/** The lines of a week plan: what is read, and what is left out because it could be another day, another meal or another amount. */
import { describe, expect, it } from "vitest";
import { readMeals } from "@/lib/coach/actions/plan-lines";
import { dayLabel } from "@/lib/coach/actions/copy";

const [MON, TUE, WED, THU, FRI] = ["2027-03-08", "2027-03-09", "2027-03-10", "2027-03-11", "2027-03-12"];
const FOODS = "I could not read its foods in grams", WHICH = "I could not read which day and which meal it is for";
const meal = (date: string, slot: number, title: string, items: Record<string, number>) => ({ date, slot: `meal-${slot}`, title, items: Object.entries(items).map(([name, grams]) => ({ name, grams })) });
const CHILI = "| Chili | beef 150 g; beans 200 g", chili = (date: string, slot = 4) => meal(date, slot, "Chili", { beef: 150, beans: 200 });
const EGGS = "| Eggs | eggs 100 g", eggs = (date: string, slot = 1) => meal(date, slot, "Eggs", { eggs: 100 });
/** Left out: the day and the meal are clear and the foods are not. */
const noFoods = (date: string, slot = 4) => ({ place: `Meal ${slot} on ${dayLabel(date)}`, why: FOODS });
/** Left out: a day alone, or not even that. */
const on = (...dates: string[]) => dates.map((d) => ({ place: `a meal on ${dayLabel(d)}`, why: WHICH })), one = { place: "one meal", why: WHICH };
const reads = (rows: [string, unknown[]][]) => { for (const [text, meals] of rows) expect(readMeals(text), text).toEqual(meals); };

describe("the place of a meal", () => {
  it("is the date and the meal at the start of the line, with nothing but labels between them", () => {
    for (const place of [`${TUE} meal-4`, `${TUE} | meal-4`, `| ${TUE} | meal-4`, `meal-4 ${TUE}`, `meal-4 | ${TUE}`, `${TUE} (Tue) Meal 4:`, `Tuesday ${TUE}, dinner (meal 4)`, `Dinner on ${TUE}, meal-4`, `${TUE} (Tue, Mar 9th) meal-4`, `9 March ${TUE} meal-4`, `**${TUE}** – **Meal #4**`,
      `- ${TUE} meal-4`, `1. ${TUE} meal-4`, `${TUE}T18:00 meal-4`, `${TUE} 18:00 | meal-4`, `${TUE} (tomorrow) meal-4`, `${TUE} | Day 2 | meal-4`, `${TUE} meal-4 | Meal 4:`, `${TUE} meal-4 | ${TUE} meal-4`, `meal-4 ${TUE} | meal-4`, `${TUE} meal-4 | dinner on ${TUE}`, `${TUE} meal-4 dinner`, `${TUE} meal-4 | Dinner`])
      expect(readMeals(`${place} ${CHILI.replace(/^\|/, /[:]$/.test(place) ? "" : "|")}`), place).toEqual([chili(TUE)]);
  });
  it("can be more than one: a list, or a range with all of its days", () => {
    for (const both of [`${TUE}, ${WED} meal-4`, `${TUE} and ${WED} meal-4`, `${TUE} & ${WED} meal-4`, `${TUE}/${WED} meal-4`, `Tue ${TUE}, Wed ${WED} meal-4`, `${TUE} (Tue), ${WED} (Wed) meal-4`, `${TUE} meal-4, ${WED} meal-4`, `meal-4 ${TUE}, meal-4 ${WED}`, `from ${TUE} to ${WED} meal-4`, `${TUE} and Wed ${WED} meal-4`]) expect(readMeals(`${both} ${CHILI}`), both).toEqual([chili(TUE), chili(WED)]);
    for (const to of [" - ", "–", " → ", "->", "...", " to ", " thru ", " through ", " until "]) expect(readMeals(`${TUE}${to}${FRI} meal-4 ${CHILI}`), to).toEqual([TUE, WED, THU, FRI].map((d) => chili(d)));
    for (const range of [`Every day from ${TUE} to ${FRI}: meal-4`, `Tue ${TUE} – Fri ${FRI}, dinner (meal-4)`, `**${TUE}** to **${FRI}** **meal-4**`, `${TUE} to ${FRI} daily, meal-4`]) expect(readMeals(`${range} ${CHILI}`), range).toEqual([TUE, WED, THU, FRI].map((d) => chili(d)));
    reads([[`${TUE} - ${WED}, ${FRI} meal-4 ${CHILI}`, [chili(TUE), chili(WED), chili(FRI)]], [`${TUE} meal-2, ${WED} meal-4 ${CHILI}`, [chili(TUE, 2), chili(WED)]], [`${TUE} meal-2 lunch, meal-4 dinner ${CHILI}`, [chili(TUE, 2), chili(TUE)]],
      [`${TUE} meal-2 to meal-4 ${CHILI}`, [chili(TUE, 2), chili(TUE, 3), chili(TUE)]], ...["meal-2, meal-4", "meal-2 and meal-4", "Meal 2/Meal 4"].map((m): [string, unknown[]] => [`${TUE} ${m} ${CHILI}`, [chili(TUE, 2), chili(TUE)]])]);
  });
  it("is none when some of the days could be lost, or more than the person wants", () => {
    for (const [place, ...days] of [[`${TUE}/${FRI} meal-4`, TUE, FRI], [`${TUE} ${FRI} meal-4`, TUE, FRI], [`${TUE} | ${FRI} | meal-4`, TUE, FRI], [`${TUE} or ${FRI} meal-4`, TUE, FRI], [`${TUE} to and ${FRI} meal-4`, TUE, FRI], [`${THU} - ${TUE} meal-4`, THU, TUE], [`${TUE} - 2027-06-09 meal-4`, TUE, "2027-06-09"], [`2027-02-30 - ${WED} meal-4`, WED],
      [`${TUE} meal-4 to ${FRI} meal-4`, TUE, FRI], [`${TUE} meal-4 – ${FRI} meal-4`, TUE, FRI], [`${TUE} meal-4 to Friday`, TUE], [`${TUE} to Friday meal-4`, TUE], [`${TUE} - Fri meal-4`, TUE], [`${TUE} to Tuesday meal-4`, TUE], [`${TUE} meal-4 until Tuesday`, TUE], [`every day from ${TUE}: meal-4`, TUE], [`${TUE}, not ${WED}, meal-4`, TUE, WED],
      [`${TUE} to ${FRI} except ${WED} meal-4`, TUE, FRI, WED], [`${TUE} to ${FRI} every other day meal-4`, TUE, FRI], [`${TUE} to ${FRI} meal-4 (weekdays only)`, TUE, FRI], [`${MON} to ${FRI} on Monday, meal-4`, MON, FRI], [`${TUE} to ${FRI} meal-4 | Not on Wednesday:`, TUE, FRI], [`${TUE} meal-1, ${WED}`, TUE, WED],
      [`${TUE} meal-1 | ${TUE} meal-4`, TUE], [`${TUE}, ${WED} | ${TUE} meal-4`, TUE, WED], [`${TUE} meal-4 | meal-2`, TUE], [`${TUE} meal-4 | Meal 2:`, TUE], [`${TUE} meal-4 ${WED}`, TUE, WED], [`${TUE} meal-4 | ${WED}`, TUE, WED]]) expect(readMeals(`${place} ${CHILI}`), place).toEqual(on(...days));
    for (const [text, ...days] of [[`${TUE} to ${FRI} meal-4 | Chili, not on Wednesday | beef 150 g`, TUE, FRI], [`${TUE} to ${FRI} meal-4 every other day beef 150 g`, TUE, FRI], [`${TUE} meal-4 every other day: beef 150 g`, TUE], [`${TUE} meal-4, Chili, beef 150 g`, TUE], [`${TUE} meal-4; beef 150 g`, TUE]]) expect(readMeals(text), text).toEqual(on(...days));
    for (const title of ["Chili without beans", "Not-so-fried rice", "To-go bowl"]) expect(readMeals(`${TUE} meal-4 | ${title} | beef 150 g`), title).toEqual([meal(TUE, 4, title, { beef: 150 })]);
  });
  it("is none when a word adds a day or a meal, or takes days away", () => {
    for (const place of ["meal-4 + tomorrow", "& tomorrow meal-4", "meal-4 / next day", "meal-4 and day 3", "meal-4 (also Wed)", "meal-4 and on Wed", "meal-4 plus tonight", "breakfast and meal-4", "(breakfast) & meal-4", "meal-4 + snack", "meal-4 lunch, dinner", "meal-4 & 19:00", "meal-2/4", "meal-2 & 4"]) expect(readMeals(`${TUE} ${place} ${CHILI}`), place).toEqual(on(TUE));
    for (const title of ["Chili (also Wed)", "Chili (also on Wed)", "Chili + tomorrow", `Chili (and ${THU})`, "Chili, also as breakfast", "Chili (repeat Wed-Fri)"]) expect(readMeals(`${TUE} meal-4 | ${title} | beef 150 g`), title).toEqual(on(TUE, ...(title.includes(THU) ? [THU] : [])));
    for (const some of ["minus Wed", "alternate days", "excluding Wed"]) expect(readMeals(`${MON} to ${FRI} meal-4 ${some} ${CHILI}`), some).toEqual(on(MON, FRI));
    for (const title of ["Chili (Mon, Wed, Fri)", "Chili minus Wed", "Chili, alternate days", "Chili (3 times)", "Chili 3x"]) expect(readMeals(`${MON} to ${FRI} meal-4 | ${title} | beef 150 g`), title).toEqual(on(MON, FRI));
    // One meal, whatever its name says: the card shows the date.
    for (const title of ["Sunday roast", "Salmon and rice", "Fish + chips", "Breakfast for dinner"]) expect(readMeals(`${TUE} meal-4 | ${title} | beef 150 g`), title).toEqual([meal(TUE, 4, title, { beef: 150 })]);
    for (const place of [`Tue + ${TUE} meal-4`, `${TUE} dinner meal-4 (dinner)`, `Dinner and ${TUE} meal-4`]) expect(readMeals(`${place} ${CHILI}`), place).toEqual([chili(TUE)]);
  });
  it("is none when the day beside the date is another one, or the date is no date", () => {
    for (const place of [`${TUE} (Wed) meal-4`, `${TUE} (Mar 10) meal-4`, `Wed ${TUE} meal-4`, `${TUE} meal-4 (Wed)`, `${TUE} dinner`, `${TUE} meal-7`]) expect(readMeals(`${place} ${CHILI}`), place).toEqual(on(TUE));
    for (const place of ["2027-02-30 meal-4", "meal-4", "Tue meal-4", "tomorrow meal-4", "Chili for dinner"]) expect(readMeals(`${place} ${CHILI}`), place).toEqual([one]);
  });
  it("is not what the title or the foods say about another meal", () => {
    for (const title of [`Chili (see ${FRI} meal-1)`, "Leftovers of meal-2", "One-pan meal 2", "Meal 2 leftovers"]) expect(readMeals(`${TUE} meal-4 | ${title} | beef 150 g`), title).toEqual([meal(TUE, 4, title, { beef: 150 })]);
    for (const [foods, ...days] of [[`beef 150 g (same as ${WED} meal-2)`, TUE, WED], ["from meal-2: beef 150 g", TUE], [`beef from ${WED} 150 g`, TUE, WED], ["beef 150 g; 200 g beans from meal-2", TUE], [`beef 150 g for ${WED} meal-2`, TUE, WED]]) expect(readMeals(`${TUE} meal-4 | Chili | ${foods}`), foods).toEqual(on(...days));
    reads([[`${TUE} meal-4 One-pan meal 2 | beef 150 g`, on(TUE)], [`Leftovers of ${TUE} meal-2 ${CHILI}`, on(TUE)], [`${TUE} | Salad | ${WED} meal-4 ${CHILI}`, on(TUE, WED)], [`${TUE} meal-4 | Salad | meal-2 ${EGGS}`, on(TUE)]]);
  });
});

describe("more meals in one text", () => {
  it("each have their own line, or follow the foods of the one before", () => {
    for (const sep of ["\n", "; ", " ", ", ", ". ", " | ", "\n- ", "\n\n2. "]) {
      reads([[`${TUE} meal-4 ${CHILI}${sep}${WED} meal-1 ${EGGS}`, [chili(TUE), eggs(WED)]], [`${TUE} meal-4 ${CHILI}${sep}meal-1 ${EGGS}`, [chili(TUE), eggs(TUE)]], [`${TUE} Meal 4: beef 150 g, beans 200 g${sep}Meal 1: eggs 100 g`, [meal(TUE, 4, "Beef & beans", { beef: 150, beans: 200 }), eggs(TUE)]]]);
    }
    reads([[`${TUE} meal-4 ${CHILI}; from ${WED} to ${THU} meal-2 ${CHILI}`, [chili(TUE), chili(WED, 2), chili(THU, 2)]], [`| Date | Meal | Title | Foods |\n|---|---|---|---|\n| ${TUE} | meal-4 ${CHILI} |\n| ${WED} | meal-1 ${EGGS} |`, [chili(TUE), eggs(WED)]]]);
  });
  it("can stand below their date", () => {
    reads([[`### ${TUE}\n- Breakfast (meal-1): Eggs | eggs 100 g\n- Meal 4 ${CHILI}\n### Wed ${WED}\n- Meal 1 ${EGGS}`, [eggs(TUE), chili(TUE), eggs(WED)]], [`${TUE}\n${TUE} meal-4 ${CHILI}`, [chili(TUE)]], [`${TUE} (rest day)\n07:30 meal-1 ${EGGS}`, [eggs(TUE)]],
      [`Week of ${MON}\n${TUE} meal-4 ${CHILI}`, [chili(TUE)]], [`The plan:\n${TUE} meal-4 ${CHILI}`, [chili(TUE)]], [`Week 2\n${TUE} meal-4 ${CHILI}`, [chili(TUE)]], [`${TUE} meal-4 ${CHILI}\nWeek 2: eggs 100 g`, [noFoods(TUE)]], [`Week 2 meal-1: eggs 100 g`, [one]], [`Four dinners\n${TUE} meal-4 ${CHILI}`, [one, chili(TUE)]], [`${TUE}\n${WED} meal-4 ${CHILI}`, [...on(TUE), chili(WED)]], [`${TUE} meal-4 ${CHILI}\n${WED}`, [chili(TUE), ...on(WED)]], [`${TUE}`, on(TUE)], [`${TUE} to Friday\nmeal-4 ${CHILI}`, [...on(TUE), one]]]);
  });
  it("get no day from the line before when a word can mean another day", () => {
    for (const next of [`tomorrow meal-1 ${EGGS}`, `Next day: meal-1 ${EGGS}`, `Day 2 meal-1 ${EGGS}`, `10 Mar meal-1 ${EGGS}`, `Weds meal-1 ${EGGS}`, `Wed 10 meal-1 ${EGGS}`, `the 30th meal-1 ${EGGS}`, `3/10 meal-1 ${EGGS}`, `NYE meal-1 ${EGGS}`, `the day after meal-1 ${EGGS}`, `mañana meal-1 ${EGGS}`,
      `meal-1 tomorrow ${EGGS}`, `meal-1 (Wed) ${EGGS}`, `meal-1 | Day 2 ${EGGS}`, "meal-1 (NYE): eggs 100 g", "meal-1 | The day after | eggs 100 g", "meal-1 | Eggs (Thursday) | eggs 100 g", "meal-1 | Eggs for tomorrow | eggs 100 g", "meal-1 on Thursday eggs 100 g", "meal-1 | Eggs | eggs 100 g (Thu)", "meal-1 | Sunday roast | eggs 100 g", `Wednesday:\nmeal-1 ${EGGS}`]) {
      expect(readMeals(`${TUE} meal-4 ${CHILI}\n${next}`), next).toEqual([chili(TUE), one]);
      expect(readMeals(`${TUE} meal-4 ${CHILI}\n${next}\nmeal-2 ${EGGS}\n${THU} meal-2 ${EGGS}`), `${next}, and the meal after it`).toEqual([chili(TUE), one, one, eggs(THU, 2)]);
    }
    for (const next of [`meal-1 ${EGGS}`, `Breakfast 07:30, meal-1 ${EGGS}`, `and for breakfast meal-1 ${EGGS}`]) expect(readMeals(`${TUE} meal-4 ${CHILI}\n${next}`), next).toEqual([chili(TUE), eggs(TUE)]);
    reads([[`${TUE} meal-4 ${CHILI}\nmeal-1 | Lemon salmon | salmon 160 g`, [chili(TUE), meal(TUE, 1, "Lemon salmon", { salmon: 160 })]]]);
    reads([[`${TUE} meal-2 | Eggs | 2 eggs\nmeal-4 ${CHILI}`, [noFoods(TUE, 2), one]], [`${TUE} meal-1, ${WED} meal-2 ${EGGS}\nmeal-4 ${CHILI}`, [eggs(TUE), eggs(WED, 2), one]], [`${TUE} | Bowl | beef 150 g; meal-1 ${EGGS}`, [...on(TUE), one]]]);
  });
  it("are all left out when the day or the place stands behind the foods", () => {
    reads([[`beef 150 g for ${TUE} meal-4\neggs 100 g for ${WED} meal-2`, [...on(TUE), ...on(WED)]], [`beef 150 g ${TUE} meal-4; eggs 100 g ${WED} meal-2`, [one, ...on(TUE), ...on(WED)]], [`beef 150 g\n${TUE} meal-4\neggs 100 g\n${WED} meal-2`, [one, ...on(TUE), ...on(WED)]],
      [`meal-4 ${CHILI} on ${TUE}\nmeal-2 ${EGGS} on ${WED}`, [...on(TUE), ...on(WED)]], [`meal-4 ${CHILI} ${TUE}; meal-2 ${EGGS} ${WED}`, [one, ...on(TUE), ...on(WED)]], [`meal-4 ${CHILI}\n${TUE}\nmeal-2 ${EGGS}\n${WED}`, [one, ...on(TUE), one, ...on(WED)]],
      [`${TUE} meal-4 ${CHILI}\nmeal-2 ${EGGS} on ${WED}\nmeal-1 ${EGGS}`, [chili(TUE), ...on(WED), one]],
      [`${THU} meal-2 ${EGGS}\nbeef 150 g ${TUE} meal-4; eggs 100 g ${WED} meal-2`, [eggs(THU, 2), one, ...on(TUE), ...on(WED)]], [`${TUE} meal-2 | Eggs | 2 eggs\nmeal-4 ${CHILI} ${TUE}; meal-2 ${EGGS} ${WED}; meal-1 ${EGGS} ${THU}`, [noFoods(TUE, 2), one, ...on(TUE), ...on(WED, THU)]]]);
  });
  it("never get the foods of the one beside them", () => {
    for (const heading of ["Thursday dinner:", "Wednesday", "Snack:", "Week 2 (Thu):"]) expect(readMeals(`${TUE} meal-4 ${CHILI}\n${heading}\nsalmon 160 g; rice 200 g\n${FRI} meal-1 ${EGGS}`), heading).toEqual([chili(TUE), one, eggs(FRI)]);
    reads([[`Dinner:\nsalmon 160 g\n${WED} meal-1 ${EGGS}`, [one, eggs(WED)]], [`Dinners:\n${WED} meal-1 ${EGGS}`, [eggs(WED)]]]);
    reads([[`${TUE} meal-1\n${TUE} meal-2 breakfast\n${TUE} meal-4 ${CHILI}`, [noFoods(TUE, 1), noFoods(TUE, 2), chili(TUE)]], [`${TUE} meal-4 | Bowl\nbeef 150 g\nbeans 200 g`, [meal(TUE, 4, "Bowl", { beef: 150, beans: 200 })]], [`${TUE} meal-4 | Bowl | beef 150 g;\nbeans 200 g`, [meal(TUE, 4, "Bowl", { beef: 150, beans: 200 })]],
      [`${TUE} meal-4 | Bowl (650 kcal)\n- beef 150 g`, [meal(TUE, 4, "Bowl (650 kcal)", { beef: 150 })]], [`${TUE} meal-4 | Bowl\nbeef 150 g\nWednesday: salmon 160 g`, [meal(TUE, 4, "Bowl", { beef: 150 }), one]], [`${TUE} meal-4 | Bowl\nbeef 150 g\nLunch | salmon 160 g`, [meal(TUE, 4, "Bowl", { beef: 150 }), one]],
      [`${TUE} meal-4 | Bowl\nbeef 150 g\nNYE: salmon 160 g`, [noFoods(TUE)]], [`${TUE} meal-4 ${CHILI}\nsalmon 160 g`, [noFoods(TUE)]], [`${TUE} meal-4 ${CHILI}\nTomorrow the same`, [chili(TUE), one]], [`${TUE} meal-4 ${CHILI}\nEnjoy!`, [chili(TUE), one]],
      [`${TUE} meal-4 ${CHILI}; ${WED} meal-1 ${EGGS}\nsalmon 160 g`, [chili(TUE), noFoods(WED, 1)]], [`${TUE} meal-4 | Bowl\nbeef 150 g\nsun dried tomatoes 30 g`, [meal(TUE, 4, "Bowl", { beef: 150, "sun dried tomatoes": 30 })]]]);
  });
  /** Every way to join, to write the place and to say something beside it: a meal stands where it was written, or it is left out with words. */
  it("never puts a meal on a place that is not its own, and never loses one without a word", () => {
    const joins = ["\n", "; ", " ", ", ", " | ", "\n- "], beside = ["", "Wed ", "tomorrow ", "NYE ", "(3/11) ", "dinner ", "for ", "from ", "and ", "to ", "Leftovers of "], days = [TUE, WED, THU];
    const forms = [(d: string, s: number) => `${d} meal-${s} |`, (d: string, s: number) => `meal-${s} ${d}:`, (d: string, s: number) => `${d}\nMeal ${s}:`, (_d: string, s: number) => `meal-${s} |`, (_d: string, s: number) => `Meal ${s}`];
    let read = 0, total = 0;
    for (const join of joins) for (const word of beside) for (const [i, form] of forms.entries()) for (const next of forms) for (const shape of [(p: string, f: string) => `${p} ${f}`, (p: string, f: string) => `${p} Bowl | ${f}`, (p: string, f: string) => `${f} ${p}`]) {
      const parts = [shape(forms[i % 3](days[0], 4), "beef 101 g"), shape(`${word}${form(days[1], 2)}`, "eggs 102 g"), shape(next(days[2], 1), "rice 103 g")], text = parts.join(join), out = readMeals(text); total += 3;
      for (const m of out) if ("items" in m) {
        read += 1; const at = m.items[0].grams! - 101, own = parts[at].match(/\d{4}-\d\d-\d\d/)?.[0], before = parts.slice(0, at).join("\n").match(/\d{4}-\d\d-\d\d/g)?.at(-1);
        expect([m.items.length, m.date, m.slot], text).toEqual([1, own ?? before, ["meal-4", "meal-2", "meal-1"][at]]);
        if (at === 1) expect(/NYE|3\/11|Leftovers/.test(word) || (!own && /Wed|tomorrow/.test(word)), text).toBe(false);
      }
      if (out.filter((m) => "items" in m).length < 3) expect(out.some((m) => "why" in m), text).toBe(true);
    }
    expect(read / total).toBeGreaterThan(0.3);
  });
});

describe("the foods of a meal", () => {
  const foods = (text: string) => { const [m] = readMeals(`${TUE} meal-4 | Bowl | ${text}`); return "items" in m ? Object.fromEntries(m.items.map((i) => [i.name, i.grams])) : m.why; };
  it("have their grams, in the ways that people write them", () => {
    for (const [text, items] of [["chicken 180; rice 200", { chicken: 180, rice: 200 }], ["chicken 180 g, rice 200 g", { chicken: 180, rice: 200 }], ["chicken: 180g / rice = 200g", { chicken: 180, rice: 200 }], ["180 g chicken + 200 g of rice.", { chicken: 180, rice: 200 }], ["chicken ~180 | rice 200 g", { chicken: 180, rice: 200 }], ["chicken 180 and rice 200", { chicken: 180, rice: 200 }],
      ["Rice, white, cooked 200; milk, 2% 250; 7 Up 100", { "Rice, white, cooked": 200, "milk, 2%": 250, "7 Up": 100 }], ["90/10 beef 150; milk 2% 250 g; 2 g salt", { "90/10 beef": 150, "milk 2%": 250, salt: 2 }], ["lunch meat 80 g; sun dried tomatoes 30 g; breakfast sausage 60 g", { "lunch meat": 80, "sun dried tomatoes": 30, "breakfast sausage": 60 }],
      ["eggs 2 large (100 g); olive oil 1 tbsp (14 g); bread 2 slices (60 g); banana 1 medium (118 g)", { eggs: 100, "olive oil": 14, bread: 60, banana: 118 }], ["2 large eggs (100 g), 1 tbsp of olive oil (14 g), bread 60 g (2 slices)", { eggs: 100, "olive oil": 14, bread: 60 }], ["oats 60 g (1/2 cup), milk 200 g", { oats: 60, milk: 200 }],
      ["chicken 180 g; rice 200 g | ~650 kcal", { chicken: 180, rice: 200 }], ["chicken 180 g; rice 200 g (650 kcal)", { chicken: 180, rice: 200 }],
      ["rice 200 g (cooked), chicken 180 g grilled; beans 100 g, drained", { "rice cooked": 200, "chicken grilled": 180, "beans drained": 100 }]] as [string, object][]) expect(foods(text), text).toEqual(items);
  });
  it("are not guessed: one that is unclear leaves the meal out", () => {
    for (const bad of ["2 eggs", "steak 6 oz", "250 ml milk", "rice 1 cup", "chicken 5000", "chicken 100; 2 eggs", "chicken 100 g rice 200", "olive oil 5 rice 200", "chicken 180; protein 45 g", "calories 650", "eggs x2", "eggs 3; oats 60", "salmon 160 (baked)", "salmon 160 g (with satay)", "chicken 180 rice 200", "chicken 180/rice 200", "chicken 180+rice 200", "chicken 180&rice 200", "chicken 180-rice 200", "almonds 10; oats 60",
      "eggs 2 large 100", "beef 150 g; beef 100 g", "NYE: beef 150 g", "Chili - beef 150 g", "beef 150 - 200 g", "beef 150-200 g", "beef 150 to 200 g", "beef 150 g to 200 g", "beef 150 g - 200 g", "2 x beef 150 g", "beef 150 g; tomorrow beans 200 g", "a 29; b 29; c 29; d 29; e 29; f 29; g 29; h 29; i 29"]) expect(foods(bad), bad).toBe(FOODS);
  });
  it("give the meal its name when it has none, and are never the name themselves", () => {
    for (const text of ["chicken 180; rice 200", "chicken 180 | rice 200", "| 180 g chicken | rice 200"]) expect(readMeals(`${TUE} meal-4 | ${text}`), text).toEqual([meal(TUE, 4, "Chicken & rice", { chicken: 180, rice: 200 })]);
    for (const [text, title] of [["meal-4 Oats: oats 60 g", "Oats"], ["meal-4 breakfast tacos | oats 60 g", "breakfast tacos"], ["meal-4 | Dinner | oats 60 g", "Dinner"], ["meal-4 | Dinner | Oats | oats 60 g", "Oats"], ["meal-4 | Bowl 650 kcal | oats 60 g", "Bowl 650 kcal"]]) expect(readMeals(`${TUE} ${text}`), text).toEqual([meal(TUE, 4, title, { oats: 60 })]);
    for (const bad of ["satay sauce 2 tbsp | salmon 160 g", "2 eggs | oats 60 g", "eggs 2 | oats 60 g", "mushrooms 1 cup | rice 200 g", "chicken 180 with satay | rice 200 g", "Chicken bowl 650 | chicken 180; rice 200", "Pasta 650 | pasta 180", "Chicken bowl", ""]) expect(readMeals(`${TUE} meal-4 | ${bad}`), bad).toEqual([noFoods(TUE)]);
  });
  it("takes no time for a text that is made to be slow", () => {
    const start = performance.now();
    for (const part of ["on ", "tue ", "1 ", "- ", "| ", "a, ", "meal-4 ", "beef 150 g ", "beef 150 g; on ", "1 cup ", "cooked ", `${TUE} to `]) for (const text of [part, `${TUE} meal-4 | ${part}`, `beef 150 g; ${part}`]) readMeals(text.slice(0, -part.length) + part.repeat(Math.floor(1_900 / part.length)));
    expect(performance.now() - start).toBeLessThan(2_000); expect([readMeals(""), readMeals(" \n | \n---")]).toEqual([[], []]);
  });
});
