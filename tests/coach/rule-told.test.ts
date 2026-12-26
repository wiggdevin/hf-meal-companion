/** The allergies and diets that a message tells of the person who writes: every common way to say it, and none of the talk around food. */
import { describe, expect, it } from "vitest";
import { foodRulesTold } from "@/lib/coach/rule-told";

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
    I need to be gluten free`))("%s", (message) => { expect(foodRulesTold(message)).not.toEqual([]); });
  it("says from where to where it goes", () => {
    expect(foodRulesTold("Hi! I'm vegan and allergic to kiwi. What can I have?")).toEqual(["i am vegan and allergic to kiwi"]);
    expect(foodRulesTold("I can't have kiwi and I'm allergic to eggs")).toEqual(["i cant have kiwi and i am allergic to eggs"]);
    expect(foodRulesTold("I'm allergic to eggs, kiwi and mango, what can I have?")).toEqual(["i am allergic to eggs", "kiwi and mango"]);
    expect(foodRulesTold("I'm allergic to eggs, how much chicken should I have?")).toEqual(["i am allergic to eggs"]);
  });
  it("reads a long message quickly", () => {
    const start = performance.now();
    for (const words of ["i am ", "i am really ", "i have a and ", "i cant eat kiwi ", "when i eat my throat ", "remember my ", "vegan and "]) foodRulesTold(words.repeat(1_000));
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
    I don't eat eggs for breakfast`))("%s", (message) => { expect(foodRulesTold(message)).toEqual([]); });
});
