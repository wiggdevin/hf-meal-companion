import { afterEach, describe, expect, it, vi } from "vitest";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { emptyCoachPorts, makeFakeDb, runFakeTurn, savedAssistant, type FakeDbOptions } from "@/tests/coach/_w4c1_db";

const UUID = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`, FRI = "2026-09-18", NONE = "No meal was logged with a photo on these days.";
type Entry = { id: string; user_id: string; local_date: string; eaten_at: string; deleted_at: string | null; log_items: { seq: number; food_ref_id: string }[] };
const entry = (n: number, over: Partial<Entry> = {}, ...foods: string[]): Entry => ({ id: UUID(n), user_id: "u1", local_date: FRI, eaten_at: `${FRI}T18:${String(n).padStart(2, "0")}:00.000Z`, deleted_at: null, log_items: foods.map((f, seq) => ({ seq, food_ref_id: f })), ...over });
const LONG = "Bread ".repeat(30).trim(), EMOJI = `${"x".repeat(159)}🍲`, FOODS = ["Chicken breast", "White rice", "Broccoli", "Olive oil", LONG, EMOJI].map((name) => ({ id: name, catalog_food_id: null, user_foods: { name } }));
const db = (entries: Entry[], over: FakeDbOptions = {}) => makeFakeDb({ skipUndefinedFilter: true, answer: (q) => ({ error: over.readErrors?.[q.table] ?? null,
  data: q.table === "log_entries" ? [...entries].sort((a, b) => b.eaten_at.localeCompare(a.eaten_at)) : q.table === "food_refs" ? FOODS : [] }) });
const show = (from: string, to: string, fake = db([]), tz = "America/Denver") => runDirectBlockTool("show_photos", { from, to }, { admin: fake.client, userId: "u1", date: "2026-09-21", tz, context: null, profile: {} as never, newId: () => "card-1" });
const titles = (block: unknown) => (block as { photos: { title: string }[] } | null)?.photos.map((p) => p.title);
afterEach(() => { vi.restoreAllMocks(); });

describe("the photos of some days", () => {
  it("names the meals of the account that have a photo, with the clock of the person", async () => {
    const fake = db([entry(1, {}, "Chicken breast"), entry(2, {}, "Chicken breast", "White rice"), entry(3, {}, "Chicken breast", "White rice", "Broccoli", "Olive oil"), entry(4),
      entry(5, { user_id: "u2" }, "Broccoli"), entry(6, { deleted_at: "2026-09-19T00:00:00Z" }, "Broccoli"), entry(7, { local_date: "2026-09-17" }, "Broccoli")]);
    const { block, data } = await show(FRI, FRI, fake);
    expect(block).toEqual({ kind: "photos", v: 1, id: "card-1", photos: [[1, "Chicken breast"], [2, "Chicken breast, White rice"], [3, "Chicken breast, White rice and 2 more"], [4, "Meal"]].map(([n, title]) => ({ entryId: UUID(Number(n)), date: FRI, at: `12:0${n}`, title })) });
    expect(data).toMatchObject({ ok: true, block: "photos", photos: [{ date: FRI, at: "12:01", title: "Chicken breast" }, {}, {}, {}] }); expect(JSON.stringify(data)).not.toContain(UUID(1));
    const read = fake.queries.find((q) => q.table === "log_entries")!; expect(read.columns).toContain("media_objects!inner(");
    expect(read.equals).toEqual({ user_id: "u1", "media_objects.user_id": "u1", "media_objects.kind": "image" }); expect(read.is).toEqual({ deleted_at: null, "media_objects.deleted_at": null }); expect(read.orders).toEqual([{ column: "eaten_at", ascending: false }]);
  });
  it("keeps the newest 24, oldest first, and says that there are more", async () => {
    const many = Array.from({ length: 30 }, (_, i) => entry(i + 10, {}, "Broccoli")), { block, data } = await show("2026-09-01", FRI, db(many)), ids = (block as unknown as { photos: { entryId: string }[] }).photos.map((p) => p.entryId);
    expect(ids).toEqual(many.slice(6).map((e) => e.id)); expect(data).toHaveProperty("older_left_out", true); expect((await show(FRI, FRI, db(many.slice(6)))).data).not.toHaveProperty("older_left_out");
  });
  it("shows the photos when the names of the foods cannot be read, and says it when there is no photo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(titles((await show(FRI, FRI, db([entry(1, {}, "Chicken breast")], { readErrors: { food_refs: { message: "down" } } }))).block)).toEqual(["Meal"]);
    expect(titles((await show(FRI, FRI, db([entry(1, {}, "Chicken breast", "gone", "gone too"), entry(2, {}, LONG)]))).block)).toEqual(["Chicken breast and 2 more", LONG.slice(0, 160)]);
    expect(titles((await show(FRI, FRI, db([entry(1, {}, EMOJI)]))).block)).toEqual(["x".repeat(159)]);
    expect(await show(FRI, FRI)).toEqual({ block: null, data: { available: false, message: NONE } });
  });
  it("refuses days that are no days, and never says that there is none when the read failed", async () => {
    for (const [from, to] of [["2026-02-30", FRI], [FRI, "2026-09-17"], ["2026-08-01", FRI]]) await expect(show(from, to), from).rejects.toThrow("Ask for 1 to 31 days");
    await expect(show(FRI, FRI, db([entry(1)], { readErrors: { log_entries: { message: "down" } } }))).rejects.toMatchObject({ message: "down" });
  });
});

describe("a turn that asks for photos", () => {
  const turn = async (steps: object[], entries = [entry(1, {}, "Chicken breast")]) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    const generate = vi.fn(), fake = db(entries); for (const step of steps) generate.mockResolvedValueOnce(step);
    const out = await runFakeTurn(fake.client, "u1", { threadId: null, messageId: UUID(900), text: "show my photos from last friday", now: "2026-09-21T10:00:00-06:00", tz: "America/Denver" } as never, { generate: generate as never, ports: emptyCoachPorts as never, now: () => 0 });
    vi.unstubAllEnvs(); return { out, fake, second: (generate.mock.calls[1]?.[0]?.payload?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("\n") };
  };
  const ask = { kind: "tool", calls: [{ name: "show_photos", args: { from: FRI, to: FRI } }] }, final = { kind: "final", text: "Here are your photos from Friday." };
  it("shows them in the chat and keeps them with the message", async () => {
    const { out, fake } = await turn([ask, final]), last = out.messages.at(-1)!;
    expect(last.content).toBe("Here are your photos from Friday."); expect(titles(last.blocks?.[0])).toEqual(["Chicken breast"]); expect((savedAssistant(fake.writes)!.tool_calls as { blocks: unknown[] }).blocks).toHaveLength(1);
  });
  it("lets the model ask again for fewer days", async () => {
    const { out, second } = await turn([{ kind: "tool", calls: [{ name: "show_photos", args: { from: "2026-01-01", to: FRI } }] }, ask, final]);
    expect(second).toContain("Ask for 1 to 31 days"); expect(titles(out.messages.at(-1)!.blocks?.[0])).toEqual(["Chicken breast"]);
  });
  it("tells the model when another card holds the place", async () => {
    const { out, second } = await turn([{ kind: "tool", calls: [{ name: "quick_replies", args: { options: ["Yes", "No"] } }, ...ask.calls] }, final]);
    expect(out.messages.at(-1)!.blocks?.map((b) => b.kind)).toEqual(["quick_replies"]); expect(second).toContain("the photos were not shown");
  });
});
