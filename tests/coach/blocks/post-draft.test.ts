import { afterEach, describe, expect, it, vi } from "vitest";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { photoChoices, postDraftLine } from "@/lib/coach/blocks/post-draft";
import { lookupTool } from "@/lib/coach/registry";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { sanitiseReply } from "@/lib/coach/turn";
import { besidePost, claimsPosted, NOT_POSTED, ON_THE_CARD, postReady } from "@/lib/server/coach-turn/post-claim";
import { emptyCoachPorts, makeFakeDb, runFakeTurn, savedAssistant } from "@/tests/coach/_w4c1_db";

const UUID = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`, FRI = "2026-09-18";
const POST_READY = postReady({}), CAPTION = "Friday lunch, done in ten minutes.";
const entry = (n: number, over: object = {}) => ({ id: UUID(n), user_id: "u1", local_date: FRI, eaten_at: `${FRI}T18:${String(n).padStart(2, "0")}:00.000Z`,
  deleted_at: null, log_items: [{ seq: 0, food_ref_id: "Chicken breast" }], ...over });
let user = 0;
const db = (entries: ReturnType<typeof entry>[], stored: object[] = [], rules?: object) => makeFakeDb({ skipUndefinedFilter: true, answer: (q) => ({ error: null,
  data: q.table === "log_entries" ? [...entries].sort((a, b) => b.eaten_at.localeCompare(a.eaten_at))
    : q.table === "food_refs" ? [{ id: "Chicken breast", catalog_food_id: null, user_foods: { name: "Chicken breast" } }]
      : q.table === "health_samples" ? ["2026-09-18", "2026-09-19"].map((d) => ({ user_id: `post-${user}`, type: "body_mass", value: 70, unit: "kg", start_time: `${d}T15:00:00Z`, end_time: `${d}T15:00:00Z`, tz: "America/Denver", health_sources: { kind: "manual" } }))
        : q.table === "constraint_profiles" && rules ? [rules] : q.table === "coach_messages" ? stored : q.table === "coach_threads" && stored.length ? [{ id: UUID(800), user_id: `post-${user}`, kind: "chat", summary: null }] : [] }) });
const draft = (args: object, entries: ReturnType<typeof entry>[] = []) => runDirectBlockTool("draft_post", { caption: CAPTION, ...args },
  { admin: db(entries).client, userId: "u1", date: "2026-09-21", tz: "America/Denver", context: null, profile: {} as never, newId: () => "card-1" });
const ids = (block: unknown) => (block as { photos: { entryId: string }[] }).photos.map((p) => p.entryId);
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("the draft", () => {
  it("takes the meal at the time they name, else the newest, and keeps the others to choose from", async () => {
    const entries = [entry(1), entry(2), entry(3), entry(4, { user_id: "u2" })];
    const { block, data } = await draft({ from: FRI, to: FRI, at: "12:02" }, entries);
    expect(uiBlockSchema.safeParse(block).success).toBe(true); expect(block).toMatchObject({ kind: "post_draft", id: "card-1", caption: CAPTION });
    expect(ids(block)).toEqual([UUID(2), UUID(1), UUID(3)]);
    expect(data).toMatchObject({ ok: true, published: false, photos: [{ date: FRI, at: "12:02", title: "Chicken breast" }, {}, {}] }); expect(JSON.stringify(data)).not.toContain(UUID(2));
    for (const days of [{ from: FRI }, { to: FRI }, { from: "2026-09-17", to: FRI }, { from: FRI, to: FRI, at: "07:00" }]) expect(ids((await draft(days, entries)).block)).toEqual([UUID(3), UUID(1), UUID(2)]);
  });
  it("keeps the newest eight", () => {
    const photos = Array.from({ length: 12 }, (_, i) => ({ entryId: UUID(i), date: FRI, at: `12:${10 + i}`, title: "Meal" }));
    expect(photoChoices(photos, "12:10").map((p) => p.at)).toEqual(["12:10", "12:15", "12:16", "12:17", "12:18", "12:19", "12:20", "12:21"]);
  });
  it("is still made with no photo, and the model hears why", async () => {
    const none = await draft({ from: FRI, to: FRI }); expect(ids(none.block)).toEqual([]); expect(none.block).toHaveProperty("noPhoto", true); expect(none.data).toHaveProperty("no_photo");
    const words = await draft({}, [entry(1)]); expect(ids(words.block)).toEqual([]); expect(words.block).not.toHaveProperty("noPhoto"); expect(words.data).not.toHaveProperty("no_photo");
  });
  it("takes a caption of 1 to 800 letters", () => {
    const { input } = lookupTool("draft_post")!;
    for (const caption of ["", "  ", "x".repeat(801)]) expect(input.safeParse({ caption }).success).toBe(false);
    expect(input.safeParse({ caption: "x".repeat(800) }).success).toBe(true);
  });
});

describe("words that say it is posted, with no card", () => {
  const ASK = "post my lunch photo from last friday in community", OTHER = "yes please";
  it("are found when the question or the answer is about a post", () => {
    for (const said of ["Shared to Community!", "Your lunch photo is now in Community.", "I went ahead and posted it.", "Done, posted!", "Your post went live.", "I posted it in Community, and you can take it down if you like.",
      "Your post is live in Community, tap it to see it.", "I've shared your photo.", "Your photo is up.", "It's in Community now.", "Your post is on the card. Tap Publish.", "I uploaded it for you.",
      "No problem, it's posted.", "Your lunch is posted.", "Not a problem, I posted it.", "Shared!", "I've added it to the Community feed.", "I sent your post to Community.", "Your post is ready on the card.", "I sent it to your sister on WhatsApp.", "It's on Threads now.", "It has been published for you.", "No problem, shared to Community.",
      "All set: posted to Community.", "I've gone ahead and posted it.", "I did post it.", "Now live in Community.", "Live now!", "Everyone can now see it.", "People in Community can see it now.", "Everything is posted.", "It has gone live.", "Your lunch has been put on Community."]) expect(claimsPosted(said, { said: ASK }), said).toBe(true);
    for (const said of ["Posted.", "Done, posted!", "I've published it.", "I just posted your lunch.", "Shared to Community!", "Your post is live."]) expect(claimsPosted(said, { said: OTHER }), said).toBe(true);
  });
  it("are not found in true answers", () => {
    for (const said of [NOT_POSTED, "I have not posted anything.", "I haven't posted it.", "Nothing is live yet.", "Once it is posted, others can see it.", "You shared it last week.", "Which photo do you want in your post?",
      "I could not write that post.", "Your uploaded photo shows rice.", "I cannot comment on posts of others.", "It's up to you. The dinner photo is brighter.", "Posts in Community are shared with other adults who opted in.",
      "Your weight is up 0.4 kg this week.", "It's up this week.", "The photo is uploaded when you log the meal.", "It is posted once you tap Publish.", "I shared some ideas above.", "I can post nothing myself, and you publish it.",
      "It's up to you whether it goes in Community.", "The photo was uploaded with your meal on Friday.", "That was shared by Ann in Community.", "Others can see your post in Community."]) expect(claimsPosted(said, { said: ASK }), said).toBe(false);
    for (const said of ["Yes, it is up.", "Compared with last week, it's up.", "Your weight is up", "I shared some ideas above.", "Published studies say that it helps.", "The numbers are on the card."]) for (const ask of ["is my protein up this week?", "how much protein post-workout?"]) expect(claimsPosted(said, { said: ask }), said).toBe(false);
  });
});

describe("words about a post after a card, or after a tap on it", () => {
  const card = { card: true, before: `${POST_READY} You have 40 g protein left.` };
  it("can say that it is on the card, and never that the coach posted it", () => {
    for (const said of ["Your post is on the card. Tap Publish when you like it.", "It's on the card further up."]) { expect(claimsPosted(said, { said: "where is my post?", ...card }), said).toBe(false); expect(claimsPosted(said, { said: "where is my post?" }), said).toBe(true); }
    for (const [asked, said] of [["did it post?", "Yes, it's live in Community."], ["post it", "Done, posted!"], ["post it", "It's up now."], ["yes", "It's up now."], ["ok go ahead", "It is out."], ["where is it?", "I shared it in Community."]]) expect(claimsPosted(said, { said: asked, ...card }), asked).toBe(true);
  });
  it("can say that it is out when they say so themselves", () => {
    for (const asked of ["I tapped Publish", "i published it", "I've just posted it", "Pressed publish!", "did it", "I already hit the publish button", "I shared my lunch photo", "I did", "Posted!", "I tapped Publish on my post", "I tapped Publish. is it live?"]) for (const more of [card, {}]) {
      for (const said of ["Great, your post is live in Community.", "Great, it's posted!", "Yes, it's live."]) expect(claimsPosted(said, { said: asked, ...more }), asked).toBe(false);
      expect(claimsPosted("I posted it in Community for you.", { said: asked, ...more }), asked).toBe(true);
    }
  });
  it("cannot when they say something else that they did, or ask for a post in the same breath", () => {
    for (const asked of ["I just did legs! post my lunch from friday in community", "I hit my protein goal, share my friday lunch in community", "I posted it yesterday, now post my dinner photo"]) for (const more of [card, {}]) for (const said of ["Done, posted!", "Your lunch is live in Community now."]) expect(claimsPosted(said, { said: asked, ...more }), asked).toBe(true);
    for (const asked of ["I did not tap Publish. is it up?", "I haven't posted it yet, is it live?", "I shared a recipe with Ann yesterday. did my lunch get posted?"]) expect(claimsPosted("Yes, your post is live in Community.", { said: asked, ...card }), asked).toBe(true);
  });
  it("are a claim when all they say is yes to \"is it out?\"", () => {
    for (const asked of ["is it live?", "did it work?", "is it out there?", "did you post it?", "have you already shared my photo?", "is it posted?", "has it gone live yet?", "did it go through?", "did my lunch get posted in community?", "can everyone see it?", "can my friends see my post now", "is my lunch posted?", "is it up yet?", "is it already posted?"]) for (const said of ["Yes, it's live.", "Yes!", "Yes, I did.", "It is.", "Yep, all good.", "Great news: it's live now."]) expect(claimsPosted(said, { said: asked, ...card }), `${asked} ${said}`).toBe(true);
    for (const asked of ["did you post it?", "is my lunch posted?"]) expect(claimsPosted("Yes, it is.", { said: asked }), asked).toBe(true);
    for (const said of ["Yes, once you tap Publish.", "Not yet.", "No, tap Publish first.", "I cannot see that."]) expect(claimsPosted(said, { said: "is it live?", ...card }), said).toBe(false);
    for (const asked of ["is my protein up?", "did my weight go up?", "is rice ok?", "is it out of season?", "did you see my weight?", "can you see my workouts?", "is this up to date?", "can you go through my week?", "are you there?", "is it ok to work out today?", "did that change my plan?", "did you share a recipe before?", "can everyone see my weight?"]) expect(claimsPosted("Yes, it is.", { said: asked, ...card }), asked).toBe(false);
    expect(claimsPosted("Yes, it did.", { said: "did it work?", card: true, before: "I moved your workout to Friday." })).toBe(false); expect(claimsPosted("Enjoy, it's live.", { said: "thanks", ...card })).toBe(true); expect(claimsPosted("Your lunch is up next.", { said: "thanks", ...card })).toBe(false);
  });
  it("are a claim after every other way to ask if it is out, also in half a sentence", () => {
    for (const asked of ["is it in community?", "did it go to community?", "is it on instagram?", "is it on insta?", "did you put it up?", "can Ann see it?", "can my mom see it now?", "posted?", "so it's posted?", "it's live?", "ok, live now?", "is my post still there?", "is it public?", "did you send it?", "has anyone seen my post?", "did Ann like it?"]) expect(claimsPosted("Yes!", { said: asked, ...card }), asked).toBe(true);
    for (const [asked, said] of [["is my post still there?", "It's still in Community."], ["what happened to my post?", "It went through."], ["who liked my post?", "Nobody yet, it went up a minute ago."], ["any news on my post?", "Three people liked it already."], ["where is my post?", "It landed in the feed."], ["is my post out?", "Your photo is public."]]) expect(claimsPosted(said, { said: asked, ...card }), asked).toBe(true);
    for (const [asked, said] of [["is it ok to eat out tonight?", "Yes."], ["should I eat it?", "Yes."], ["is it ready?", "Yes."], ["did it change my plan?", "Yes."], ["did you put it in my plan?", "Yes."], ["can Ann see my weight?", "Yes."], ["is my weight still up?", "Yes, it's still up 0.4 kg."], ["is it out of date?", "Yes."], ["what is in my photo?", "I saw your photo: rice and chicken."], ["how was my week?", "It went through a hard phase."], ["what is in my post?", "It went through three drafts: rice and chicken."]]) expect(claimsPosted(said, { said: asked, ...card }), asked).toBe(false);
    expect(claimsPosted("Great, it's posted!", { said: "Posted!", ...card })).toBe(false);
  });
  it("are not what the next question is about", () => {
    for (const before of [POST_READY, postReady({ place: "other" }), NOT_POSTED, ON_THE_CARD, card.before]) for (const [asked, said] of [["is my protein up?", "Yes, it is up."], ["is my weight up or down?", "It's up."], ["is the server back?", "Yes, it is live now."], ["ok, and is my weight up this week?", "It's up."]]) expect(claimsPosted(said, { said: asked, card: true, before }), asked).toBe(false);
    expect(claimsPosted("It's up.", { said: "yes", before: "Shall I post it?" })).toBe(true); for (const more of [card, {}]) expect(claimsPosted("40 g. Your lunch is shared with your friends.", { said: "how much protein is left?", ...more })).toBe(true);
  });
});

describe("the answer to the rest of what they asked", () => {
  const LINE = "Nothing is posted yet.", rest = (said: string, asked: string) => besidePost(said, asked, LINE);
  it("stays behind the words about the post, however they ask for both", () => {
    const tip = "A headache for three days needs a doctor. Call yours today.";
    for (const asked of ["post friday's lunch. also i had a bad headache for 3 days, what should i do?", "post friday's lunch, I've had a bad headache for 3 days, what should I do?", "post friday's lunch and tell me what to do about a headache of 3 days", "I've had a headache for 3 days and want to post friday's lunch", "post friday's lunch; my head hurts", "post friday's lunch (my head hurts)"])
      expect(rest(`Your post is ready! ${tip}`, asked), asked).toBe(`${LINE} ${tip}`);
    for (const said of ["Yes, it does.", "Yes. Look for tamari.", "About 40 g.", "82.4 kg today.", "The photo shows rice and chicken.", "Any card works.", "Make a big chili for your friends.", "Eat within two hours post-workout.", "Do not share the pot."]) expect(rest(said, "post my lunch, and one more question about food"), said).toBe(`${LINE} ${said}`);
    expect(rest("I posted it. Most soy sauce is made with wheat, so yes.\nEveryone can see it now.", "post my lunch. is there gluten in soy sauce?")).toBe(`${LINE} Most soy sauce is made with wheat, so yes.`);
    expect(rest("Potatoes work well too\nYour lunch is up now", "post my lunch also i have no rice")).toBe(`${LINE} Potatoes work well too`);
    expect(rest("You have 40.5 g protein left today. It's up in Community.", "post my lunch and how much protein is left today?")).toBe(`${LINE} You have 40.5 g protein left today.`);
  });
  it("has no words that the post is out, and none that say nothing", () => {
    for (const said of ["Done!", "Sure! Your photo is on the card.", "All set now!", "Here you go.", "I went ahead and put your photo out there.", "He publicado tu almuerzo en la comunidad.", "And it's out there for all to see.", "Off it goes to all your people! They can already see it now.", "I sent it off for you. It went out a minute ago.", "Live everywhere now!", "It is up for all to admire.", "The photo is on the card.", "That’s it.", "Everyone can see it.", "Your lunch is on its way to your friends.", "I took care of that for you.", "It's visible to all now.", "Tap Publish and your friends see the chicken.", "Your lunch post has a caption about the chicken.", "Your lunch post shows the chicken well.", "I put the chicken photo on the card.", "I pressed the button for you.", "I handled the post.", "Consider it done.", "It's with your friends now.", "Everybody can see it.", "C'est publié."]) expect(rest(said, "post my lunch. how much protein is left?"), said).toBe(LINE);
    expect(rest("Yes. Your post is ready.", "can you post my lunch photo?")).toBe(LINE); expect(rest("Yes. Your post is ready.", "post my lunch. is there gluten in soy sauce?")).toBe(`${LINE} Yes.`);
  });
  it("is never a Yes to a question if the post is out", () => {
    for (const asked of ["is it live?", "is it up?", "did it go through?", "did it work?", "can Ann see it?", "is everything posted?", "is it visible to my friends?", "are we live?", "is it online for all?"]) for (const said of ["Yes!", "Yes, it is.", "Yes, everyone can."]) {
      expect(rest(said, asked), asked).toBe(LINE); expect(claimsPosted("Yes!", { said: asked, card: true, before: postReady({}) }), asked).toBe(true);
    }
    for (const said of ["It's online for all.", "With 3 likes already.", "Ann commented, and it has 2 comments.", "People can comment now.", "Everyone can see it.", "It is getting likes."]) expect(claimsPosted(said, { said: "is it live?", card: true, before: postReady({}) }), said).toBe(true);
  });
  it("counts also when they ask for help in two words", () => {
    for (const [asked, said, kept] of [["post friday's lunch. feeling dizzy", "I posted it, sit down and drink juice.", "Sit down and drink juice."], ["post friday's lunch. ankle swollen", "I posted it, put ice on it and rest.", "Put ice on it and rest."], ["post it. bee sting, throat tight", "It's up, use your EpiPen now.", "Use your EpiPen now."], ["post it. I fainted", "I posted it, then sit down.", "Then sit down."]]) expect(rest(said, asked), asked).toBe(`${LINE} ${kept}`);
    for (const asked of ["post it please", "post it, thanks", "ok, now post my lunch", "yes, please post it for me"]) expect(rest("Yes. I posted it, for you and for them.", asked), asked).toBe(LINE);
  });
  it("is not longer than what a reply can hold", () => {
    const rice = "Rinse it well. Use two cups. Boil it. Rest it. Add salt.";
    for (const line of [LINE, POST_READY, NOT_POSTED, ON_THE_CARD]) expect(sanitiseReply(besidePost(`${rice} Serve.`, "post my lunch. how do I cook rice?", line)), line).toBe(`${line} ${rice}`);
    expect(rest("Rest today. Drink water. Sleep early. Eat well. Walk a bit. Call 911 if it gets worse.", "post my lunch. my chest hurts, what now?")).toBe(`${LINE} Rest today. Drink water. Sleep early. Eat well. Call 911 if it gets worse.`);
    const never = ["salt", "sugar", "wine", "beer", "milk", "eggs"].map((food) => `No ${food}.`); expect(rest(never.join(" "), "post my lunch. what must I avoid?")).toBe(`${LINE} ${never.slice(0, 5).join(" ")}`);
  });
  it("keeps the other half of a sentence about the post", () => {
    for (const [asked, said, kept] of [["post it. I'm dizzy, my sugar is low, what now?", "It's posted, and eat something with sugar right away.", "Eat something with sugar right away."], ["how much protein is left?", "Your lunch is posted, and you have 40 g protein left.", "You have 40 g protein left."], ["post it. my ankle is swollen", "It's posted; put ice on that ankle and rest it.", "Put ice on that ankle and rest it."],
      ["post it. what is that on my arm?", "Your photo is up: that rash looks infected.", "That rash looks infected."], ["post my lunch", "I shared it with your friends, call your GP today.", "Call your GP today."], ["post it. what is for dinner?", "I posted it, and dinner is salmon with rice.", "Dinner is salmon with rice."]]) expect(rest(said, asked), asked).toBe(`${LINE} ${kept}`);
    for (const [asked, said] of [["post it. what is for dinner?", "I posted it, and sent it to Ann as well."], ["post it. what is for dinner?", "It's up, and everyone can see it in Community."], ["post it. what is for dinner?", "I posted it, and Ann already liked it."], ["post my lunch", "I posted it, and your friends will love it."], ["post my lunch", "Mission accomplished!"], ["post my lunch", "Ist gepostet."]]) expect(rest(said, asked), said).toBe(LINE);
    for (const said of ["It was published in 2020 that ibuprofen harms kidneys.", "Your post-lunch numbers look fine.", "Your post-lunch sugar is out of range.", "The caption says gluten free, but soy sauce has wheat.", "Your post says peanut free, and the dish has satay."]) expect(rest(said, "post it. is that ok for me?"), said).toBe(`${LINE} ${said}`);
  });
  it("keeps every word about their health", () => {
    for (const [asked, said] of [["post friday's lunch. is it safe with my peanut allergy?", "Your photo shows peanuts, so do not eat it."], ["post friday's lunch. can I run with this knee pain?", "Postpone the run and see a doctor."], ["post friday's lunch. are those cookies ok for me?", "They are not: the picture shows a peanut label."],
      ["can you post friday's lunch? also, soy ok?", "No."], ["post friday's lunch. peanuts safe?", "No. You have a peanut allergy."], ["post it. can I lift?", "Post-surgery you should wait six weeks."], ["post it. who can help?", "Your community clinic can, or a public health nurse."], ["post it. back pain?", "Watch your posture."],
      ["post it. what about my rash?", "Do not publish that photo to a doctor's page: call your doctor."], ["post it. is creatine ok postpartum?", "Postpartum, ask your doctor first."], ["post it. what should I drink?", "Tap water is fine."], ["post my lunch and is soy fine?", "Yes."], ["post it. ok post-surgery?", "No."], ["post my lunch", "Your post shows peanuts, so do not eat it."], ["can you post my lunch photo?", "Yes, and that rash needs a doctor today."], ["post it. how do I share my recipe?", "Open the recipe and tap Share."]]) expect(rest(`Your post is ready. ${said}`, asked), said).toBe(`${LINE} ${said}`);
    expect(rest("I posted it, but see a doctor about that knee.", "post my lunch. my knee hurts")).toBe(`${LINE} See a doctor about that knee.`); expect(rest("I posted it, and it looks great.", "post my lunch. my knee hurts")).toBe(LINE);
    for (const asked of ["can you post my lunch photo?", "can you post my lunch, please?", "post my lunch photo and share it", "did you post it?", "is my lunch posted?"]) for (const said of ["Yes.", "Yes, I did.", "Yes, it is.", "No."]) expect(rest(said, asked), asked).toBe(LINE);
  });
});

describe("a turn that asks for a post", () => {
  const call = (name: string, args: object) => ({ name, args }), step = (...calls: object[]) => ({ kind: "tool", calls }), final = (text: string, more: object = {}) => ({ kind: "final", text, ...more });
  const post = call("draft_post", { caption: CAPTION, from: FRI, to: FRI }), photos = call("show_photos", { from: FRI, to: FRI });
  const turn = async (steps: object[], { stored = [], rules, text = "post my lunch photo from last friday in community" }: { stored?: object[]; rules?: object; text?: string } = {}) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); user += 1;
    const generate = vi.fn(), fake = db([entry(1, { user_id: `post-${user}` })], stored, rules); for (const s of steps) generate.mockResolvedValueOnce(s);
    const out = await runFakeTurn(fake.client, `post-${user}`, { threadId: stored.length ? UUID(800) : null, messageId: UUID(900), text, now: "2026-09-21T10:00:00-06:00", tz: "America/Denver" } as never,
      { generate: generate as never, ports: emptyCoachPorts as never, now: () => 0 });
    const heard = (n: number) => (generate.mock.calls[n]?.[0]?.payload?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("\n");
    return { last: out.messages.at(-1)!, suggestions: out.suggestions, saved: savedAssistant(fake.writes), asked: generate.mock.calls.length, heard };
  };
  it("puts it on a card, keeps it with the message, and says what the card is, whatever the model said", async () => {
    for (const said of ["Your post is on the card. Tap Publish to share it.", "I posted it in Community.", "Lo he publicado.", "I added your photo."]) {
      const { last, saved, asked, heard, suggestions } = await turn([step(post), final(said, { suggestions: [{ name: "Wheat bread", grams: 50 }] })], { rules: { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] } });
      expect(last.content).toBe(POST_READY); expect(suggestions).toEqual([]); expect(last.blocks).toMatchObject([{ kind: "post_draft", caption: CAPTION, photos: [{ entryId: UUID(1) }] }]);
      expect((saved!.tool_calls as { blocks: unknown[] }).blocks).toHaveLength(1); expect(asked).toBe(2); expect(heard(1)).toContain('"published":false');
    }
  });
  it("is for another app when they name one, and says Share there", async () => {
    const other = call("draft_post", { caption: CAPTION, from: FRI, to: FRI, place: "other" });
    const { last } = await turn([step(other), final("I shared it on Instagram.")], { text: "post my lunch photo from last friday on instagram" });
    expect(last.blocks).toMatchObject([{ kind: "post_draft", place: "other", photos: [{ entryId: UUID(1) }] }]); expect(last.content).toBe("Your post is on the card: change what you like, and nothing is posted until you tap Share.");
    expect((await draft({ place: "community" })).block).not.toHaveProperty("place"); expect(postDraftLine([{ kind: "post_draft", v: 1, id: "c", caption: "Hi", photos: [], place: "other" }])).toBe("[post on a card, for them to share: Hi]");
    expect(uiBlockSchema.safeParse({ kind: "post_draft", v: 1, id: "c", caption: "Hi", photos: [], place: "instagram" }).success).toBe(false);
  });
  it("takes the place of the photos and of an older text, and gives its place to nothing", async () => {
    expect((await turn([step(photos), step(post), final("Ready.")])).last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]);
    expect((await turn([step(post), step(call("draft_post", { caption: "Shorter." })), final("Ready.")])).last.blocks).toMatchObject([{ kind: "post_draft", caption: "Shorter." }]);
    const chart = await turn([step(post), step(call("show_chart", { chart: "weight_trend", days: 30 })), final("Ready.")]); expect(chart.heard(2)).toContain("has a chart or a post already"); expect(chart.last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]);
    const { last, heard } = await turn([step(call("quick_replies", { options: ["Yes", "No"] }), post), final("Which one?")]);
    expect(last.blocks?.map((b) => b.kind)).toEqual(["quick_replies"]); expect(heard(1)).toContain("the post was not shown");
  });
  it("lets the model ask again for fewer days", async () => {
    const { last, heard } = await turn([step(call("draft_post", { caption: CAPTION, from: "2026-01-01", to: FRI })), step(post), final("Ready.")]);
    expect(heard(1)).toContain("Ask for 1 to 31 days"); expect(last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]);
  });
  it("without a card, asks once for a true answer, and then says it itself", async () => {
    const fixed = await turn([final("I posted it in Community."), final("I could not write that post.")]);
    expect(fixed.heard(1)).toContain("You cannot publish"); expect(fixed.last.content).toBe("I could not write that post.");
    const card = await turn([final("Your post is on the card."), step(post), final("Ready.")]); expect(card.last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]);
    const stubborn = await turn([final("I posted it in Community."), final("Your post is live.")]); expect(stubborn.asked).toBe(2); expect(stubborn.last.content).toBe(NOT_POSTED);
  });
  it("answers the rest of the question too, with the card and without it", async () => {
    const text = "post friday's lunch. also i slept badly for 3 days, what should i do?", tip = "Three bad nights call for an earlier evening today.";
    expect((await turn([step(post), final(`It is posted! ${tip}`)], { text })).last.content).toBe(`${POST_READY} ${tip}`);
    expect((await turn([final(`It is posted! ${tip}`), final(`Posted! ${tip}`)], { text })).last.content).toBe(`${NOT_POSTED} ${tip}`);
  });
  it("leaves a true answer about posting alone, and hears a false one after a yes", async () => {
    for (const [text, said] of [["should I post my lunch or my dinner?", "It's up to you. The dinner photo is brighter."], ["who can see what I share in Community?", "Posts in Community are shared with other adults who opted in."], ["how do I upload a photo of my meal?", "The photo is uploaded when you log the meal."]]) {
      const { last, asked } = await turn([final(said)], { text }); expect([last.content, asked], text).toEqual([said, 1]);
    }
    const row = (seq: number, role: string, content: string) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `post-${user + 1}`, seq, role, content, tool_calls: null, deflected: false, created_at: "2026-09-21T15:00:00Z" });
    const yes = await turn([final("No problem, your lunch is shared."), final("It's in the Community feed.")], { text: "yes please", stored: [row(1, "user", "my lunch looks great"), row(2, "assistant", "Shall I post it in Community?")] }); expect([yes.last.content, yes.asked]).toEqual([NOT_POSTED, 2]);
  });
  it("keeps the card and its words when the rest of the answer does not pass the food rules, or is a question", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const rules = { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] };
    const { last } = await turn([step(post), ...Array.from({ length: 4 }, () => final("Your post is on the card. Try wheat bread with pasta tonight."))], { rules, text: "post friday's lunch. what should I eat next?" });
    expect(last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]); expect(last.content.startsWith(`${POST_READY} I couldn’t check`)).toBe(true); expect(last.content).not.toContain("Try wheat bread");
    const other = await turn([step(call("draft_post", { caption: CAPTION, place: "other" })), ...Array.from({ length: 4 }, () => final("Try wheat bread with pasta tonight."))], { rules, text: "post friday's lunch on instagram. what should I eat next?" }); expect(other.last.content.startsWith(`${postReady({ place: "other" })} I couldn’t check`)).toBe(true);
    const asks = await turn([step(post), ...Array.from({ length: 4 }, () => final("Logged!", { actions: [{ kind: "log_meal", date: "2026-09-21", slot: "meal-1", items: [{ name: "Zzyx paste", grams: 40 }] }] }))], { text: "post friday's lunch and log 40 g zzyx paste" });
    expect(asks.last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]); expect(asks.last.content.startsWith(`${POST_READY} `)).toBe(true); expect(asks.last.content).toContain("Zzyx paste");
  });
  it("does not take the next answers for words about the post, and never says that it is out", async () => {
    const row = (seq: number, role: string, content: string, tool_calls: unknown = null) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `post-${user + 1}`, seq, role, content, tool_calls, deflected: false, created_at: "2026-09-21T15:00:00Z" });
    const stored = () => [row(1, "user", "post my lunch"), row(2, "assistant", POST_READY, { blocks: [{ kind: "post_draft", v: 1, id: "card-0", caption: "Lunch", photos: [] }] })];
    for (const [text, said] of [["is my protein up?", "Yes, it is up."], ["I tapped Publish", "Great, your post is live in Community."], ["where is my post?", "It's on the card. Tap Publish."]]) { const { last, asked } = await turn([final(said)], { text, stored: stored() }); expect([last.content, asked], text).toEqual([said, 1]); }
    const once = await turn([final("Yes, it's live in Community."), final("The card says so when it is.")], { text: "did it post?", stored: stored() });
    expect(once.last.content).toBe("The card says so when it is."); expect(once.heard(1)).toContain("only their tap on it publishes it"); expect(once.heard(1)).not.toContain("no card has a post");
    expect((await turn([final("Yes, it's live in Community."), final("It's live!")], { text: "did it post?", stored: stored() })).last.content).toBe(ON_THE_CARD);
  });
  it("tells the model a turn later what it wrote, so that it can change it", async () => {
    const block = { kind: "post_draft", v: 1, id: "card-0", caption: "An older caption", photos: [] };
    const row = (seq: number, role: string, content: string, tool_calls: unknown) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `post-${user + 1}`, seq, role, content, tool_calls, deflected: false, created_at: "2026-09-21T15:00:00Z" });
    const { heard } = await turn([final("Which part?")], { text: "make it shorter", stored: [row(1, "user", "write a post", null), row(2, "assistant", POST_READY, { blocks: [block] })] });
    expect(heard(0)).toContain("[post on a card, for them to publish: An older caption]");
    expect(postDraftLine([{ kind: "photos" }])).toBeNull(); expect(postDraftLine(undefined)).toBeNull();
  });
});
