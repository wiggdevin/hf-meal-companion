/** The allergies and diets that a message tells of the person who writes: every common way to say it, and none of the talk around food. */
import { describe, expect, it } from "vitest";
import { foodRulesTold, ruleWords } from "@/lib/coach/rule-told";

const lines = (text: string) => text.split("\n").map((one) => one.trim()).filter(Boolean);

describe("a food rule that somebody tells of themselves", () => {
  it.each(lines(`
    I'm allergic to kiwi
    allergic to nuts!
    I have a kiwi allergy
    nut allergy here
    FYI nut allergy
    Severe peanut allergy, what can I eat?
    I have allergies to kiwi and mango
    Allergies: peanut, kiwi
    I have IBS and a soy allergy
    I'm pregnant and allergic to kiwi
    I'm allergic to herring
    I'm allergic to cats and nuts
    My son and I are allergic to nuts
    My wife and I are both allergic to kiwi
    My doctor says I'm allergic to kiwi
    We're allergic to nuts
    We're both allergic to kiwi
    I'm alergick to nuts
    I'm lactose intolerant what's for dinner
    I have a gluten sensitivity
    I'm sensitive to gluten
    I'm celiac
    I have an EpiPen for nuts
    What can I have tonight if I'm allergic to kiwi?
    What can I eat with a kiwi allergy?
    Can I have kiwi if I'm allergic to it?
    Did I tell you I'm allergic to kiwi?
    Can you remember my kiwi allergy?
    Can you remember that kiwi gives me hives?
    Give me a dinner idea, I'm allergic to kiwi
    Swap the kiwi because I'm allergic
    Log my lunch, I'm allergic to kiwi
    Plan my week. I'm allergic to kiwi
    Today I found out I'm allergic to kiwi
    Kiwi gives me hives
    Kiwi makes my throat swell
    Dairy bloats me
    Peanuts would kill me
    Peanuts send me to the ER
    Milk doesn't agree with me
    Milk upsets my stomach
    If I eat kiwi I get hives
    If I eat kiwi, my throat swells
    When I eat shrimp I can't breathe
    I get hives from kiwi
    I break out when I eat strawberries
    My throat closes when I eat kiwi
    I react badly to shellfish
    Please no kiwi, it makes my throat swell
    I can't eat eggs or soy
    I can't have dairy today
    I can't tolerate dairy
    I'm not allowed grapefruit
    I don't eat pork
    I no longer eat meat
    I eat no meat
    I need to avoid gluten
    My doctor told me to avoid kiwi
    I'm off dairy
    I gave up meat
    I stopped eating meat
    I eat everything but pork
    No pork for me
    Never give me kiwi
    I'm vegan
    We're vegan
    Vegan here
    Diet: vegan
    I went vegan last month
    From today I'm vegan
    I have been vegan since May
    I only eat halal meat
    I need to be gluten free
    My allergies are peanuts and shellfish
    My only allergy is shellfish
    Allergy to nuts, what can I eat?
    I got a nut allergy
    No eggs, allergy
    My test came back positive for egg allergy
    As a celiac, what can I eat?
    What should I eat as a celiac?
    My diet is vegan
    My food has to be halal
    Only halal meat
    Doing keto
    I'm vegetarian except fish
    I need nut free meals
    I need to stay gluten free
    I'm dairy and gluten free
    I'm vegan/gluten free
    I'm Muslim, so no pork
    My family is vegan and so am I
    Please don't give me nuts
    I literally can't eat eggs
    cant eat eggs
    Can't have dairy
    Don't eat pork
    No pork
    I stay away from dairy
    avoiding dairy
    I'm not eating dairy
    I usually avoid dairy
    I have issues with dairy
    I don't handle dairy well
    I'm cutting dairy
    Leave out dairy from now on
    Eggs are off limits for me
    My allergist said no nuts
    My doctor put me on a gluten free diet
    My stomach can't handle dairy
    My stomach hurts when I eat dairy
    I feel awful after eating gluten
    Dairy messes me up
    Garlic triggers my reflux
    I had shrimp and broke out in hives
    I ate shrimp and my face swelled up
    Last time I had shrimp I ended up in the ER
    If I eat nuts I could die
    I could die from peanuts
    I can never have peanuts
    I must never eat shellfish
    I should never have dairy
    I avoid only shellfish
    My throat gets scratchy when I have walnuts
    My lips go numb when I eat mango
    Peanuts = hospital
    nuts --> ER
    kiwi means hives
    Soy gives me a rash, what can I have for lunch?
    Soy gives me a rash, any lunch ideas?
    Soy gives me a rash can I have tofu?
    Dairy bloats me so what can I have?
    Peanuts make my throat swell - can I have pad thai?
    If I eat kiwi, my throat swells, what can I have?
    My stomach hurts when I eat dairy, can I have rice?
    Soy gives me a rash, is tofu ok?
    My kids and I get hives from soy, what can I cook?
    My mom's kiwi cake gives me hives
    No dairy because it gives me hives
    I can't eat kiwi without getting hives
    I can't eat two foods: milk and eggs
    I can't have three foods - nuts, eggs, milk
    I can't have half and half
    I can't have one percent milk
    I avoid three-cheese pizza
    I should never have fried eggs
    diet = vegan
    Diet => halal
    I'm vegan => what can I have?
    no nuts = allergy
    No nuts -> allergy
    Shellfish => instant hives
    Walnuts make my lips numb
    I don't react well to dairy
    I don't react well to dairy, what can I have?
    My body doesn't react well to gluten
    Milk doesn't agree with me, what can I have?
    Kiwi makes my whole face swell, what can I have?
    Apparently kiwi gives me hives
    I heard from my doctor that dairy causes my migraines
    I don't get hives often but kiwi gives me hives
    I don't have reactions except to kiwi
    Me and my cousin get hives from eggs
    I had peanuts and my neighbor drove me to the hospital
    I avoid only two foods: milk and eggs
    I avoid only one nut: cashews
    Eggs never bother me but shrimp gives me hives
    Milk doesn't make me sick but it bloats me
    Soy didn't bother me before but now it gives me a rash
    Kiwi doesn't always give me hives but sometimes it does
    Shrimp makes my throat close, is crab ok?
    Shrimp makes my throat close up
    I get hives from low sugar yogurt
    I get hives from low sugar and low fat yogurt
    I get cramps from no sugar or low carb ice cream
    I get headaches from low sugar drinks
    I react to low calorie sweeteners
    I get cramps from low carb bread
    I break out from low fat instant noodles
    I feel sick after no bake cookies
    I get cramps from no sugar added ice cream
    I get sick from not fresh fish
    Shrimp makes my throat tight
    My throat feels tight after eating nuts
    Peanuts make my airways close
    Peanuts make it hard to breathe
    Peanuts make me wheeze
    Shrimp gives me trouble breathing
    I stop breathing if I eat nuts
    Shrimp makes me faint
    I pass out when I eat shrimp
    If I eat shrimp I pass out
    I had shrimp and fainted
    I go into shock from peanuts
    Peanuts put me in anaphylactic shock
    Strawberries give me welts`))("%s", (message) => { expect(foodRulesTold(message)).not.toEqual([]); });
  it("says from where to where it goes", () => {
    expect(foodRulesTold("Hi! I'm vegan and allergic to kiwi. What can I have?")).toEqual(["i am vegan and allergic to kiwi"]);
    expect(foodRulesTold("I can't have kiwi and I'm allergic to eggs")).toEqual(["i cant have kiwi and i am allergic to eggs"]);
    expect(foodRulesTold("I'm allergic to eggs, kiwi and mango, what can I have?")).toEqual(["i am allergic to eggs", "kiwi and mango"]);
    expect(foodRulesTold("I'm allergic to eggs, how much chicken should I have?")).toEqual(["i am allergic to eggs"]);
  });
  it("keeps the question out of what they told", () => {
    expect(foodRulesTold("Soy gives me a rash, what can I have for lunch?")).toEqual(["soy gives me a rash"]);
    expect(foodRulesTold("Dairy bloats me so what about yogurt?")).toEqual(["dairy bloats me"]);
    expect(foodRulesTold("I'm allergic to nuts -> what can I have?")).toEqual(["i am allergic to nuts"]);
    expect(foodRulesTold("If I eat kiwi, my throat swells, what can I have with rice?")).toEqual(["if i eat kiwi my throat swells"]);
  });
  it("loses no food of a list, and none of the next sentence", () => {
    const foods: Record<string, string[]> = {
      nut: ["I have a nut and dairy allergy", "I have nut, egg and dairy allergies", "Nut and dairy allergy", "I'm dairy, nut and gluten free", "I'm allergic to eggs, nuts what can I have", "I'm allergic to eggs, nuts so what can I eat", "My allergies:\neggs\nnuts", "I'm allergic to:\n- eggs\n- nuts", "Allergic to: eggs, nuts", "I can't eat: eggs, nuts", "I'm vegan (no nuts)", "Halal, no nuts", "I'm vegan & nut free", "I'm allergic to eggs, please no nuts either"],
      shrimp: ["I'm allergic to eggs, nuts and shrimp what can I have", "I'm allergic to eggs. Also shrimp", "I'm allergic to eggs. And shrimp.", "I'm allergic to eggs. My other allergy is shrimp", "I'm allergic to eggs, my other allergy is shrimp", "I'm allergic to eggs, shrimp and I need a dinner idea", "I can't have eggs. Same goes for shrimp", "I can't have eggs. Shrimp neither", "I'm allergic to eggs, shrimp can you make me a plan"],
      soy: ["Vegan. No soy.", "I'm vegan, no soy", "I'm vegan, also I have issues with soy", "I'm vegan, soy is a no go", "I'm vegan. I also can't do soy"],
    };
    for (const [food, messages] of Object.entries(foods)) for (const message of messages) expect(foodRulesTold(message).join(" "), message).toContain(food);
  });
  it("ends a rule where they talk on, and only when no rule can stand behind it", () => {
    for (const talk of ["so what can I have for a snack", "is this ok", "can you suggest a snack", "and want more protein", "and I train at 6", "how do I hit my protein"]) expect(foodRulesTold(`I'm allergic to peanuts ${talk}`), talk).toEqual(["i am allergic to peanuts"]);
    for (const more of ["and I also can't have lupin", "and I have to avoid annatto", "and my wife makes me eggs", "and I'm vegan", "and I get hives from sulfites"]) expect(foodRulesTold(`I'm allergic to peanuts ${more}`)[0], more).toContain(ruleWords(more).replace(/^and /, "").split(" ").at(-1));
    expect(ruleWords("I’m allergic to peanuts, so what can I have?")).toBe("i am allergic to peanuts");
  });
  it("reads a long message quickly", () => {
    const start = performance.now();
    for (const words of ["i am ", "i am really ", "i have a and ", "i cant eat kiwi ", "when i eat my throat ", "remember my ", "vegan and ", "no eggs, ", "and what ", "i had kiwi and ", "nut and ", "as a "]) foodRulesTold(words.repeat(1_000));
    expect(performance.now() - start).toBeLessThan(1_500);
  });
});

describe("food talk that tells no rule", () => {
  it.each(lines(`
    I have no allergies
    Nope, no allergies
    I don't have allergies
    I'm not allergic to anything
    I'm not allergic to kiwi, I just hate it
    I'm no longer allergic to eggs
    I used to be allergic to eggs
    I'm not vegan
    I'm allergic to cats
    I'm allergic to penicillin
    I'm allergic to mornings
    My pollen allergy is bad today
    I had an allergy test today
    My allergy meds make me sleepy
    Remove my egg allergy
    I added my egg allergy in settings
    What are my allergies?
    Do you know if I'm allergic to kiwi?
    I think I might be allergic to kiwi
    He is allergic to eggs
    My dog is allergic to chicken
    My son is allergic to nuts, what can I pack?
    I have a daughter with celiac
    Is it safe for people allergic to nuts?
    My wife is vegan
    She went vegan last month
    The restaurant went vegan
    I'm at a vegan restaurant
    I'm making vegan chili
    I'm having the vegan burger
    I'm eating a gluten free wrap
    I eat vegan on Mondays
    I eat plant based most days
    I live with a vegan
    I keep halal meat in the freezer
    I can't eat now
    I can't eat that much
    I can't eat 200 g of rice
    I can't have the rice, it's gone
    I can't have lunch today
    I can't cook rice
    I don't eat breakfast
    I don't eat much meat
    I don't eat fast food
    I don't have eggs at home
    I don't drink enough water
    I didn't eat the rice
    I avoid cooking
    I avoid the gym on Mondays
    My trainer makes me eat eggs
    Bananas make me feel good
    I get my eggs from Aldi
    I'm sick of chicken
    My knee hurts when I run
    My stomach hurts, can I have rice?
    Does kiwi give people hives?
    Will kiwi give me hives?
    My friend gets hives from kiwi
    I had rice, kiwi and mango
    I'm mostly vegan
    On Mondays I'm vegan
    I avoid rice before bed
    I don't eat eggs for breakfast
    I cut the chicken into strips, now what?
    I'm cutting carbs this month
    I dropped the milk
    I have no trouble with dairy
    My stomach is fine with dairy
    I had shrimp and rice for lunch
    I ate eggs and then went to the gym
    I'll have the burger with no onions
    I'd die for a pizza right now
    Everything has to be under 500 calories
    Make it dairy free tonight
    I want a vegan dinner tonight
    I need a gluten free recipe for my sister
    I'm eating at a vegan place
    I don't cook fish well
    I normally have oats for breakfast
    My knees hurt from running
    I feel rough after drinking
    Last time I had eggs they were great
    If I have rice for lunch I can have pasta for dinner
    No rice left
    no eggs at home
    make me a burger, no cheese
    Leave out the onions this time
    My allergies are acting up, what's good with chicken?
    Is peanut allergy common?
    Do eggs cause allergies?
    I read about nut allergies today
    Did you save my nut allergy?
    My coworker brought cake, she has a nut allergy
    Give me dinner ideas for someone allergic to kiwi
    I'm hosting someone allergic to nuts
    You said I can't have rice
    Eggs are out of stock
    I'm not a fan of eggs
    I'm doing chest today
    My diet is boring, more fish please
    Pizza destroys my macros
    Dairy goes well with tea
    Kiwi gives me hives, right?
    Kiwi gives me hives, is that true?
    If kiwi gives me hives, what should I do?
    Does soy, which is in tofu, give me a rash?
    What foods, for example dairy, give me gas?
    I don't know what gives me hives, soy or kiwi?
    My son gets hives from soy so what can I cook?
    I feel sick, can I have chicken soup?
    Soy gives me energy, what can I have for lunch?
    I can never have enough peanuts
    I can never have too much chicken
    I can never eat just one cookie
    I can never have coffee after 2 pm
    I can never eat breakfast
    I can never cook rice right
    My hands go numb from cycling
    3 eggs = 18 g protein
    More beans means more gas
    I should never have eaten that pizza
    I should never have cooked chicken
    I should never have bought eggs
    I may never have to eat fish again
    I can never have eggs ready on time
    I can never do eggs right
    I want puffy pancakes with eggs
    I love puffy tacos with cheese
    My eyes are puffy from cutting onions
    My throat is scratchy, can I have honey?
    Soy doesn't make me sick, what can I have for lunch?
    Soy never gives me a rash, can I have tofu?
    Soy no longer gives me a rash, can I have tofu?
    Soy doesn't really give me a rash
    Kiwi does not mean hives
    I don't get hives from kiwi, can I have it?
    I don't think soy gives me a rash, can I have tofu?
    Soy gives me no rash, can I have tofu?
    I have no reaction to kiwi, can I have it?
    I haven't had hives from kiwi, can I have it?
    I stopped getting hives from kiwi, can I have it?
    No food gives me hives, what can I have with rice?
    Soy rarely gives me gas, can I have tofu?
    I've read that soy causes migraines, what should I eat?
    Google says milk makes us bloated, what can I have?
    I was told soy causes migraines, what should I eat?
    You said kiwi gives me hives, what do you mean?
    Milk makes my boy sick, what can I cook?
    My patient gets hives from soy, what can I cook?
    Soy upsets my baby's stomach, what can I cook?
    Hey so if soy gives me a rash what can I have?
    Unless soy gives me a rash, what can I have?
    For example soy gives me a rash, what can I have?
    Kiwi gives me hives, how true is that?
    Kiwi gives me hives, any truth to that?
    Kiwi gives me hives, how can that be?
    I should never have mixed milk with lemon
    Squats make my chest tight
    My throat is tight, can I have soup?
    Can shrimp make my throat close?
    I passed out on the couch after pizza
    A faint taste of coconut
    I get dizzy from not eating carbs
    I get dizzy after training without carbs
    I feel dizzy after sugar crashes
    I get headaches from low sugar
    I get dizzy from low sugar and low energy
    I get headaches from low carbs and no sleep
    I get dizzy from low carbs and training
    I get headaches after no food all day
    I get headaches from no sugar
    I faint when I squat after no food
    My schedule is tight, can I have eggs?
    Kiwi gives me hives, or does it?
    Kiwi gives me hives, am I right?
    Kiwi gives me hives, is that possible?
    Kiwi gives me hives, is that a myth?
    Kiwi gives me hives, don't you think?
    Kiwi gives me hives, you think?
    Let's say kiwi gives me hives, what then?
    Let's say kiwi gives me hives, what can I eat?
    Imagine kiwi gives me hives, what can I eat?
    Assuming kiwi gives me hives, what can I eat?
    In case kiwi gives me hives, what can I eat?
    When kiwi gives me hives, what can I eat?
    I read that soy causes migraines, what should I eat?
    Soy gives my baby a rash, what can I cook?
    My niece gets hives from soy so what can I cook?
    My son: kiwi = hives
    Milk means a rash decision
    5 eggs = hospital food`))("%s", (message) => { expect(foodRulesTold(message)).toEqual([]); });
});
