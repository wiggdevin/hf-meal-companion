import "./local-only";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { adminClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { pointRequestClientAtBranch, sessionCookieFor } from "../log/fixtures";
import { GET, POST } from "@/app/api/prototype/shares/route";
import { createSession, getSession } from "@/lib/server/training-sessions";
import { listPrototypeRoutines, savePrototypeRoutine } from "@/lib/server/prototype-routines";
import { savePrototypeTrack } from "@/lib/server/prototype-tracks";
import { readSharedActivity } from "@/lib/server/prototype-shares";
import { requireAdultSocialUser } from "@/lib/server/social-auth";
import { exampleTrack } from "@/lib/training/track";
import { shareFeedSchema, shareCardResponseSchema, sharePreviewResponseSchema, type ShareDraft } from "@/lib/training/shares";

// CI uses a different disposable loopback port. Keep the actual account, age, block and storage checks.
vi.mock("@/lib/server/prototype-demo", () => ({ requireDemo: () => {} }));
vi.mock("server-only", () => ({}));

const url = "http://localhost/api/prototype/shares";
const created: string[] = [];
const ok = <T>({ data, error }: { data: T; error: unknown }) => { if (error) throw error; return data; };

async function actor() {
  const admin = adminClient();
  const email = randomUUID() + "@example.test";
  const password = randomUUID();
  const { data: { user }, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  if (!user) throw new Error("Could not create fixture");
  const id = user.id;
  created.push(id);
  const client = await userClient({ id, email, password });
  const profile = randomUUID();
  const handle = "demo_" + id.slice(0, 8);
  ok(await client.from("social_accounts").insert({ user_id: id, public_profile_id: profile,
    adult_verified: true, adult_birth_date: "1990-01-01", tribe: "sweet", social_opted_in: true }));
  ok(await admin.schema("social").from("profiles").insert({ public_profile_id: profile, user_id: id,
    handle, display_name: handle, is_active: true, is_adult: true }));
  const headers = { cookie: await sessionCookieFor(client), "x-smc-account": id };
  return { id, client, profile, handle, headers };
}

type Actor = Awaited<ReturnType<typeof actor>>;
const get = (a: Actor, id?: string) => GET(new Request(url + (id ? "?id=" + id : ""), { headers: a.headers }));
const post = (a: Actor, body: unknown) => POST(new Request(url, {
  method: "POST", body: JSON.stringify(body), headers: a.headers,
}));
async function body(res: Response) {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  const data = await res.json();
  expect(res.status, data.error).toBe(200);
  return data;
}
const feed = async (a: Actor) => shareFeedSchema.parse(await body(await get(a)));
const manage = async (a: Actor) => body(await GET(new Request(url + "?manage=1", { headers: a.headers })));
const direct = async (a: Actor, id: string) => shareCardResponseSchema.parse(await body(await get(a, id))).card;
const coachRead = async (a: Actor, id: string) =>
  readSharedActivity(await requireAdultSocialUser(new Request(url, { headers: a.headers })), id);

describe.skipIf(!HAS_BRANCH || process.env.CRAFT_PROTOTYPE_DB !== "1")("Craft sharing with real accounts", () => {
  let owner: Actor, viewer: Actor, other: Actor;
  beforeAll(async () => {
    pointRequestClientAtBranch();
    [owner, viewer, other] = await Promise.all([actor(), actor(), actor()]);
  });
  afterAll(async () => {
    for (const id of created) {
      const { error } = await adminClient().auth.admin.deleteUser(id);
      if (error) throw error;
    }
  });

  async function publish(draft: ShareDraft) {
    const { revision, preview } = sharePreviewResponseSchema.parse(await body(await post(owner, { action: "preview", draft })));
    const requestId = randomUUID();
    const action = { action: "share", draft, revision, requestId };
    expect((await post(owner, { ...action, revision: "0".repeat(64) })).status).toBe(409);
    expect((await feed(viewer)).cards.some(c => c.id === requestId)).toBe(false);
    const { card } = shareCardResponseSchema.parse(await body(await post(owner, action)));
    expect(card).toMatchObject({ ...preview, mine: true });
    expect((await body(await post(owner, action))).card.id).toBe(card.id);
    return { card, action };
  }

  it("keeps notes and the title private, copies a lift independently, and revokes feed, direct and coach reads", async () => {
    const id = randomUUID(), setId = randomUUID(), canary = "private canary";
    await createSession(owner.client, owner.id, { id, kind: "lift", origin: "web", tz: "UTC",
      startedAt: "2026-12-11T09:00:00Z", title: canary }, [
      { type: "set_add", opId: randomUUID(), at: "2026-12-11T09:01:00Z", setId, exercise: "Row" },
      { type: "set_complete", opId: randomUUID(), at: "2026-12-11T09:02:00Z", setId, baseRev: 1,
        actual: { reps: 8, load: 20, unit: "kg" } },
      { type: "finish", opId: randomUUID(), at: "2026-12-11T09:20:00Z", baseRev: 1, details: { notes: canary } },
    ], new Date("2026-12-11T10:00:00Z"));
    const { card, action } = await publish({ kind: "lift", id, viewer: viewer.handle });
    expect(card.exercises).toEqual(["Row"]);
    const received = await direct(viewer, card.id);
    expect(received.mine).toBe(false);
    expect(JSON.stringify(await feed(viewer))).not.toContain(canary);
    expect(await coachRead(viewer, card.id)).toEqual(received);
    expect((await feed(other)).cards).toEqual([]);
    expect(await manage(other)).toEqual({ owned: [] });
    expect(await manage(viewer)).toEqual({ owned: [] });
    expect(await manage(owner)).toEqual({ owned: [card.id] });
    expect((await get(other, card.id)).status).toBe(404);
    await expect(coachRead(other, card.id)).rejects.toMatchObject({ status: 404 });
    expect((await post(other, { action: "revoke", id: card.id })).status).toBe(404);
    for (const verb of ["kudos", "copy"]) {
      for (let i = 0; i < 2; i++) await body(await post(viewer, { action: verb, id: card.id }));
    }
    expect(await direct(owner, card.id)).toMatchObject({ kudos: true, copied: true });
    const copies = await listPrototypeRoutines(viewer.client, viewer.id);
    expect(copies).toHaveLength(1);
    await savePrototypeRoutine(viewer.client, viewer.id, {
      id: copies[0].id, baseRev: 1, name: "Changed", exercises: ["Squat"],
    });
    const original = await getSession(owner.client, owner.id, id);
    expect(original.sets[0].exercise).toBe("Row");
    expect(original.details.notes).toBe(canary);
    expect((await direct(owner, card.id)).exercises).toEqual(["Row"]);
    await body(await post(owner, { action: "revoke", id: card.id }));
    expect(await manage(owner)).toEqual({ owned: [] });
    expect((await feed(viewer)).cards).toEqual([]);
    expect((await get(viewer, card.id)).status).toBe(404);
    await expect(coachRead(viewer, card.id)).rejects.toMatchObject({ status: 404 });
    expect((await post(owner, action)).status).toBe(409);
    expect((await listPrototypeRoutines(viewer.client, viewer.id))[0].exercises).toEqual(["Squat"]);
  });

  it("sends only relative geometry, hides short routes, blocks in either direction and honors opt-out", async () => {
    const sample = exampleTrack();
    for (const short of [true, false]) {
      const track = { ...sample, id: randomUUID(), segments: sample.segments.map(s => short ? s.slice(0, 5) : s) };
      const saved = await savePrototypeTrack(owner.client, owner.id, track);
      const { card } = await publish({ kind: "track", id: saved.workoutId, viewer: viewer.handle });
      const visible = await direct(viewer, card.id);
      expect(visible.segments.length === 0).toBe(short);
      expect(JSON.stringify(visible)).not.toContain(track.start);
      if (short) continue;
      const db = adminClient();
      for (const [a, b] of [[viewer, owner], [owner, viewer]]) {
        const blocks = db.schema("social").from("blocks");
        ok(await blocks.insert({ blocker_profile_id: a.profile, blocked_profile_id: b.profile }));
        expect((await get(viewer, card.id)).status).toBe(404);
        expect((await feed(viewer)).cards).toEqual([]);
        expect((await manage(owner)).owned).toContain(card.id);
        ok(await blocks.delete().eq("blocker_profile_id", a.profile));
      }
      const profiles = db.schema("social").from("profiles");
      ok(await profiles.update({ handle: viewer.handle + "_new" }).eq("user_id", viewer.id));
      expect((await feed(owner)).cards).toEqual([]);
      expect((await manage(owner)).owned).toContain(card.id);
      ok(await profiles.update({ handle: viewer.handle }).eq("user_id", viewer.id));
      ok(await db.from("social_accounts").update({ social_opted_in: false }).eq("user_id", owner.id));
      expect((await get(viewer, card.id)).status).toBe(404);
      expect((await get(owner)).status).toBe(403);
      expect((await manage(owner)).owned).toContain(card.id);
      await body(await post(owner, { action: "revoke", id: card.id }));
    }
  });
});
