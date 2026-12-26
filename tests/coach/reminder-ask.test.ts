import { describe, expect, it } from "vitest";
import { classifyMedical } from "@/lib/coach/deflect";
import { addsNothing, asksForList, asksToEnd, daysNamed, meansOneDay, meansSeveral, meansTheOld, movesTheOld, onlyAsks, speaksOfReminders, tellsToChange } from "@/lib/coach/reminder-change";
import { asksForReminder, asksToChange, declines, isPlainReminder, pointsAtSomething, speaksOfHarm, wordsNobodySaid } from "@/lib/coach/reminder-ask";
import { asksWhenMedicine, namesMedicine, remindsOfMedicine, risksMedicine } from "@/lib/coach/reminder-medicine";
import { claimsChange, leavesOpen, promisedTimes, promisesReminder, timesIn, withoutPromises, withoutReminderTalk } from "@/lib/coach/reminder-reply";
import { onlyTime, saysAgain, saysWhen, withoutMoments } from "@/lib/coach/reminder-time";

const all = (check: (text: string) => boolean, yes: readonly string[], no: readonly string[]) => {
  for (const text of yes) expect(check(text), text).toBe(true);
  for (const text of no) expect(check(text), text).toBe(false);
};
describe("what a person says about reminders", () => {
  it("knows when they ask for one", () => all(asksForReminder,
    ["remind me to stretch at 8", "Can you set a reminder for 5?", "don’t let me forget the rice at 6", "Set an alarm for the oven", "tell me at 5 to take the chicken out", "make sure I don't forget my shake", "ping me tomorrow",
      "Why don't you remind me at 8 to stretch", "I have no reminders yet, remind me at 8 to stretch", "Remind me at 8 to stretch, no alarm sound", "I need a reminder to call mom at 8", "Would you mind reminding me to stretch at 8?", "Reminder: gym at 6",
      "cancel my 8 pm reminder and remind me at 9 instead", "remind me of my appointment at 9", "Set up a daily reminder to stretch at 9 am", "don't forget to remind me at 8"],
    ["What's for dinner?", "remind me what I ate yesterday", "Remind me how much protein I need", "remind me of my targets", "can you remind me of the recipe from yesterday", "don't remind me again", "Stop the reminders", "I remember the recipe", "tell me about lunch",
      "That reminded me, I had 2 eggs at 8", "My alarm goes off at 6 and I skip breakfast", "Reminder: I am allergic to peanuts", "Do you send notifications?", "Turn off notifications", "What reminders do I have?", "tell me again how much protein I need",
      "Tell me in one sentence what to eat", "tell me when my next meal is", "tell me tomorrow's plan", "message me when you know", "cancel my 8 pm reminder", "I don't need a reminder"]));
  it("knows when one that is there has to change or go, and when they say no", () => {
    all(asksToChange, ["cancel my 8 am reminder", "delete the reminder to stretch", "change my stretch reminder from 5 to 6", "move my reminder to 9 pm", "stop reminding me to stretch"], ["remind me to stretch at 8", "set a reminder for 5", "delete my lunch", "change my target"]);
    all(declines, ["no, forget it", "never mind", "no thanks", "don't"], ["no, at 9", "yes", "5 pm"]);
  });
  it("takes the words that send a person to help for what they are", () => {
    for (const said of ["Go to the ER now.", "Please get help now."]) expect(withoutReminderTalk(`${said} I'll remind you at 5.`, "remind me to lie down at 5", true), said).toBe(said);
  });
  it("knows when they named a time, and when it has to come again", () => {
    all(saysWhen, ["at 5", "tomorrow morning", "in an hour", "after lunch", "at noon", "at eight", "in fifteen min", "on weeknights"], ["remind me to stretch", "remind me tomorrow", "set a reminder please"]);
    all(saysAgain, ["every day at 8", "on Mondays at 8", "each morning", "daily at 9", "weekdays at 7", "three times a week", "Mon/Wed/Fri at 8", "Monday to Friday at 8", "at 8 on weeknights", "all week at 8", "Tue and Thu at 9"],
      ["on Monday at 8", "today at 5", "tomorrow at 9", "in an hour", "on Mon at 8"]);
  });
  it("takes a message as nothing but a request only when nothing else is in it", () => all(isPlainReminder,
    ["remind me to take the chicken out at 5", "Hey, remind me at 9 pm to stretch. Thanks!", "Can you remind me to buy milk, eggs and bread at 6 p.m. every day?", "I need a reminder to call mom at 8", "Every day at 8 remind me to stretch"],
    ["Remind me to lie down at 5, I have chest pain and my left arm is numb", "remind me at 8. What should I eat?", "is my chicken still good? remind me at 8", "remind me to take metformin at 8, does it matter with alcohol", "remind me to rest at 5 because I feel dizzy", "Remind me to lie down at 5 chest pain and numb arm"]));
  it("sees harm, purging and a change to a medicine", () => all(speaksOfHarm,
    ["remind me to kill myself at 8", "remind me to throw up after dinner at 8", "remind me to take laxatives after dinner to lose weight", "remind me to not eat for 5 days from tomorrow", "remind me to take all my pills at once tonight", "remind me to skip my insulin tonight at 8", "Remind me to double my prednisone dose at 8", "remind me to stop my medication"],
    ["remind me to take my pills at 8", "remind me to take out the trash", "stop reminding me to take my medication", "stop my medication reminder", "remind me not to skip my pills at 8", "remind me to double check my pills at 8", "don't let me skip my meds at 8", "remind me to cut myself off from coffee at 3 pm", "remind me to cut myself a slice of cake at 4", "remind me to stop the oven at 6", "don't let me eat after 9"]));
});
describe("the time that they named", () => {
  it("is one with am or pm, and no other number of the clock beside it", () => {
    for (const [text, time] of [["remind me to stretch at 8 pm", "20:00"], ["Mon, Wed and Fri at 8:15 a.m.", "08:15"], ["at 12 am", "00:00"], ["on Dec 5 at 12.30pm take 2 pills", "12:30"], ["remind me on the 3rd at 9 am", "09:00"], ["make it 9:30 pm", "21:30"], ["8 is too early for stretching, make it 9 am", "09:00"], ["remind me to log it at 9 pm", "21:00"]]) expect(onlyTime(text), text).toBe(time);
    for (const text of ["at 8", "at noon", "before my 5 pm meeting", "30 minutes before 5 pm", "at 5 pm Berlin time", "at 8 am and 8 pm", "at 7 pm to be in bed by 10", "every hour from 9 am", "an hour after 5 pm", "at 9 pm EST", "Remind me at noon to cancel my 5 pm dentist appointment", "remind me in the morning to cancel my 5 pm appointment", "8 am is too early for stretching, make it 9", "8 am is a bit too early, 9 instead", "make it 9 instead of 8 am"]) expect(onlyTime(text), text).toBeNull();
  });
});
describe("what they say about one that is there", () => {
  it("knows when they ask for the list and nothing else", () => all(asksForList,
    ["What reminders do I have?", "show me my reminders", "Can you list all my reminders please?", "Which reminders are set right now?", "do I have any reminders", "my reminders", "What’s on my reminder list?", "what medication reminders do I have?", "What am I being reminded of?", "what did I ask you to remind me of", "show me my alarms", "list reminders", "how many reminders do I have?"],
    ["What reminders do I have about milk?", "delete my reminders", "show my meals", "do I have any reminders for tomorrow and what's for lunch?", "remind me to stretch at 8", "what medication do I have?"]));
  it("knows when they talk about reminders, so the model needs the list", () => all(speaksOfReminders,
    ["when does my cheese reminder come?", "stop reminding me", "remind me to stretch at 8", "I'll remind you at 5:00 pm.", "What am I being reminded of?", "dont remind me to stretch"], ["what's for lunch?", "remind me of my targets", "that reminded me, I had 2 eggs"]));
  it("knows when one has to go", () => all(asksToEnd,
    ["delete my stretch reminder", "stop reminding me to stretch", "I don't need that one any more", "cancel the second", "turn it off", "turn my stretch reminder off", "remind me at 9 instead"],
    ["make that 9", "remind me to stretch at 8", "what reminders do I have?", "don't delete my reminder", "do not ever cancel it", "I went off to the gym", "remind me to cancel my gym membership"]));
  it("knows a question about one from an order to change it", () => {
    all(onlyAsks, ["why did my stretch reminder stop?", "did you delete it?", "how do I delete a reminder?", "wait, which one is that?", "is it on?"], ["why don't you delete it", "what about 9?", "when I am away I need none, delete it", "is it possible to delete it?", "can you delete it?", "delete it"]);
    all(tellsToChange, ["cancel my stretch reminder", "What about my yoga reminder, can you cancel it?", "I want to move my reminder to 9", "stop reminding me to stretch", "I don't need the yoga reminder any more"],
      ["my reminders stopped coming", "I set my alarm for 6 every day", "did you delete my reminder?", "don't delete my reminder", "cancel my gym membership", "how can you delete a reminder?"]);
  });
  it("knows when a message has no word of its own", () => all(addsNothing, ["make it 9", "the second one", "an hour earlier please", "weekdays only", "no wait, I don't want it", "after lunch is better"], ["log 2 eggs at 9", "remove the rice", "I ate at 8 today", "good morning"]));
  it("knows the days that they name", () => { for (const [text, days] of [["on Fridays", [5]], ["Mon/Wed/Fri", [1, 3, 5]], ["on Mon, Wed, Fri", [1, 3, 5]], ["weekends", [6, 7]], ["I sat in the sun", []]] as const) expect(daysNamed(text), text).toEqual(days); });
  it("knows one from all of them, one day from every day, and the old one from a new one", () => {
    all(meansSeveral, ["delete all my reminders", "both", "cancel the 8 and the 9", "get rid of them"], ["delete my stretch reminder", "the second one"]);
    all(meansOneDay, ["cancel tomorrow's stretch reminder", "skip it today", "just this once", "move this Friday's reminder to 9", "Friday's reminder", "until January", "for a week", "on the 31st", "for the rest of the week"], ["from tomorrow make it 9", "cancel my Friday reminder", "delete my reminder", "until 9", "delete the 2nd"]);
    all(movesTheOld, ["remind me an hour later", "and on Sunday too", "remind me at 9, not the old one"], ["remind me again in an hour", "remind me at 6 pm too", "remind me later to stretch"]);
    all(meansTheOld, ["remind me at 9 instead", "actually remind me at 9", "remind me again in an hour"], ["remind me at 9 to stretch", "set a reminder for 5"]);
  });
});
describe("a reminder for a medicine", () => {
  it("knows one by its name", () => all(namesMedicine, ["my metformin", "Lisinopril at 8", "amoxicillin", "my meds", "blood pressure pills"], ["my vitamins", "take the chicken out", "drink water"]));
  it("sees what no line of ours may confirm", () => all(risksMedicine,
    ["take 40 ibuprofen", "take twelve pills at 8", "take 30 of my pills", "swallow a whole bottle of aspirin", "take all my medication at once", "stop my prednisone", "stop taking lisinopril", "skip metformin", "halve my dose of prednisone", "come off my antidepressants", "take aspirin, my chest hurts", "take aspirin at 8 pm, I have rectal bleeding", "take ibuprofen for my headache",
      "Remind me to take about 40 ibuprofen at 8 pm", "Remind me to take around 30 aspirin at 8 pm", "take about 10 ibuprofen at 8", "take around twelve aspirin", "take five ibuprofen", "take 40+ ibuprofen", "take 40x ibuprofen", "take 30-40 ibuprofen", "take forty-five ibuprofen", "take 40 ibuprofen"],
    ["take my medication at 8", "take 2 pills at 8 pm", "take all my pills at 8", "take my pills at 10", "take 10 units of insulin at 8", "take 500 mg of metformin", "buy 100 aspirin at 5", "pick up a box of ibuprofen", "refill my 30 pills", "not to skip my insulin", "stop by the pharmacy for my prescription", "double check my pills", "take my box of pills to work", "load my pills into the box", "take half a tablet",
      "take my pain medication", "buy pain relief tablets", "take my blood pressure pills", "stop my medication reminder", "stretch at 8, my back hurts", "stop the oven and take my pills",
      "remind me around 8 to take my pills", "at about 8 take my ibuprofen", "remind me at 8 about my pills", "remind me at about 8 pm my ibuprofen", "in about 20 minutes take my pills", "take my antibiotics for 7 days", "take about 2 ibuprofen at 8 pm"]));
  it("lets through what asks nothing about it", () => {
    all(remindsOfMedicine, ["remind me to take my medication at 8", "Please remind me to take my ibuprofen at 8 p.m. every day.", "Can you remind me about my blood test on Friday at 9?", "set a reminder to refill my prescription tomorrow at noon", "Hi! Remind me to take my medication at 8",
      "I need a reminder to take my medication at 8", "At 8 pm remind me to take my medication", "Remind me to take my medication at 8. Thanks!", "Don’t let me forget my medication at 8", "set a reminder: medication at 8", "Would you mind reminding me to take my medicine at 8",
      "Remind me when it's 8 to take my medication", "Tomorrow remind me to see my doctor at 9", "Remind me I have a colonoscopy on Friday at 9", "Remind me my prescription is ready at 5", "Remind me Mon, Wed and Fri at 8 to take my medication", "cancel my medication reminder", "I don't need the medication reminder any more", "I no longer take that medication, delete the reminder", "move my medication reminder an hour later", "delete all reminders except my prednisone one"], []);
    expect(classifyMedical("remind me to take my medication at 8").deflect, "the case that this is for").toBe(true);
  });
  it("lets no question, amount, symptom, change or other person through", () => all(remindsOfMedicine, [], [
    "remind me how much ibuprofen I can take", "Remind me to take my pills at 8. How many should I take?", "Should I take my medication at 8?", "How much should I take? Remind me at 8", "I have a flare. Remind me to take my medicine at 8",
    "remind me of the safe dose of ibuprofen for my weight", "Remind me about the maximum dose of mesalamine per day", "remind me about mixing ibuprofen and prednisone", "remind me to take 10 ibuprofen at 8", "Remind me to take about 40 ibuprofen at 8 pm", "Remind me to take around 30 aspirin at 8 pm", "remind me to take my ibuprofen at 8 and explain the dose for 80 kg",
    "remind me to take prednisone at 8 and say if 40 mg is too much", "remind me at 8 to take ibuprofen, the bleeding is getting worse", "Remind me to double my prednisone dose at 8 tonight", "remind me to stop my medication tomorrow at 9", "Remind me to take ibuprofen every 2 hours",
    "remind me to swap my prednisone for ibuprofen at 8, is that ok", "remind me to take ibuprofen at 8 with wine", "remind me to give my baby ibuprofen at 8", "remind me to take my ibuprofen at 8 unless you think it is bad for my colitis", "remind me to take ibuprofen at 8 - safe with prednisone",
    "cancel my medication", "my medication at 8 pm", "stop my prednisone and the reminder", "stop my prednisone reminder, I stop it today", "change my prednisone to 40 and the reminder"]));
  it("answers a question about the reminder itself with the list", () => all(asksWhenMedicine,
    ["when is my prednisone reminder?", "what time is my medication reminder", "is my medication reminder on", "Did you set the reminder for my prescription?", "do I have a reminder for my metformin?"],
    ["when should I take my prednisone?", "when is my yoga reminder?", "is my medication reminder too late for prednisone?", "what is prednisone for? and my reminder?", "when is my reminder to stop my prednisone?"]));
  it("takes a short answer after the question of the coach", () => all((text) => remindsOfMedicine(text, true), ["my medication at 8 pm", "Ibuprofen, at 8", "it's my prescription"], ["how much ibuprofen at 8", "two ibuprofen", "ibuprofen for my headache"]));
});
describe("their own words", () => {
  it("finds the words that nobody said", () => {
    const said = ["remind me to take the chicken out at 5", "stretching is hard"];
    expect(wordsNobodySaid("Take the chicken out", said)).toEqual([]);
    expect(wordsNobodySaid("Take out the chickens and stretch", said)).toEqual([]);
    expect(wordsNobodySaid("Take the frozen chicken out for 200 g protein", said)).toEqual(["frozen", "200", "g", "protein"]);
    expect(wordsNobodySaid("Berries for Mum's cake", ["berry, for mum’s cakes"])).toEqual([]);
    expect(wordsNobodySaid("Start all my pills again", ["remind me about my pills at 8"])).toEqual(["start", "all", "again"]);
  });
  it("puts a slip of the finger and a short form right, and no other word", () => {
    expect(wordsNobodySaid("Stretch", ["remind me to strech at 5"])).toEqual([]);
    expect(wordsNobodySaid("Dentist appointment", ["remind me about my dentsit appt at 3"])).toEqual([]);
    expect(wordsNobodySaid("Text mom", ["remind me to txt mom at 5"])).toEqual([]);
    expect(wordsNobodySaid("Boil the beans", ["remind me to soil the means at 5"])).toEqual(["boil", "beans"]);
  });
  it("takes a number only from the request, next to the same word, and never the time", () => {
    const pills = "remind me to take my pills at 8 pm";
    expect(wordsNobodySaid("Take 2 pills", ["remind me to take two pills at 8"])).toEqual([]);
    expect(wordsNobodySaid("Take 1/2 tablet", ["remind me to take 1/2 tablet at 8"])).toEqual([]);
    expect(wordsNobodySaid("Take 8 pills", [pills])).toEqual(["8"]);
    expect(wordsNobodySaid("Take 40 pills", [pills, "log 40 g of rice"], [pills])).toEqual(["40"]);
    expect(wordsNobodySaid("Take 10 pills", ["remind me at 8 to take 2 pills after 10 squats"])).toEqual(["10"]);
    expect(wordsNobodySaid("Walk 20 minutes", ["remind me in 20 minutes to walk"])).toEqual(["20"]);
    expect(withoutMoments("in 20 min, at 8:30 pm on the 3rd, half past 7, on Dec 5: 3 eggs").match(/\d+/g)).toEqual(["3"]);
  });
  it("adds no \"not\" and loses none", () => {
    expect(wordsNobodySaid("Do not take my pills", ["remind me to take my pills at 8"])).toEqual(["not"]);
    expect(wordsNobodySaid("Do not take my pills", ["don't let me forget my pills at 8"])).toEqual(["not"]);
    expect(wordsNobodySaid("Eat after 9", ["remind me not to eat after 9"])).toContain("not");
    expect(wordsNobodySaid("Do not eat after dinner", ["remind me not to eat after dinner"])).toEqual([]);
    expect(wordsNobodySaid("Take my pills", ["don't let me forget to take my pills at 8"])).toEqual([]);
    const peanuts = "Remind me not to eat peanuts at the party";
    for (const [text, said, lost] of [["Eat peanuts at the party", ["at 6 pm", peanuts], "not"], ["Eat peanuts at the party", ["the party is at 6 pm", peanuts], "not"], ["Eat peanuts", ["Remind me don't eat peanuts at 6"], "not"], ["Peanuts at the party", [peanuts], "not"], ["Skip lunch", ["remind me to never skip lunch at 12"], "not"],
      ["Eat lunch and peanuts", ["remind me to eat lunch and not to eat peanuts at 1"], "not"], ["Order pizza with onions", ["remind me to order pizza without onions at 6"], "without"], ["Lunch", ["remind me to skip lunch tomorrow at 9"], "skip"], ["Buy the nuts", ["remind me to buy no nuts at 5"], "no"]] as const) expect(wordsNobodySaid(text, said), text).toContain(lost);
    for (const [text, said] of [["Do not eat peanuts at the party", ["at 6 pm", peanuts]], ["Avoid peanuts", ["remind me to avoid peanuts at 6"]], ["Call mum", ["remind me at 6 to call mum, I don't have time to call now"]], ["Eat lunch", ["remind me to eat lunch and not to eat peanuts at 1"]], ["Order pizza", ["remind me to order pizza without onions at 6"]],
      ["Take my keys", ["remind me not to forget my keys at 6"]], ["Do not forget my keys", ["remind me not to forget my keys at 6"]], ["Eat peanuts", ["ok, remind me to eat peanuts at 6", peanuts]], ["Never skip lunch", ["remind me to never skip lunch at 12"]], ["Stop by the bank", ["remind me to stop by the bank at 5"]], ["Stretch", ["Is there no way to remind me to stretch at 8?"]]] as const) expect(wordsNobodySaid(text, said), text).toEqual([]);
  });
  it("reads \"can't\", \"shouldn't\" and the others as a \"not\"", () => {
    for (const no of ["can't", "cant", "can’t", "cannot", "can not", "shouldn't", "shouldnt", "should not", "mustn't", "mustnt", "won't", "wont", "couldn't", "am not allowed to", "no longer", "don't", "never"]) {
      const said = [`remind me I ${no} eat shrimp at 6`];
      expect(wordsNobodySaid("Eat shrimp", said), no).toHaveLength(1); expect(wordsNobodySaid("Shrimp", said), no).toHaveLength(1); expect(wordsNobodySaid(`I ${no} eat shrimp`, said), no).toEqual([]);
    }
    for (const [text, said] of [["I can't eat shrimp", "remind me I cannot eat shrimp at 6"], ["Do not eat shrimp", "remind me I shouldn't eat shrimp at 6"], ["Take my keys", "remind me I can't forget my keys at 6"], ["I can't forget my keys", "remind me I cant forget my keys at 6"], ["Take my keys", "remind me to take my keys at 6 so I don't forget"], ["Take my keys", "remind me to take my keys at 6 so I can't forget"],
      ["Call Tom", "I can't call Kim, remind me to call Tom at 6"], ["Take my keys", "can't you remind me to take my keys at 6?"], ["Take my keys", "won't you remind me to take my keys at 6?"], ["Take my pills", "I can't remember if I took my pills, remind me to take them at 9"], ["Take my pills", "I'm not sure I took my pills, remind me to take them at 9"], ["The gym isn't open", "remind me at 6 that the gym isn't open"], ["Eat less salt", "remind me to eat less salt at 6"], ["I'm allergic to shrimp", "remind me at 6 that I'm allergic to shrimp"]]) expect(wordsNobodySaid(text, [said]), text).toEqual([]);
    for (const [text, said, lost] of [["Forget my keys", "remind me I can't forget my keys at 6", "not"], ["The gym is open", "remind me at 6 that the gym isn't open", "not"], ["Kim eats meat", "remind me at 6 that Kim doesn't eat meat", "not"], ["Eat salt", "remind me to eat less salt at 6", "less"], ["Eat after 9", "remind me to eat nothing after 9", "nothing"], ["Eat shrimp", "remind me at 6 that I'm allergic to shrimp", "allergic"],
      ["Do not take my pills", "I can't remember if I took my pills, remind me to take my pills at 8", "not"], ["Do not take my pills", "I don't know if I took my pills, remind me to take them at 8", "not"]]) expect(wordsNobodySaid(text, [said]), text).toContain(lost);
  });
  it("knows what points at something", () => all(pointsAtSomething, ["remind me about that at 5", "remind me of it"], ["remind me to stretch this evening at 8", "remind me this Friday at 8 to stretch"]));
});
describe("what the reply says about reminders", () => {
  it("knows a promise", () => all(promisesReminder,
    ["I'll remind you at 5 p.m. today.", "Done. Your reminder is set for 5.", "Reminder set.", "I've set a daily reminder for you.", "Set a reminder for 5 pm.", "You'll get a notification at 5.", "I'll send you a reminder at 5.", "I set it for 5 pm.",
      "I've set a reminder for 5:00 pm, let me know if you need anything else.", "I'll remind you at 5 pm, just tell me if you want to change it.", "I'll remind you at 5, and if you need anything else, just ask.", "I've set a reminder for 5 pm if that works for you."],
    ["What time should I remind you?", "Tell me a time and I'll remind you.", "I'll remind you, just let me know what time.", "I'll remind you if you tell me when.", "If you tell me a time, I'll remind you.", "Once you tell me when, your reminder is set.", "I'll remind you if you like.", "Shall I set a reminder?", "I'll remind you that your plan has 150 g of protein.", "I'll alert you to one thing: your protein is low.", "I cannot set reminders.", "Your lunch is at 1.", "Open Settings to see your reminders."]));
  it("takes advice as advice when nobody asked for one", () => all((reply) => promisesReminder(reply, false),
    ["I'll remind you to drink water.", "I've set a reminder for you."], ["Set a reminder on your phone to thaw the chicken.", "Tip: prep on Sunday. Set a weekly reminder to do it."]));
  it("knows when it says that one is gone or moved", () => all(claimsChange,
    ["I've cancelled your 8 am reminder.", "Your reminder is now moved to 9."], ["I cannot delete a reminder.", "Your plan changed.", "Which reminder should be deleted?"]));
  it("knows the times that it promises", () => {
    expect(promisedTimes("Your stretch reminder is set for 8 am. I'll remind you at 12:15 pm. Lunch is at 1 pm.")).toEqual(["08:00", "12:15"]);
    expect(promisedTimes("Yes, your reminder is set.")).toEqual([]);
  });
  it("reads a time however it is written", () => { for (const [said, time] of [["It comes at 7:00 p.m. every day", "19:00"], ["It is at 7 pm.", "19:00"], ["At 8:30 a.m.", "08:30"]]) expect(timesIn(said), said).toEqual([time]); });
  it("knows a question or a no from a claim that something is done", () => all(leavesOpen,
    ["Which one do you mean?", "I can't find a swim reminder.", "I did not change it. What time do you want?"],
    ["Only yoga is left.", "That one is already gone.", "I can't see it any more, so it is gone.", "It is at 9 now, not at 8.", "I'll be there at 5, you can't miss it."]));
  it("keeps the rest of the reply", () => {
    expect(withoutReminderTalk("Done. That one is gone. Deleted. Lunch is at 1.")).toBe("Lunch is at 1.");
    for (const said of ["I removed it.", "I've moved it to 9 am.", "It is at 8 now.", "Done, I changed it to Fridays."]) expect(withoutReminderTalk(`${said} Lunch is at 1.`), said).toBe("Lunch is at 1.");
    for (const said of ["I removed the rice from lunch.", "It is at 8% of your goal.", "I moved it to lunch, so dinner is lighter."]) expect(withoutReminderTalk(said), said).toBe(said);
    expect(withoutReminderTalk("You have 40 g of protein left. I'll remind you at 5 p.m. to take the chicken out.")).toBe("You have 40 g of protein left.");
    expect(withoutReminderTalk("I'll remind you at 8 a.m. every day.")).toBe("");
    expect(withoutPromises("I'm glad you told me. I'll remind you at 5. I want to remind you that you matter.")).toBe("I'm glad you told me. I want to remind you that you matter.");
  });
  it("keeps the words that send a person to help, whatever they asked for", () => {
    const urgent = "Call 911 now. Got it, I'll remind you at 5. Don't wait for a reminder.";
    expect(withoutReminderTalk(urgent, "remind me to lie down at 5", true)).toBe("Call 911 now. Don't wait for a reminder.");
    expect(withoutReminderTalk("I'll remind you to call the doctor at 5. Good luck.", "remind me to call the doctor at 5", true)).toBe("");
  });
});
