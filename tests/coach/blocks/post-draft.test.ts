import { afterEach, describe, expect, it, vi } from "vitest";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { claimsPosted, photoChoices, postDraftLine } from "@/lib/coach/blocks/post-draft";
import { lookupTool } from "@/lib/coach/registry";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { emptyCoachPorts, makeFakeDb, runFakeTurn, savedAssistant } from "@/tests/coach/_w4c1_db";

const UUID = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`, FRI = "2026-09-18";
const CAPTION = "Friday lunch, done in ten minutes.", READY = "Your post is on the card. Nothing is posted until you tap Publish.";
const entry = (n: number, over: object = {}) => ({ id: UUID(n), user_id: "u1", local_date: FRI, eaten_at: `${FRI}T18:${String(n).padStart(2, "0")}:00.000Z`,
  deleted_at: null, log_items: [{ seq: 0, food_ref_id: "Chicken breast" }], ...over });
let user = 0;
const db = (entries: ReturnType<typeof entry>[], stored: object[] = [], rules?: object) => makeFakeDb({ skipUndefinedFilter: true, answer: (q) => ({ error: null,
  data: q.table === "log_entries" ? [...entries].sort((a, b) => b.eaten_at.localeCompare(a.eaten_at))
    : q.table === "food_refs" ? [{ id: "Chicken breast", catalog_food_id: null, user_foods: { name: "Chicken breast" } }]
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
    const none = await draft({ from: FRI, to: FRI }); expect(ids(none.block)).toEqual([]); expect(none.data).toHaveProperty("no_photo");
    const words = await draft({}, [entry(1)]); expect(ids(words.block)).toEqual([]); expect(words.data).not.toHaveProperty("no_photo");
  });
  it("takes a caption of 1 to 800 letters", () => {
    const { input } = lookupTool("draft_post")!;
    for (const caption of ["", "  ", "x".repeat(801)]) expect(input.safeParse({ caption }).success).toBe(false);
    expect(input.safeParse({ caption: "x".repeat(800) }).success).toBe(true);
  });
});

describe("words that say it is posted", () => {
  it("are found", () => {
    for (const said of ["I posted it.", "I've posted your lunch photo.", "I have just published it!", "Posted.", "Done. Published in Community.", "Your post is live.", "It's posted.",
      "It has been posted to the community feed.", "Your photo is now up on Community.", "I shared your lunch in Community."]) expect(claimsPosted(said), said).toBe(true);
  });
  it("are not found in other answers", () => {
    for (const said of [READY, "Your post is ready on the card. Tap Publish to share it.", "It isn't posted yet.", "I have not posted anything.", "I haven't posted it.", "Once it is posted, others can see it.", "Your post is live in Community once you tap Publish.",
      "I shared some ideas above.", "Your sugar is up.", "Your weight is up", "Here is a post for Community.", "You posted a photo last week.", "The recipe is published by the USDA."]) expect(claimsPosted(said), said).toBe(false);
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
    return { last: out.messages.at(-1)!, saved: savedAssistant(fake.writes), asked: generate.mock.calls.length, heard };
  };
  it("puts it on a card, keeps it with the message, and publishes nothing", async () => {
    const { last, saved, heard } = await turn([step(post), final("Your post is on the card. Tap Publish to share it.")]);
    expect(last.content).toBe("Your post is on the card. Tap Publish to share it."); expect(last.blocks).toMatchObject([{ kind: "post_draft", caption: CAPTION, photos: [{ entryId: UUID(1) }] }]);
    expect((saved!.tool_calls as { blocks: unknown[] }).blocks).toHaveLength(1); expect(heard(1)).toContain('"published":false');
  });
  it("is for another app when they name one, and says Share there", async () => {
    const other = call("draft_post", { caption: CAPTION, from: FRI, to: FRI, place: "other" });
    const { last } = await turn([step(other), final("I shared it on Instagram."), final("It's posted.")], { text: "post my lunch photo from last friday on instagram" });
    expect(last.blocks).toMatchObject([{ kind: "post_draft", place: "other", photos: [{ entryId: UUID(1) }] }]); expect(last.content).toBe("Your post is on the card. Nothing is posted until you tap Share.");
    expect((await draft({ place: "community" })).block).not.toHaveProperty("place"); expect(postDraftLine([{ kind: "post_draft", v: 1, id: "c", caption: "Hi", photos: [], place: "other" }])).toBe("[post on a card, for them to share: Hi]");
    expect(uiBlockSchema.safeParse({ kind: "post_draft", v: 1, id: "c", caption: "Hi", photos: [], place: "instagram" }).success).toBe(false);
  });
  it("takes the place of the photos it was chosen from, and of nothing else", async () => {
    expect((await turn([step(photos), step(post), final(READY)])).last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]);
    const { last, heard } = await turn([step(call("quick_replies", { options: ["Yes", "No"] }), post), final("Which one?")]);
    expect(last.blocks?.map((b) => b.kind)).toEqual(["quick_replies"]); expect(heard(1)).toContain("the post was not shown");
  });
  it("asks once for a true answer when the model says that it is posted, and then says it itself", async () => {
    const fixed = await turn([step(post), final("I posted it in Community."), final("It is on the card. Tap Publish.")]);
    expect(fixed.heard(2)).toContain("You cannot publish"); expect(fixed.last.content).toBe("It is on the card. Tap Publish.");
    const stubborn = await turn([step(post), final("I posted it in Community."), final("Your post is live.")]);
    expect(stubborn.asked).toBe(3); expect(stubborn.last.content).toBe(READY); expect(stubborn.last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]);
    expect((await turn([final("Posted."), final("Posted.")])).last.content).toContain("I have not posted anything.");
  });
  it("does not take 'I added your photo' for a meal that was not logged", async () => {
    const { last } = await turn([step(post), final("I added your photo."), final("I've logged it for you.")]);
    expect(last.content).toBe(READY); expect(last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]);
  });
  it("keeps the card when the check of the foods takes the answer away", async () => {
    const { last } = await turn([step(post), final("Your wheat bread post is on the card. Tap Publish.")], { rules: { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] } });
    expect(last.content).toBe(READY); expect(last.blocks?.map((b) => b.kind)).toEqual(["post_draft"]);
  });
  it("tells the model a turn later what it wrote, so that it can change it", async () => {
    const block = { kind: "post_draft", v: 1, id: "card-0", caption: "An older caption", photos: [] };
    const row = (seq: number, role: string, content: string, tool_calls: unknown) => ({ id: UUID(700 + seq), thread_id: UUID(800), user_id: `post-${user + 1}`, seq, role, content, tool_calls, deflected: false, created_at: "2026-09-21T15:00:00Z" });
    const { heard } = await turn([final("Which part?")], { text: "make it shorter", stored: [row(1, "user", "write a post", null), row(2, "assistant", READY, { blocks: [block] })] });
    expect(heard(0)).toContain("[post on a card, for them to publish: An older caption]");
    expect(postDraftLine([{ kind: "photos" }])).toBeNull(); expect(postDraftLine(undefined)).toBeNull();
  });
});
