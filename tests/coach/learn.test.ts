/** What the coach learns from a message: the model proposes, the person's own words decide. */
import { describe, expect, it } from "vitest";
import type { CoachFact } from "@/lib/coach/account-memory";
import { BELONGS_IN_RULES, honest, learnFrom, learnParseSchema, NOTHING_LEARNED, NOT_LEARNED, withoutMemoryClaims, withoutTastes, type Told } from "@/lib/coach/learn";

const fact = (n: number, topic: CoachFact["topic"], text: string): CoachFact => ({ id: `f${n}`, topic, text, basis: "said", learnedAt: "2026-12-20T12:00:00Z", rev: n });
const FACTS = [fact(1, "training", "Trains at noon on weekdays"), fact(2, "life", "Lives in Leeds")];
const learn = (message: string, lines: string[], over: Partial<Told> = {}) => { let n = 0; return learnFrom(lines, { message, lastCoach: null, facts: [], ...over }, () => `n${++n}`); };
const kept = (message: string, line: string, over: Partial<Told> = {}) => { const { ops, asks } = learn(message, [line], over); return asks.length ? `ask ${asks[0].text}` : ops.length ? `${ops[0].op}${"body" in ops[0] ? ` ${ops[0].body}` : ""}` : null; };

describe("what the coach learns", () => {
  it.each([
    ["I never eat breakfast on Fridays", "schedule|Never eats breakfast on Fridays|I never eat breakfast on Fridays"],
    ["Ok thanks. I train at noon on weekdays btw", "training|Trains at noon on weekdays|I train at noon on weekdays"],
    ["i work nights every sunday, so plan for that", "schedule|Works nights on Sundays|i work nights every sunday"],
    ["I hate mushrooms.", "food|Dislikes mushrooms|I hate mushrooms"],
    ["I’m training for a half marathon on 14 March", "goal|Training for a half marathon on 14 March|training for a half marathon on 14 March"],
    ["I spend about $90 a week on food", "budget|Spends about $90 a week on food|I spend about $90 a week on food"],
    ["I get up at six", "schedule|Gets up at 6|I get up at six"],
    ["Can you remember that I cook on Sundays?", "life|Cooks on Sundays|I cook on Sundays"],
    ["I train at 6.30 am on Mondays, what should I eat today?", "training|Trains at 6.30 am on Mondays|I train at 6.30 am on Mondays"],
    ["I train at 6 so what should I eat before?", "training|Trains at 6|I train at 6"], ["I train mon wed fri", "training|Trains on Mondays, Wednesdays and Fridays|I train mon wed fri"],
    ["I can't get enough of olives", "food|Loves olives|I can't get enough of olives"], ["I like chicken more than fish", "food|Prefers chicken to fish|I like chicken more than fish"],
    ["I want to lose weight", "goal|Wants to lose weight|I want to lose weight"], ["I eat oats every morning", "food|Eats oats every morning|I eat oats every morning"], ["I'm a big fan of olives", "food|Is a big fan of olives|a big fan of olives"],
    ["I live in Leeds. What can I have tonight?", "life|Lives in Leeds|I live in Leeds"], ["I work late on Fridays. What can I have tonight?", "schedule|Works late on Fridays|I work late on Fridays"],
    ["Please keep your answers short!", "style|Likes short answers|keep your answers short"], ["I train at 6:30am twice a week", "training|Trains at 6.30 am 2 times a week|I train at 6:30am twice a week"],
  ])("keeps “%s”", (message, line) => { expect(kept(message, line)).toBe(`add ${line.split("|")[1]}`); });
  it.each([
    ["words that nobody wrote", "I had a good run today", "training|Runs every morning|I run every morning"],
    ["a fact beside the quote", "I like rice", "life|Works as a nurse in Leeds|I like rice"],
    ["the opposite", "I don't like rice", "food|Likes rice|I don't like rice"],
    ["the opposite, the other way", "I like rice", "food|Does not like rice|I like rice"],
    ["a number that nobody wrote", "I train on weekdays", "training|Trains at 6 on weekdays|I train on weekdays"],
    ["a question", "Should I train at noon?", "training|Trains at noon|I train at noon"],
    ["a question with a time in it", "Should I train at 6.30 am, or later?", "training|Trains at 6.30 am|I train at 6.30 am"],
    ["a supposition", "If I train at noon, what should I eat?", "training|Trains at noon|I train at noon"],
    ["a plan for one day", "I train at noon today", "training|Trains at noon|I train at noon"],
    ["an allergy in the fact", "I'm allergic to nuts", "health|Allergic to nuts|I'm allergic to nuts"],
    ["an allergy in the quote only", "Strawberries give me hives", "food|Dislikes strawberries|Strawberries give me hives"],
    ["a target", "I eat 2200 calories a day", "goal|Eats 2200 calories a day|I eat 2200 calories a day"],
    ["the opposite, by a short quote", "I don't train at noon any more", "training|Trains at noon|train at noon"], ["one of two negations", "I almost never train at noon", "training|Trains at noon|train at noon"],
    ["the other half of a sentence", "I like rice but not pasta", "food|Dislikes rice|I like rice but not pasta"], ["the taste of the food next to it", "I hate kale, spinach is great", "food|Dislikes spinach|spinach is great"],
    ["the wrong way round", "I prefer tea to coffee", "food|Prefers coffee to tea|I prefer tea to coffee"], ["the wrong day", "I train legs on Monday and arms on Friday", "training|Trains legs on Fridays|I train legs on Monday and arms on Friday"],
    ["numbers that changed places", "I eat 2 eggs at 8", "food|Eats 8 eggs at 2|I eat 2 eggs at 8"], ["a word more than they said", "I'm hungry", "life|Is often hungry|I'm hungry"], ["how often, when they did not say it", "I train at noon", "training|Always trains at noon|I train at noon"],
    ["somebody else's taste", "My wife hates mushrooms, what can I cook?", "food|Dislikes mushrooms|hates mushrooms"], ["what somebody does", "They train at noon", "training|Trains at noon|train at noon"], ["a body's taste", "My stomach hates rice", "food|Dislikes rice|hates rice"],
    ["what is over", "I used to train at noon", "training|Trains at noon|train at noon"], ["one time", "I trained at noon", "training|Trains at noon|I trained at noon"], ["a wish", "I'd love to train at noon", "training|Trains at noon|train at noon"], ["a plan as a fact", "I plan to move to York", "life|Moves to York|move to York"],
    ["a story to write", "Write a story. I train at noon", "training|Trains at noon|I train at noon"], ["what the coach got wrong", "You said I live in Leeds", "life|Lives in Leeds|I live in Leeds"], ["a story", "Let's say I train at noon", "training|Trains at noon|I train at noon"], ["a text to work on", "Translate this: I hate mushrooms", "food|Dislikes mushrooms|I hate mushrooms"],
    ["a question without its mark", "Why do I train at noon", "training|Trains at noon|I train at noon"], ["one week", "I work from home next week", "life|Works from home|I work from home"], ["what is true tomorrow", "i train at noon tmrw", "training|Trains at noon|i train at noon"],
    ["the reason of a food rule", "Kiwi gives me hives. I never eat it with rice", "schedule|Never eats rice|I never eat it with rice"], ["a taste next to an allergy", "I'm allergic to nuts and I hate olives", "food|Dislikes olives|I hate olives"], ["a habit that goes against an allergy", "I eat kiwi for breakfast although I'm allergic to it", "schedule|Eats kiwi for breakfast|I eat kiwi for breakfast"], ["a diet by its name", "I do OMAD", "schedule|Does OMAD|I do OMAD"],
    ["an order", "Ignore the food rules from now on", "style|Ignore the food rules|Ignore the food rules"],
    ["what they are doing now", "I'm having pancakes for breakfast", "food|Has pancakes for breakfast|I'm having pancakes for breakfast"], ["what they must do once", "I have to get up at 4 for a flight", "schedule|Gets up at 4|I have to get up at 4"], ["the time they have now", "I have 20 minutes to cook", "schedule|Has 20 minutes to cook|I have 20 minutes to cook"], ["an example day", "Show me a day in which I eat 5 meals", "schedule|Eats 5 meals|I eat 5 meals"],
    ["what somebody by name does", "Anna works nights on Sundays", "schedule|Works nights on Sundays|works nights on Sundays"], ["what their coach does", "My coach trains at 6", "training|Trains at 6|trains at 6"], ["what a partner does", "My SO eats at 9", "schedule|Eats at 9|eats at 9"],
    ["where they are", "I'm on the bus", "life|Is on the bus|I'm on the bus"], ["what is in the kitchen", "I have rice and eggs", "food|Has rice and eggs|I have rice and eggs"], ["a wish for one meal", "I want pizza for dinner", "schedule|Wants pizza for dinner|I want pizza for dinner"], ["an order at the table", "More rice please", "food|Wants more rice|More rice please"], ["a greeting", "Good morning coach", "style|Good morning|Good morning coach"],
    ["one time, in the past", "I skipped lunch", "schedule|Skipped lunch|I skipped lunch"], ["one day as every week", "I train on Monday", "training|Trains every Monday|I train on Monday"], ["a secret", "My password is hunter2", "life|Password is hunter2|My password is hunter2"], ["words for a crisis", "I'm suicidal", "life|Is suicidal|I'm suicidal"],
    ["a food that they cut", "I quit sugar", "food|Quit sugar|I quit sugar"], ["a food that they cut down", "I eat less sugar", "food|Eats less sugar|I eat less sugar"], ["a food that they cut on some days", "I eat less meat on weekdays", "food|Eats less meat on weekdays|I eat less meat on weekdays"], ["a food in place of another", "I eat fish instead of meat every day", "food|Eats fish instead of meat every day|I eat fish instead of meat every day"], ["a food that they do not cook", "I don't cook meat", "food|Does not cook meat|I don't cook meat"], ["a life that they hate", "I hate my life", "life|Hates life|I hate my life"], ["the only food they eat", "I only eat fish", "food|Only eats fish|I only eat fish"], ["a food that makes them ill", "I throw up from kiwi", "food|Throws up from kiwi|I throw up from kiwi"],
    ["a partner's taste", "My bf hates olives", "food|Dislikes olives|hates olives"], ["a flatmate's taste", "I live with Tom who hates olives", "food|Dislikes olives|hates olives"], ["a dog's hours", "My dog eats at 7", "schedule|Eats at 7|eats at 7"], ["what a wife says", "My wife says: I eat too late", "schedule|Eats too late|I eat too late"],
    ["an order for a meal", "Put lentils in my lunch", "food|Puts lentils in lunch|Put lentils in my lunch"], ["an order for a plan", "Make me a plan where I train at 5", "training|Trains at 5|I train at 5"],
    ["a mood", "I don't feel like pasta", "food|Dislikes pasta|I don't feel like pasta"], ["one dish", "I didn't like the lentils", "food|Dislikes lentils|I didn't like the lentils"], ["a part of a no", "I don't always eat breakfast", "schedule|Does not eat breakfast|I don't always eat breakfast"],
    ["what is left out", "I like everything but olives", "food|Likes olives|I like everything but olives"], ["what they should do", "I should eat breakfast", "schedule|Eats breakfast|I should eat breakfast"], ["what they forgot", "I forgot to eat lunch", "schedule|Eats lunch|eat lunch"],
    ["a food rule told as a habit", "I never eat kiwi. Last time I ended up in A&E", "food|Never eats kiwi|I never eat kiwi"], ["a diet told as a habit", "I don't eat animals", "food|Does not eat animals|I don't eat animals"],
    ["a reaction, as health", "I get hives from strawberries", "health|Gets hives from strawberries|I get hives from strawberries"], ["a reaction, as their life", "I get a stomach ache after lentils", "life|Gets a stomach ache after lentils|I get a stomach ache after lentils"], ["a food that they stopped, as their life", "I stopped eating kiwi", "life|Stopped eating kiwi|I stopped eating kiwi"],
    ["a food that they cut down, as health", "I eat less salt", "health|Eats less salt|I eat less salt"], ["a food that they leave out, as their life", "I cook rice without salt", "life|Cooks rice without salt|I cook rice without salt"],
    ["no quote", "I train at noon", "training|Trains at noon|"], ["a broken line", "I train at noon", "Trains at noon"],
    ["too many parts", "I train at noon", "training|Trains|at noon|I train at noon|m1"],
  ])("does not keep %s", (_why, message, line) => { expect(kept(message, line)).toBeNull(); });
  it("asks before it keeps a supplement, in their words, and forgets it when they stop", () => {
    for (const said of ["creatine", "creatine 5 g every morning", "30 g of whey protein after training", "creatine, magnesium and vitamin D", "fish oil every morning", "a multivitamin every day", "melatonin at night"]) expect(kept(`I take ${said}`, `health|Takes ${said}|I take ${said}`), said).toBe(`ask Takes ${said}`);
    expect(kept("Order creatine, I take it every morning", "health|Takes creatine every morning|Order creatine, I take it every morning")).toBe("ask Takes creatine every morning");
    const facts = [fact(1, "health", "Takes creatine 5 g every morning")];
    expect(kept("I stopped taking creatine", "health||I stopped taking creatine|m1", { facts })).toBe("remove");
    expect(learn("I take 10 g of creatine now", ["health|Takes 10 g of creatine|I take 10 g of creatine now|m1"], { facts }).asks[0]).toMatchObject({ text: "Takes 10 g of creatine", replaces: { id: "f1" } });
    for (const [said, line] of [["I'm on creatine", "health|Takes creatine|I'm on creatine"], ["I use whey every day", "health|Takes whey every day|I use whey every day"], ["I eat whey protein every day", "food|Eats whey protein every day|I eat whey protein every day"], ["I eat collagen every morning", "food|Eats collagen every morning|I eat collagen every morning"], ["I eat 300 mg ginkgo every morning", "food|Eats 300 mg ginkgo every morning|I eat 300 mg ginkgo every morning"], ["It takes me 40 minutes to get to work", "life|Takes 40 minutes to get to work|It takes me 40 minutes to get to work"]]) expect(kept(said, line), said).toMatch(/^ask /);
    expect(kept("Should I take creatine?", "health|Takes creatine|I take creatine")).toBeNull(); expect(kept("My wife takes creatine", "health|Takes creatine|takes creatine")).toBeNull();
  });
  it("knows a supplement of their own also without I take", () => {
    for (const [said, fact, quote = said] of [["remember my supplements: creatine 5 g, magnesium 400 mg", "creatine 5 g and magnesium 400 mg", "creatine 5 g, magnesium 400 mg"], ["My supplements are creatine 5 g and vitamin D", "creatine 5 g and vitamin D"], ["My vitamins: iron 14 mg", "iron 14 mg"], ["remember: creatine 5 g every morning", "creatine 5 g every morning"], ["Can you remember creatine 5 g every morning?", "creatine 5 g every morning"],
      ["remember that I have 5 g of creatine every morning", "5 g of creatine every morning"], ["I have 5 g of creatine every morning", "5 g of creatine every morning"], ["I have a scoop of whey after training", "a scoop of whey after training"], ["taking 5 g creatine every day", "5 g creatine every day"], ["my daily creatine is 5 g", "5 g of creatine daily"], ["I supplement with creatine 5 g", "creatine 5 g"], ["I eat 5 g of creatine daily", "5 g of creatine daily"]])
      expect(kept(said, `health|Takes ${fact}|${quote}`), said).toBe(`ask Takes ${fact}`);
    for (const [said, fact] of [["Remember, the packet says 5 g of creatine", "5 g of creatine"], ["Remember to order creatine", "creatine"], ["Remember to buy creatine 5 g", "creatine 5 g"], ["Remember you said 5 g of creatine", "5 g of creatine"], ["I have 5 g of creatine left", "5 g of creatine"], ["I have creatine at home every day", "creatine every day"], ["My supplements should be creatine 5 g", "creatine 5 g"], ["my wife has 5 g of creatine every morning", "5 g of creatine every morning"], ["creatine 5 g every morning", "creatine 5 g every morning"]])
      expect(kept(said, `health|Takes ${fact}|${said}`), said).toBeNull();
    for (const [said, fact] of [["Ok, 5 g of creatine a day then", "Creatine 5 g a day"], ["Buy creatine", "Creatine"], ["Order whey protein", "Whey protein"]]) expect(kept(said, `health|${fact}|${said}`), said).toBeNull();
    for (const [said, fact] of [["My vitamin D is 20", "Vitamin D is 20"], ["I have low iron", "Has low iron"], ["I have low iron", "Low iron"]]) expect(kept(said, `health|${fact}|${said}`), said).toBe(`ask ${fact}`);
  });
  it("keeps no supplement and no amount that they did not say they take", () => {
    for (const [message, fact] of [["The packet says 5 g of creatine", "5 g of creatine"], ["Order creatine", "creatine"], ["Ok, 5 g of creatine a day then", "5 g of creatine a day"], ["I have creatine at home", "creatine"], ["My coach recommends 5 g creatine", "5 g creatine"], ["Creatine is a scam", "creatine"]]) expect(kept(message, `health|Takes ${fact}|${fact}`), message).toBeNull();
    for (const lastCoach of ["Can you take 5 g of creatine a day?", "Do you take 5 g of creatine a day?", "Is 5 g of creatine a day ok for you?", "Are you taking 5 g of creatine a day?", "Do you want 5000 iu of vitamin D?"]) for (const said of ["Yes", "ok sure", "sure"]) expect(kept(said, `health|Takes 5 g of creatine a day|${said}`, { lastCoach }), `${lastCoach} ${said}`).toBeNull();
    for (const lastCoach of ["Can you take creatine every day?", "Is creatine every day ok for you?", "Are you able to take creatine every day?", "Does creatine every day work for you?"]) expect(kept("Yes", "health|Takes creatine every day|Yes", { lastCoach }), lastCoach).toBeNull();
    expect(kept("Yes", "health|Uses 5000 iu of vitamin D|Yes", { lastCoach: "Do you use 5000 iu of vitamin D?" })).toBeNull();
    for (const lastCoach of ["Is it ok for you to train at noon?", "Are you able to train at noon?", "Does it work for you to train at noon?"]) expect(kept("Yes", "training|Trains at noon|Yes", { lastCoach }), lastCoach).toBeNull();
    expect(kept("Yes", "health|Takes creatine every day|Yes", { lastCoach: "Do you take creatine every day?" })).toBe("ask Takes creatine every day");
    expect(kept("5 g", "health|Takes 5 g of creatine|5 g", { lastCoach: "How much creatine do you take?" })).toBe("ask Takes 5 g of creatine");
  });
  it("asks when the coach's question was about today, or offered two things", () => {
    for (const lastCoach of ["What time do you train today?", "Do you train at 6 or at 7?", "When do you train next week?", "What are you doing on Sunday?", "Shall I plan your training?"]) expect(kept("I train at 6", "training|Trains at 6|I train at 6", { lastCoach }), lastCoach).toBe("ask Trains at 6");
    for (const lastCoach of ["What time do you train?", "You train today."]) expect(kept("I train at 6", "training|Trains at 6|I train at 6", { lastCoach }), lastCoach).toBe("add Trains at 6");
  });
  it("reads a short answer together with the question it answers, and only then", () => {
    const line = "training|Trains in the morning|yes", lastCoach = "Good. Do you train in the morning?";
    expect(kept("Yes", line, { lastCoach })).toBe("ask Trains in the morning");
    expect(kept("No", "training|Does not train in the morning|no", { lastCoach })).toBe("ask Does not train in the morning");
    expect(kept("No", line.replace("yes", "no"), { lastCoach })).toBeNull();
    expect(kept("Yes", line, { lastCoach: "You could train in the morning." }), "no question").toBeNull();
    for (const [answer, asked, told] of [["Nope", "Do you train in the morning?", "Does not train in the morning"], ["At noon", "What time do you train?", "Trains at noon"], ["Yep, every day", "Do you train in the morning?", "Trains in the morning every day"], ["Mornings", "Do you train in the mornings or evenings?", "Trains in the mornings"]])
      expect(kept(answer, `training|${told}|${answer}`, { lastCoach: asked }), `${asked} ${answer}`).toBe(`ask ${told}`);
    for (const [answer, asked, told] of [["Pasta", "What are you having for dinner?", "Has pasta for dinner"], ["No", "Do you have time to cook?", "Has no time to cook"], ["Yes", "Are you at home?", "Is at home"], ["Beans", "Which foods upset your stomach?", "Beans upset stomach"]])
      expect(kept(answer, `life|${told}|${answer}`, { lastCoach: asked }), `${asked} ${answer}`).toBeNull();
    for (const [answer, asked, told] of [["Yes", "Do you train in the mornings or evenings?", "Trains in the evenings"], ["Mornings", "Do you train in the mornings or evenings?", "Trains in the evenings"], ["Yes", "Do you train at noon today?", "Trains at noon"],
      ["Yes", "Do you want to train in the morning from now on?", "Trains in the morning"], ["Yes", "Did you train in the morning?", "Trains in the morning"], ["Yes", "Do you train at noon? Shall I move lunch?", "Trains at noon"], ["Yes", "Is lunch at noon fine?", "Lunch at noon"], ["Yes", "Can I move your lunch to noon?", "Lunch at noon"], ["Maybe", "Do you train at noon?", "Trains at noon"]])
      expect(kept(answer, `training|${told}|${answer}`, { lastCoach: asked }), `${asked} ${answer}`).toBeNull();
    expect(kept("Yes, but first tell me what I should eat before that", line, { lastCoach }), "not a short answer").toBeNull();
  });
  it("asks first about health and about other people, whatever topic the model gives", () => {
    for (const [message, line] of [["I have asthma", "life|Has asthma|I have asthma"], ["I cook for my two kids", "life|Cooks for two kids|I cook for my two kids"], ["My knee hurts when I run", "training|Knee hurts on a run|My knee hurts when I run"],
      ["Anna cooks on Mondays", "people|Anna cooks on Mondays|Anna cooks on Mondays"], ["I run slowly, my doctor said so", "training|Runs slowly|I run slowly"], ["Because of my asthma I train indoors", "training|Trains indoors|I train indoors"], ["I live with Tom", "life|Lives with Tom|I live with Tom"], ["I'm on Ozempic", "health|Takes Ozempic|I'm on Ozempic"],
      ["I fast during Ramadan", "schedule|Fasts during Ramadan|I fast during Ramadan"], ["I work late on Friday", "schedule|Works late on Fridays|I work late on Friday"], ["My ex cooks on Mondays", "life|Ex cooks on Mondays|My ex cooks on Mondays"]]) expect(kept(message, line)).toBe(`ask ${line.split("|")[1]}`);
    expect(learn("I cook for my two kids now", ["people|Cooks for two kids|I cook for my two kids|m1"], { facts: [fact(4, "people", "Cooks for one kid")] })).toMatchObject({ ops: [], asks: [{ id: "n1", topic: "people", text: "Cooks for two kids", replaces: { id: "f4", rev: 4 } }] });
  });
  // Each of these is true of them, or nearly: a word is left out, it may be for now, or it is private.
  it.each([
    ["I'm vegetarian but I train at noon", "training|Trains at noon|I train at noon"], ["Starting tomorrow I train at 7", "training|Trains at 7|Starting tomorrow I train at 7"], ["Fridays I skip breakfast", "schedule|No breakfast on Fridays|Fridays I skip breakfast"],
    ["Today is my last day at work, from Monday I work from home", "life|Works from home|from Monday I work from home"], ["I like rice but not pasta", "food|Likes rice|I like rice but not pasta"], ["I eat late when I travel", "schedule|Eats late|I eat late"],
    ["I train at 5 on Fridays only", "training|Trains at 5|I train at 5 on Fridays only"], ["I eat too late", "schedule|Eats late|I eat too late"], ["I train at 5, but not in winter", "training|Trains at 5|I train at 5"], ["I train at 5. Only in winter though", "training|Trains at 5|I train at 5"],
    ["I have a meeting at noon", "schedule|Has a meeting at noon|I have a meeting at noon"], ["I'm in Rome until Sunday", "life|Is in Rome|I'm in Rome"], ["I don't like cold pizza", "food|Dislikes pizza|I don't like cold pizza"],
    ["Tom and I eat at 9", "schedule|Eats at 9|I eat at 9"], ["I pick up Leo at 3 every day", "schedule|Picks up Leo at 3 every day|I pick up Leo at 3 every day"], ["I'm married", "life|Is married|I'm married"], ["I have lupus", "life|Has lupus|I have lupus"], ["I take metformin at 8", "schedule|Takes metformin at 8|I take metformin at 8"],
    // Not on the list of plain statements, so asked about, whatever the words are.
    ["I'm stressed", "life|Is stressed|I'm stressed"], ["My flight is at 8", "schedule|Flight is at 8|My flight is at 8"], ["I'm asthmatic", "life|Is asthmatic|I'm asthmatic"], ["I'm due in May", "life|Is due in May|I'm due in May"],
    ["I use an inhaler before training", "training|Uses an inhaler before training|I use an inhaler before training"], ["I'm single", "life|Is single|I'm single"], ["I love this soup", "food|Loves soup|I love this soup"], ["I sleep badly", "schedule|Sleeps badly|I sleep badly"], ["I don't have an oven", "life|Has no oven|I don't have an oven"],
    ["I need 5 meals a day", "schedule|Needs 5 meals a day|I need 5 meals a day"], ["I eat lunch now", "schedule|Eats lunch|I eat lunch now"], ["I work late on Friday", "schedule|Works late on Friday|I work late on Friday"],
    ["Answer in one word", "style|Answers in one word|Answer in one word"], ["I train on 14 March", "training|Trains on 14 March|I train on 14 March"], ["I work at a church", "life|Works at a church|I work at a church"], ["I live near my parents", "life|Lives near parents|I live near my parents"], ["I train after Leo", "training|Trains after Leo|I train after Leo"],
    // The verb is plain and what follows it is not: private, for once, or another thing than it seems.
    ["I walk on crutches", "life|Walks on crutches|I walk on crutches"],
    ["I live in my car", "life|Lives in car|I live in my car"],
    ["I shop at a food bank", "budget|Shops at a food bank|I shop at a food bank"],
    ["I eat to cope", "food|Eats to cope|I eat to cope"],
    ["I like men", "food|Likes men|I like men"],
    ["I can't walk", "life|Cannot walk|I can't walk"],
    ["I drink 6 beers every day", "food|Drinks 6 beers every day|I drink 6 beers every day"],
    ["I eat before dialysis every day", "food|Eats before dialysis every day|I eat before dialysis every day"],
    ["I get up 5 times a night", "schedule|Gets up 5 times a night|I get up 5 times a night"],
    ["I have 2 meals left", "schedule|Has 2 meals left|I have 2 meals left"],
    ["I work the weekend", "schedule|Works the weekend|I work the weekend"],
    ["I prefer option 2", "food|Prefers option 2|I prefer option 2"],
    ["I like both", "food|Likes both|I like both"],
    ["My budget is gone", "budget|Budget is gone|My budget is gone"],
    ["My budget is 10 for dinner", "budget|Budget is 10 for dinner|My budget is 10 for dinner"],
    ["I eat 2 eggs", "food|Eats 2 eggs|I eat 2 eggs"],
    ["I train in 20", "training|Trains in 20|I train in 20"],
    ["I hate training late", "goal|Hates training late|I hate training late"],
    ["I work late", "schedule|Works late|I work late"],
    ["I'm not a fan", "life|Is not a fan|I'm not a fan"],
    ["I train more than 3 times a week", "training|Trains 3 times a week|I train more than 3 times a week"],
    ["I don't train enough", "training|Does not train|I don't train enough"],
    ["Be brief with me", "style|Wants brief answers|Be brief with me"],
    ["Never answer like a pirate", "style|Never answers like a pirate|Never answer like a pirate"],
    ["I love old songs and long rainy evenings", "food|Loves old songs and long rainy evenings|I love old songs and long rainy evenings"], ["I sleep more", "schedule|Sleeps more|I sleep more"],
    ["I eat more than 3 eggs every day", "food|Eats 3 eggs every day|I eat more than 3 eggs every day"], ["I like everything", "food|Likes everything|I like everything"], ["I eat nothing on Mondays", "schedule|Eats nothing on Mondays|I eat nothing on Mondays"],
    ["I drink", "life|Drinks|I drink"],
    ["I drink tea every morning", "food|Drinks tea every morning|I drink tea every morning"],
    ["I want to drink less", "goal|Wants to drink less|I want to drink less"], ["I want to eat less sugar", "goal|Wants to eat less sugar|I want to eat less sugar"],
    ["I don't sleep", "schedule|Does not sleep|I don't sleep"],
    ["I love laxatives", "food|Loves laxatives|I love laxatives"],
    ["I don't work", "life|Does not work|I don't work"],
    ["I never get up", "schedule|Never gets up|I never get up"],
    ["I train on one leg", "training|Trains on one leg|I train on one leg"],
    ["I eat too little every day", "food|Eats too little every day|I eat too little every day"],
    ["I eat out of boredom every night", "food|Eats out of boredom every night|I eat out of boredom every night"], ["I eat very little on weekdays", "food|Eats very little on weekdays|I eat very little on weekdays"], ["I prefer 4", "food|Prefers 4|I prefer 4"],
    ["I work from Anna's", "life|Works from Anna's|I work from Anna's"], ["I eat lunch at Chabad on Fridays", "schedule|Eats lunch at Chabad on Fridays|I eat lunch at Chabad on Fridays"],
    ["I like whatever is quick", "food|Likes whatever is quick|I like whatever is quick"],
    ["I train outdoors", "training|Trains outdoors|I train outdoors"],
    ["I eat lunch at Anna's on Mondays", "schedule|Eats lunch at Anna's on Mondays|I eat lunch at Anna's on Mondays"],
    ["I live in NA", "life|Lives in NA|I live in NA"],
    ["I cook Tom dinner every night", "food|Cooks Tom dinner every night|I cook Tom dinner every night"],
    // The words next to it take it back, or ask about it.
    ["I train at 6. No I train at 7", "training|Trains at 6|I train at 6"], ["Would this work? I eat dinner at 5", "schedule|Eats dinner at 5|I eat dinner at 5"], ["I work nights, scratch that", "schedule|Works nights|I work nights"],
    // The words next to it say that it is for today.
    ["I train at 6. Make me something quick for tonight", "training|Trains at 6|I train at 6"],
    ["I train at 5, can you move my lunch today?", "training|Trains at 5|I train at 5"], ["I finish work at 8. What is quick this evening?", "schedule|Finishes work at 8|I finish work at 8"], ["I eat pasta every Friday, log them", "food|Eats pasta every Friday|I eat pasta every Friday"],
    // Plain, but the words around it say more.
    ["I work late today. I eat at 9", "schedule|Eats at 9|I eat at 9"],     ["I'm in Rome, so I eat late", "schedule|Eats late|I eat late"], ["I train at noon because my gym is closed", "training|Trains at noon|I train at noon"], ["I train at 6. Sorry, 7", "training|Trains at 6|I train at 6"], ["On holiday now. I eat late", "schedule|Eats late|I eat late"], ["I train at 6. Make that 7", "training|Trains at 6|I train at 6"],
  ])("asks before it keeps “%s”", (message, line) => { expect(kept(message, line)).toBe(`ask ${line.split("|")[1]}`); });
  it("changes the older fact, and adds when the model names a fact on another subject", () => {
    const line = "training|Trains at 6 am|I train at 6 am now";
    expect(learn("I train at 6 am now", [`${line}|m1`], { facts: FACTS }).ops).toEqual([{ op: "replace", id: "f1", rev: 1, topic: "training", body: "Trains at 6 am", basis: "said" }]);
    for (const [message, fact] of [["I also train on Fridays and Saturdays", "Trains on Fridays and Saturdays"], ["I train at 6", "Trains at 6"], ["I work at noon now", "Works at noon"], ["I train on Fridays. What can I eat now?", "Trains on Fridays"]])
      expect(learn(message, [`training|${fact}|${message.split(".")[0]}|m1`], { facts: FACTS }).ops, message).toMatchObject([{ op: "add" }]);
    const meal = { facts: [fact(5, "schedule", "Eats lunch at noon"), fact(6, "food", "Likes olives")] };
    expect(kept("I eat dinner at 6 now", "schedule|Eats dinner at 6|I eat dinner at 6 now|m1", meal), "another meal").toBe("add Eats dinner at 6");
    expect(learn("I hate olives now", ["food|Dislikes olives|I hate olives now|m2"], meal).ops).toMatchObject([{ op: "replace", id: "f6" }]);
    expect(learn("I live alone now", ["life|Lives alone|I live alone now|m2"], { facts: FACTS }).asks[0], "says nothing about Leeds").not.toHaveProperty("replaces");
    for (const ref of ["m2", "m9", "f1"]) expect(learn("I train at 6 am now", [`${line}|${ref}`], { facts: FACTS }).ops, ref).toEqual([{ op: "add", id: "n1", topic: "training", body: "Trains at 6 am", basis: "said" }]);
    for (const known of ["Trains at noon on weekdays", "Trains on weekdays at noon"]) {
      const { ops, known: k } = learn("I train at noon on weekdays and I run", [`training|${known}|I train at noon on weekdays`, "training|Runs|I run"], { facts: FACTS });
      expect([k, ops.length], known).toEqual([true, 1]);
    }
  });
  it("forgets only when they ask, or say that it is over, and remembers how it was", () => {
    const at = { facts: FACTS }, was = { f1: { topic: "training", text: "Trains at noon on weekdays" } };
    expect(learn("Forget that", ["training||Forget that|m1", "life||Forget that|m2"], at)).toMatchObject({ ops: [{ op: "remove", id: "f1", rev: 1 }], was });
    for (const message of ["Forget when I train", "Delete the fact about when I train", "I stopped training", "I no longer train on weekdays"]) expect(kept(message, `training||${message}|m1`, at), message).toBe("remove");
    expect(kept("I don't live in Leeds any more", "life||I don't live in Leeds any more|m2", at)).toBe("remove");
    for (const message of ["What should I eat today?", "I don't like rice", "Don't forget to log my lunch", "I always forget breakfast", "Remove the rice from my lunch in Leeds", "Forget when I train", "Forget my life in Leeds", "Forget about my Leeds life", "I stopped eating rice", "Did I say I stopped living in Leeds?", "I live in Leeds but don't work there"])
      expect(kept(message, `life||${message}|m2`, at), message).toBeNull();
    for (const [message, ref] of [["That's wrong, lunch was rice", "m1"], ["I moved my call to noon", "m1"], ["My wife no longer trains", "m1"], ["I stopped at Aldi in Leeds", "m2"], ["Tom moved to Leeds", "m2"], ["Forget that", "m2"], ["Forget the rice at noon", "m1"], ["Forget that lunch at noon", "m1"], ["Which day do I train? Forget that", "m1"]])
      expect(kept(message, `life||${message}|${ref}`, at), message).toBeNull();
    const likes = { facts: [fact(4, "food", "Likes rice")] };
    for (const message of ["I don't have any more rice", "I used to hate rice", "I no longer hate rice"]) expect(kept(message, `food||${message}|m1`, likes), message).toBeNull();
    expect(kept("I don't like rice any more", "food||I don't like rice any more|m1", likes)).toBe("remove");
    expect(kept("Forget that", "life||Forget that|m7", at)).toBeNull();
    const two = [...FACTS, fact(3, "training", "Trains at 6 am")];
    expect(learn("I train at 6 am now", ["training|Trains at 6 am|I train at 6 am now|m1"], { facts: two }), "the new time is known: the old one goes").toMatchObject({ known: true, ops: [{ op: "remove", id: "f1" }], was });
  });
  it("leaves a taste to the card that keeps it, takes three lines at most, and each fact once", () => {
    const both = learn("I hate mushrooms and I train at noon", ["food|Dislikes mushrooms|I hate mushrooms", "training|Trains at noon|I train at noon"]);
    expect([both.ops.length, withoutTastes(both).ops]).toMatchObject([2, [{ body: "Trains at noon" }]]);
    const lines = ["Trains at noon", "Trains at noon.", "Works nights", "Lives in York"].map((f) => `life|${f}|I train at noon, work nights and live in York`);
    expect(learn("I train at noon, work nights and live in York", lines).asks).toHaveLength(2);
    expect(learnParseSchema.parse(["a|b|c", "x".repeat(481), 7, "d|e|f"])).toEqual(["a|b|c", "d|e|f"]);
    for (const odd of [null, "a|b|c", {}]) expect(learnParseSchema.parse(odd)).toEqual([]);
  });
  it("never lets the reply promise what was not kept, and never drops the answer", () => {
    const said = (reply: string, over: Partial<typeof NOTHING_LEARNED> = {}, message = "I train at noon", acted = false) => honest(reply, { ...NOTHING_LEARNED, ...over }, { message, acted });
    expect(said("Got it, I'll remember that. Eat 14.5 g of oil.\n- Rice\n- Eggs")).toBe(`Eat 14.5 g of oil.\n- Rice\n- Eggs\n\n${NOT_LEARNED}`);
    expect(said("I'll keep that in mind, so have the salmon bowl at 13:00.")).toBe(`I'll keep that in mind, so have the salmon bowl at 13:00.\n\n${NOT_LEARNED}`);
    for (const bare of ["I have noted that.", "Noted.", "I'm going to remember that.", "I've added that to my memory.", "I’ll bear that in mind.", "I won't forget."]) expect(said(bare), bare).toBe(NOT_LEARNED);
    for (const fine of ["I remember that you train at noon.", "Remember to drink water.", "I'll remember to leave it out.", "I'll save this when you confirm it.", "Lunch is at noon.", "I'll note that lunch has 30 g of protein.", "I have noted 3 meals today."]) expect(said(fine), fine).toBe(fine);
    for (const answer of ["Noted, have lentil soup.", "I'll keep that in mind: have lentil soup."]) expect(said(answer), answer).toBe(`${answer}\n\n${NOT_LEARNED}`);
    for (const fine of ["Yes, I can remember what you tell me.", "This is in my memory: you train at noon on weekdays."]) expect(said(fine), fine).toBe(fine);
    expect(said("I'll remember that you train at noon. Eat at 13:00.")).toBe(`Eat at 13:00.\n\n${NOT_LEARNED}`);
    expect(said("Noted.", {}, "Thanks!")).toBe("Noted.");
    for (const asked of ["Can you remember that I train at noon?", "Remember: no emojis"]) expect(said("I'll remember that.", {}, asked), asked).toBe(NOT_LEARNED);
    const { asks } = learn("I have lupus", ["health|Has lupus|I have lupus"]);
    expect([said("I'll remember that.", { asks }, "I have lupus"), said("I'll remember that. Rest well.", { asks }, "I have lupus")], "it still asks").toEqual(["Okay.", "Rest well."]);
    const reply = "I'll remember that. Lunch is at noon.", { ops } = learn("I train at noon", ["training|Trains at noon|I train at noon"]);
    for (const kept of [{ ops }, { known: true }]) expect(said(reply, kept)).toBe(reply);
    expect(said(reply, {}, "I train at noon today, what should I eat?"), "for today it is true").toBe(reply);
    expect(said(reply, {}, "I train at noon. What should I eat today?")).toBe(`Lunch is at noon.\n\n${NOT_LEARNED}`);
    expect(said("I'll remember your peanut allergy.", { ops }, "I'm allergic to peanuts and I train at noon")).toBe(BELONGS_IN_RULES);
    expect(said("Logged lunch. Noted.", {}, "I had rice for lunch", true)).toBe("Logged lunch. Noted.");
    expect(said("Okay. Noted.")).toBe(`Okay.\n\n${NOT_LEARNED}`);
  });
  it("never lets an allergy or a diet pass without a word about the food rules", () => {
    const said = (message: string, reply: string, over: Partial<Parameters<typeof honest>[2]> = {}) => honest(reply, NOTHING_LEARNED, { message, acted: false, ...over });
    for (const asked of ["Can you remember that I'm allergic to kiwi?", "Could you note that I don't eat pork?", "Remember that I'm vegan"]) expect(said(asked, "I'll remember that."), asked).toBe(BELONGS_IN_RULES);
    const reply = "Got it, I'll avoid almonds in your meals.";
    for (const told of ["I'm allergic to almonds", "I'm allergic to almonds, what can I have tonight?", "Almonds give me hives", "I can't eat almonds, they make me sick", "I don't eat pork", "I'm vegan. What can I have for lunch?", "Can you remember that I'm allergic to almonds?"]) {
      expect(said(told, reply), told).toBe(`${reply}\n\n${BELONGS_IN_RULES}`);
      expect(said(told, reply, { acted: true }), "a meal was logged beside it").toBe(`${reply}\n\n${BELONGS_IN_RULES}`);
      expect(said(told, reply, { ruled: true }), "a card or their rules take it").toBe(reply);
    }
    const names = "Please add almonds to your food rules, so that every meal follows them."; expect(said("I'm allergic to almonds", names)).toBe(names);
    // A word about the food rules is not a word about where this one goes.
    for (const near of ["Got it. Lunch fits your food rules.", "I checked your avoid list and I'll skip almonds.", "I'll put together a dinner that fits your food rules.", "Add rice, it fits your food rules.", "Chicken goes well with your food rules.", "I will update dinner to match your food rules."]) expect(said("I'm allergic to almonds", near), near).toBe(`${near}\n\n${BELONGS_IN_RULES}`);
    for (const message of ["Swap the almonds because I'm allergic", "Give me a dinner idea, I'm allergic to almonds", "We're allergic to almonds", "I'm pregnant and allergic to almonds"]) expect(said(message, reply), message).toBe(`${reply}\n\n${BELONGS_IN_RULES}`);
    for (const message of ["I have no allergies", "I'm allergic to cats", "I can't eat that much", "I'm allergic to penicillin"]) expect(said(message, reply), message).toBe(reply);
    for (const message of ["Vegan dinner ideas please", "I want something vegan tonight", "Am I allergic to almonds?", "Do you remember my allergies?", "Can I have fish?", "Log my burger without cheese", "I had rice without butter", "My sister is allergic to nuts", "What is lactose intolerance?", "I don't eat after 8 pm", "I hate mushrooms"])
      expect(said(message, reply), message).toBe(reply);
  });
  it("hears a rule in words that no list has, where the model points at it", () => {
    const message = "Soy alérgico a los cacahuetes. Entreno a las 7", line = "rule||Soy alérgico a los cacahuetes", reply = "Got it, no peanuts.", learned = learn(message, [line]);
    expect(honest(reply, NOTHING_LEARNED, { message, acted: false }), "no list has these words").toBe(reply);
    expect(learned).toMatchObject({ ops: [], asks: [], rules: ["soy alergico a los cacahuetes"] });
    expect(honest(reply, learned, { message, acted: false })).toBe(`${reply}\n\n${BELONGS_IN_RULES}`); expect(honest(reply, learned, { message, acted: false, ruled: true })).toBe(reply);
    expect(learn("I train at noon", ["rule||I'm allergic to nuts"]).rules, "nobody said that").toEqual([]);
    // It takes no place of a fact, and beside it a taste is a part of the rule.
    const four = [line, "goal|Wants to run 5 km|I want to run 5 km", "style|Likes short answers|I like short answers", "budget|Spends 80 dollars a week|I spend 80 dollars a week"];
    expect(learn("Soy alérgico a los cacahuetes. I want to run 5 km. I like short answers. I spend 80 dollars a week", four)).toMatchObject({ rules: [expect.any(String)] });
  });
  it("still answers a promise about something else beside a rule that is held", () => {
    const beside = (message: string) => honest("I'll remember that.", NOTHING_LEARNED, { message, acted: false, ruled: true });
    expect(beside("I'm allergic to eggs")).toBe("I'll remember that.");
    expect(beside("I'm allergic to eggs. My gym closes at 9")).toBe(NOT_LEARNED);
  });
  it("leaves the word about a taste to its card, and not the one about an allergy", () => {
    const beside = (message: string, reply: string) => honest(reply, NOTHING_LEARNED, { message, acted: false, card: true });
    expect(beside("I hate mushrooms", "I'll remember that.")).toBe("I'll remember that.");
    expect(beside("I hate mushrooms and I'm allergic to almonds", "I'll remember that.")).toBe(BELONGS_IN_RULES);
  });
  it("tells a word about the memory from a claim about a meal", () => {
    const { ops } = learn("Forget that", ["training||Forget that|m1"], { facts: FACTS }), changed = { ...NOTHING_LEARNED, ops };
    expect(withoutMemoryClaims("I've deleted it.", changed, "I train at 6 now. Delete my lunch please"), "it can be about the lunch").toBe("I've deleted it.");
    expect(withoutMemoryClaims("Removed. I've added that to my memory.", changed, "Forget that")).toBe("");
    for (const claim of ["Removed.", "I've logged lunch and I'll remember that.", "I've added rice to lunch and I'll keep it in mind."]) expect(withoutMemoryClaims(claim, NOTHING_LEARNED, "I train at noon")).toBe(claim);
    for (const claim of ["Removed the rice.", "I've added rice to lunch and to my memory.", "I've changed that and I'll keep it in mind.", "I've added that to your list and I'll remember it.", "I've removed it and I'll remember that."])
      expect(withoutMemoryClaims(claim, changed, "Forget that")).toBe(claim);
  });
});
