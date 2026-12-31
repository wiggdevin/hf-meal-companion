// A routine post can hold a workout or a program that others can start. It holds names only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workoutSize, type SharedWorkout } from "@/lib/social/workout";
import { createMockDb, idParam, req, seedAccount, type MockDb } from "./_harness";

const ANN = "11111111-1111-4111-8111-111111111111", BEN = "22222222-2222-4222-8222-222222222222";
const ANN_PROFILE = "a1000000-0000-4000-8000-000000000001", BEN_PROFILE = "b1000000-0000-4000-8000-000000000001";
const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "", texts: [] as string[], passed: true }));
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.userClient }),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: async ({ text }: { text: string }) => {
    state.texts = [...state.texts, text];
    return { passed: state.passed, spectrumScore: state.passed ? 95 : 10, domainOk: state.passed, visualOk: true, reasonCodes: [] };
  },
}));

import { GET as FEED } from "@/app/api/social/feed/route";
import { GET, PATCH } from "@/app/api/social/posts/[id]/route";
import { POST } from "@/app/api/social/posts/route";
import { EXPORT_TABLES } from "@/lib/server/export-tables";
import { resetRateLimits } from "@/lib/server/ratelimit";

type Posted = { id: string; workout?: SharedWorkout };
const URL_ = "http://localhost/api/social/posts";
const LEGS = { name: "Leg day", days: [{ name: "Leg day", exercises: ["Goblet squat", "Copenhagen plank"] }] };
const STRENGTH = { templateId: "strength-foundation", equipment: "dumbbells", minutes: 35 };
const days = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `CANARY ${i}`, exercises: [`Move ${i}`, "Plank"] }));
async function send(workout: unknown, over: Record<string, unknown> = {}) {
  const res = await POST(req(URL_, "POST", { caption: "Try this with me", tribe: "salty", kind: "routine", workout, ...over }));
  return { status: res.status, ...await res.json() as { post?: Posted; error?: string } };
}
const readAs = async (user: string, id: string) => { state.user = user; return (await (await GET(req(`${URL_}/${id}`), idParam(id))).json() as { post?: Posted }).post; };
const rows = () => state.db!.tables["social.posts"] ?? [];

beforeEach(() => {
  resetRateLimits(); state.user = ANN; state.texts = []; state.passed = true;
  const db = state.db = createMockDb();
  seedAccount(db, { userId: ANN, profileId: ANN_PROFILE, handle: "ann_lifts", displayName: "Ann", birthDate: "1991-04-12" });
  seedAccount(db, { userId: BEN, profileId: BEN_PROFILE, handle: "ben_lifts", displayName: "Ben", birthDate: "1990-06-18" });
});

describe("a workout in a post", () => {
  it("is there for another member, with names only", async () => {
    const { status, post } = await send({ ...LEGS, days: [{ ...LEGS.days[0], name: "Other", weightKg: 80, note: "CANARY_NOTE" }], ownerNote: "CANARY_NOTE" });
    expect(status).toBe(201);
    expect(post!.workout).toEqual(LEGS);
    expect((await readAs(BEN, post!.id))!.workout).toEqual(LEGS);
    expect(JSON.stringify(rows())).not.toMatch(/CANARY_NOTE|weightKg/);
  });

  it.each([
    ["Leg\u200b day", "Leg day"], ["\u202eLeg day", "Leg day"], ["Leg\nday", "Leg day"], ["Leg day\0\ud800", "Leg day"], ["Leg\u200dday", "Legday"],
    ["Leg day \u{1f3cb}\ufe0f\u200d\u2640\ufe0f", "Leg day \u{1f3cb}\ufe0f\u200d\u2640\ufe0f"], ["\u{1f3c3}", "\u{1f3c3}"], ["Beinübung", "Beinübung"],
  ])("takes out what nobody sees: %j", async (typed, name) => {
    const { status, post } = await send({ name: typed, days: [{ name: typed, exercises: [typed, "Plank"] }] });
    expect([status, post!.workout]).toEqual([201, { name, days: [{ name, exercises: [name, "Plank"] }] }]);
  });

  it.each([["\u200b", "Plank"], ["\u2060\u200d", "Plank"], ["\u0301", "Plank"], ["Pla\u200bnk", "Plank"]])(
    "refuses exercises that nobody can read or tell apart: %j", async (...exercises) => {
      expect((await send({ name: "Leg day", days: [{ name: "Leg day", exercises }] })).status).toBe(400);
      expect(rows()).toHaveLength(0);
    });

  it("is checked like the caption, and a refused one saves nothing", async () => {
    await send(LEGS);
    for (const word of ["Try this with me", "Leg day", "Goblet squat", "Copenhagen plank"]) expect(state.texts[0]).toContain(word);
    state.passed = false;
    const before = rows().length;
    expect((await send(LEGS)).status).toBe(422);
    expect(rows()).toHaveLength(before);
  });

  it("stays when the text is changed, and is checked together with the new text", async () => {
    const { post } = await send(LEGS), id = post!.id;
    const patch = async (body: unknown) => (await PATCH(req(`${URL_}/${id}`, "PATCH", body), idParam(id))).status;
    expect(await patch({ caption: "Try this tomorrow", workout: null })).toBe(400);
    expect(await patch({ caption: "Try this tomorrow" })).toBe(200);
    expect((await readAs(BEN, id))!).toMatchObject({ caption: "Try this tomorrow", workout: LEGS });
    expect(state.texts[1]).toContain("Copenhagen plank");
  });

  it("is found by its exercises", async () => {
    await send(LEGS); await send(null, { caption: "Walk more" });
    state.user = BEN;
    const found = async (q: string) => (await (await FEED(req(`http://localhost/api/social/feed?q=${q}`))).json() as { items: { caption: string }[] }).items.map((p) => p.caption);
    expect(await found("copenhagen")).toEqual(["Try this with me"]);
    expect(await found("deadlift")).toEqual([]);
  });

  it("is in the download of all data", () => {
    expect(EXPORT_TABLES.find((t) => t.table === "posts")!.cols.split(", ")).toContain("workout");
  });

  it("is absent on a post without one", async () => {
    const { post } = await send(undefined, { kind: "tip" });
    expect("workout" in post!).toBe(false);
  });

  it.each([
    ["on another type of post", LEGS, { kind: "tip" }],
    ["with an exercise twice", { ...LEGS, days: [{ name: "A", exercises: ["Side plank", " side  PLANK "] }] }, {}],
    ["with more exercises than a routine holds", { ...LEGS, days: [{ name: "A", exercises: Array.from({ length: 13 }, (_, i) => `Move ${i}`) }] }, {}],
    ["without an exercise", { ...LEGS, days: [{ name: "A", exercises: [] }] }, {}],
    ["with an exercise without a name", { ...LEGS, days: [{ name: "A", exercises: [" "] }] }, {}],
    ["with a name that a routine cannot have", { ...LEGS, name: "x".repeat(61) }, {}],
    ["with two days that are not a program", { name: "A", days: days(2) }, {}],
    ["with a program that the app does not have", { name: "A", days: days(3), program: { ...STRENGTH, templateId: "other" } }, {}],
    ["with one day of a program", { name: "A", days: days(1), program: STRENGTH }, {}],
    ["with equipment that the program does not use", { name: "A", days: days(3), program: { ...STRENGTH, templateId: "mobility-recovery" } }, {}],
  ])("is refused %s", async (_, workout, over) => {
    expect((await send(workout, over)).status).toBe(400);
    expect(rows()).toEqual([]);
  });
});

describe("a program in a post", () => {
  it("keeps its exercises, and has the names that the app gives it", async () => {
    const { post } = await send({ name: "CANARY", days: days(3), program: STRENGTH });
    expect((await readAs(BEN, post!.id))!.workout).toEqual({ name: "Strength Foundation", program: STRENGTH,
      days: ["Full Body A", "Full Body B", "Full Body C"].map((name, i) => ({ name, exercises: [`Move ${i}`, "Plank"] })) });
    expect(state.texts.join()).not.toContain("CANARY");
  });

  it("can be one for the gym, and says so", async () => {
    const program = { ...STRENGTH, equipment: "gym" }, { post } = await send({ name: "A", days: days(3), program });
    const { workout } = (await readAs(BEN, post!.id))!;
    expect([workout!.program, workoutSize(workout!)]).toEqual([program, "3 days a week · Gym · 35 min"]);
  });
});
