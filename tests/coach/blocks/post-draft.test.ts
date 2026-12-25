import { afterEach, describe, expect, it, vi } from "vitest";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { photoChoices, postDraftLine } from "@/lib/coach/blocks/post-draft";
import { lookupTool } from "@/lib/coach/registry";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { besidePost, claimsPosted, NOT_POSTED, postReady } from "@/lib/server/coach-turn/post-claim";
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
      "No problem, it's posted.", "Your lunch is posted.", "Not a problem, I posted it.", "Shared!", "I've added it to the Community feed.", "I sent your post to Community.", "Your post is ready on the card.", "I sent it to your sister on WhatsApp.", "It's on Threads now.", "It has been published for you.", "No problem, shared to Community."]) expect(claimsPosted(said, ASK), said).toBe(true);
    for (const said of ["Posted.", "Done, posted!", "I've published it.", "I just posted your lunch.", "Shared to Community!", "Your post is live."]) expect(claimsPosted(said, OTHER), said).toBe(true);
  });
  it("are not found in true answers", () => {
    for (const said of [NOT_POSTED, "I have not posted anything.", "I haven't posted it.", "Nothing is live yet.", "Once it is posted, others can see it.", "You shared it last week.", "Which photo do you want in your post?",
      "I could not write that post.", "Your uploaded photo shows rice.", "I cannot comment on posts of others.", "It's up to you. The dinner photo is brighter.", "Posts in Community are shared with other adults who opted in.",
      "Your weight is up 0.4 kg this week.", "It's up this week.", "The photo is uploaded when you log the meal.", "It is posted once you tap Publish.", "I shared some ideas above.", "I can post nothing myself, and you publish it."]) expect(claimsPosted(said, ASK), said).toBe(false);
    for (const said of ["Yes, it is up.", "Compared with last week, it's up.", "Your weight is up", "I shared some ideas above.", "Published studies say that it helps.", "The numbers are on the card."]) for (const ask of ["is my protein up this week?", "how much protein post-workout?"]) expect(claimsPosted(said, ask), said).toBe(false);
  });
});

describe("the answer to the rest of what they asked", () => {
  const LINE = "Nothing is posted yet.";
  it("stays before the words about the post", () => {
    for (const [asked, said, kept] of [["post friday's lunch. also i had a bad headache for 3 days, what should i do?", "Your post is ready! A headache for three days needs a doctor.", "A headache for three days needs a doctor. "],
      ["post my lunch. is there gluten in soy sauce?", "I posted it. Most soy sauce is made with wheat, so yes.\nEveryone can see it now.", "Most soy sauce is made with wheat, so yes. "], ["post my lunch also i have no rice", "Potatoes work well too\nYour lunch is up now", "Potatoes work well too "], ["post my lunch and how much protein is left today?", "You have 40.5 g protein left today. It's up in Community.", "You have 40.5 g protein left today. "]])
      expect(besidePost(said, asked, LINE), asked).toBe(`${kept}${LINE}`);
  });
  it("is nothing when they asked for the post alone", () => {
    for (const asked of ["post my lunch photo from last friday in community", "yes please", "share my lunch with my friends. thanks!"]) expect(besidePost("Everyone will love this one a lot. I added a line about the rice.", asked, LINE), asked).toBe(LINE);
    for (const said of ["Done!", "All set now!", "I went ahead and put your photo out there.", "He publicado tu almuerzo en la comunidad.", "And it's out there for all to see."]) expect(besidePost(said, "post my lunch. how much protein is left?", LINE), said).toBe(LINE);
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
    expect(last.blocks).toMatchObject([{ kind: "post_draft", place: "other", photos: [{ entryId: UUID(1) }] }]); expect(last.content).toBe("Your post is on the card. Change what you like. Nothing is posted until you tap Share.");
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
    expect((await turn([step(post), final(`It is posted! ${tip}`)], { text })).last.content).toBe(`${tip} ${POST_READY}`);
    expect((await turn([final(`It is posted! ${tip}`), final(`Posted! ${tip}`)], { text })).last.content).toBe(`${tip} ${NOT_POSTED}`);
  });
  it("leaves a true answer about posting alone, and hears a false one after a yes", async () => {
    for (const [text, said] of [["should I post my lunch or my dinner?", "It's up to you. The dinner photo is brighter."], ["who can see what I share in Community?", "Posts in Community are shared with other adults who opted in."], ["how do I upload a photo of my meal?", "The photo is uploaded when you log the meal."]]) {
      const { last, asked } = await turn([final(said)], { text }); expect([last.content, asked], text).toEqual([said, 1]);
    }
    const row = (seq: number, role: string, content: string) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `post-${user + 1}`, seq, role, content, tool_calls: null, deflected: false, created_at: "2026-09-21T15:00:00Z" });
    const yes = await turn([final("No problem, your lunch is shared."), final("It's in the Community feed.")], { text: "yes please", stored: [row(1, "user", "my lunch looks great"), row(2, "assistant", "Shall I post it in Community?")] }); expect([yes.last.content, yes.asked]).toEqual([NOT_POSTED, 2]);
  });
  it("tells the model a turn later what it wrote, so that it can change it", async () => {
    const block = { kind: "post_draft", v: 1, id: "card-0", caption: "An older caption", photos: [] };
    const row = (seq: number, role: string, content: string, tool_calls: unknown) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `post-${user + 1}`, seq, role, content, tool_calls, deflected: false, created_at: "2026-09-21T15:00:00Z" });
    const { heard } = await turn([final("Which part?")], { text: "make it shorter", stored: [row(1, "user", "write a post", null), row(2, "assistant", POST_READY, { blocks: [block] })] });
    expect(heard(0)).toContain("[post on a card, for them to publish: An older caption]");
    expect(postDraftLine([{ kind: "photos" }])).toBeNull(); expect(postDraftLine(undefined)).toBeNull();
  });
});
