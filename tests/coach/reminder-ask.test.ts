import { describe, expect, it } from "vitest";
import { classifyMedical } from "@/lib/coach/deflect";
import { asksForList, asksForReminder, asksToEnd, isPlainReminder, promisesReminder, saysAgain, saysWhen, withoutReminderTalk, wordsNobodySaid } from "@/lib/coach/reminder-ask";

const all = (check: (text: string) => boolean, yes: readonly string[], no: readonly string[]) => {
  for (const text of yes) expect(check(text), text).toBe(true);
  for (const text of no) expect(check(text), text).toBe(false);
};
describe("what a person says about reminders", () => {
  it("knows when they ask for one", () => all(asksForReminder,
    ["remind me to stretch at 8", "Can you set a reminder for 5?", "don't let me forget the rice at 6", "Set an alarm for the oven", "tell me at 5 to take the chicken out", "make sure I don't forget my shake", "ping me tomorrow"],
    ["What's for dinner?", "remind me what I ate yesterday", "Remind me how much protein I need", "don't remind me again", "Stop the reminders", "I remember the recipe", "tell me about lunch"]));
  it("knows when they ask for the list and nothing else, and when one has to go", () => {
    all(asksForList, ["What reminders do I have?", "show me my reminders", "Can you list all my reminders please?", "Which reminders are set right now?", "do I have any reminders", "my reminders"],
      ["What reminders do I have about milk?", "delete my reminders", "show my meals", "do I have any reminders for tomorrow and what's for lunch?", "remind me to stretch at 8"]);
    all(asksToEnd, ["delete my stretch reminder", "stop reminding me to stretch", "I don't need that one any more", "cancel the second"], ["make that 9", "remind me to stretch at 8", "what reminders do I have?"]);
  });
  it("knows when they named a time, and when it has to come again", () => {
    all(saysWhen, ["at 5", "tomorrow morning", "in an hour", "after lunch", "at noon", "at eight"], ["remind me to stretch", "remind me tomorrow", "set a reminder please"]);
    all(saysAgain, ["every day at 8", "on Mondays at 8", "each morning", "daily at 9", "weekdays at 7", "three times a week"], ["on Monday at 8", "today at 5", "tomorrow at 9", "in an hour"]);
  });
  it("lets a plain request through, whatever it is about, and no question about a medicine", () => {
    all(isPlainReminder,
      ["remind me to take my medication at 8", "Please remind me to take my ibuprofen at 8 p.m. every day.", "Can you remind me about my blood test on Friday at 9?", "set a reminder to refill my prescription tomorrow at noon", "Hey, remind me at 9 pm to take my pills"],
      ["remind me how much ibuprofen I can take", "Remind me to take my pills at 8. How many should I take?", "remind me to ask what dose is safe, is it safe to take two?", "remind me to take ibuprofen at 8, or should I take more?",
        "Should I take my medication at 8?", "How much should I take? Remind me at 8", "is my colitis worse? remind me at 8", "remind me to kill myself at 8", "I have a flare. Remind me to take my medicine at 8"]);
    expect(classifyMedical("remind me to take my medication at 8").deflect, "the case that this is for").toBe(true);
  });
});
describe("their own words", () => {
  it("finds the words that nobody said, and every number", () => {
    const said = ["remind me to take the chicken out at 5", "stretching is hard"];
    expect(wordsNobodySaid("Take the chicken out", said)).toEqual([]);
    expect(wordsNobodySaid("Take out the chickens and stretch", said)).toEqual([]);
    expect(wordsNobodySaid("Take the frozen chicken out for 200 g protein", said)).toEqual(["frozen", "200", "g", "protein"]);
    expect(wordsNobodySaid("Take 2 pills", ["remind me to take my pills at 8"])).toEqual(["2"]);
    expect(wordsNobodySaid("Take 2 pills", ["remind me to take two pills at 8"])).toEqual([]);
    expect(wordsNobodySaid("Berries for Mum's cake", ["berry, for mum’s cakes"])).toEqual([]);
  });
});
describe("what the reply says about reminders", () => {
  it("knows a promise", () => all(promisesReminder,
    ["I'll remind you at 5 p.m. today.", "Done. Your reminder is set for 5.", "Reminder set.", "I've set a daily reminder for you.", "Set a reminder for 5 pm.", "You'll get a notification at 5."],
    ["What time should I remind you?", "Tell me a time and I'll remind you.", "Shall I set a reminder?", "I'll remind you that your plan has 150 g of protein.", "I cannot set reminders.", "Your lunch is at 1.", "Open Settings to see your reminders."]));
  it("keeps the rest of the reply", () => {
    expect(withoutReminderTalk("You have 40 g of protein left. I'll remind you at 5 p.m. to take the chicken out.")).toBe("You have 40 g of protein left.");
    expect(withoutReminderTalk("I'll remind you at 8 a.m. every day.")).toBe("");
    expect(withoutReminderTalk("Done. That one is gone. Lunch is at 1.")).toBe("Lunch is at 1.");
  });
});
