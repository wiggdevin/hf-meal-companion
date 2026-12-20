import "./local-only";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { adminClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { pointRequestClientAtBranch, sessionCookieFor } from "../log/fixtures";
import { GET, POST } from "@/app/api/training/shares/route";
import { createSession, getSession } from "@/lib/server/training-sessions";
import { saveWorkoutTrack } from "@/lib/server/workout-tracks";
import { readSharedActivity } from "@/lib/server/activity-shares";
import { requireAdultSocialUser } from "@/lib/server/social-auth";
import { shareFeedSchema, shareCardResponseSchema, sharePreviewResponseSchema, type ShareDraft } from "@/lib/training/shares";
import { authReq } from "./_admin-helpers";

vi.mock("server-only", () => ({}));
const PATH = "/api/training/shares";
const created: string[] = [];
const ok = <T>({ data, error }: { data: T; error: unknown }) => { if (error) throw error; return data; };
const db = () => adminClient();

async function actor() {
  const [email, password, profile] = [randomUUID() + "@example.test", randomUUID(), randomUUID()];
  const { data: { user }, error } = await db().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !user) throw error ?? new Error("Could not create fixture");
  created.push(user.id);
  const client = await userClient({ id: user.id, email, password });
  const handle = "user_" + user.id.slice(0, 8);
  ok(await client.from("social_accounts").insert({
    user_id: user.id, public_profile_id: profile, adult_verified: true,
    adult_birth_date: "1990-01-01", tribe: "sweet", social_opted_in: true,
  }));
  ok(await db().schema("social").from("profiles").insert({
    public_profile_id: profile, user_id: user.id, handle, display_name: handle, is_active: true, is_adult: true,
  }));
  return { id: user.id, client, profile, handle, cookie: await sessionCookieFor(client) };
}
type Actor = Awaited<ReturnType<typeof actor>>;
const get = (a: Actor, id?: string) => GET(authReq(a, PATH + (id ? `?id=${id}` : "")));
const post = (a: Actor, body: unknown) => POST(authReq(a, PATH, { method: "POST", body }));
const jsonOk = async (res: Response) => {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  const data = await res.json();
  expect(res.status, data.error).toBe(200);
  return data;
};
const feed = async (a: Actor) => shareFeedSchema.parse(await jsonOk(await get(a)));
const manage = async (a: Actor) => jsonOk(await GET(authReq(a, `${PATH}?manage=1`)));
const direct = async (a: Actor, id: string) => shareCardResponseSchema.parse(await jsonOk(await get(a, id))).card;
const serverRead = async (a: Actor, id: string) => readSharedActivity(await requireAdultSocialUser(authReq(a, PATH)), id);
async function seedLift(a: Actor, title: string, day: string, exercise: string, reps: number, load: number, notes?: string) {
  const [id, setId] = [randomUUID(), randomUUID()];
  await createSession(a.client, a.id, { id, kind: "lift", origin: "web", tz: "UTC", startedAt: `${day}T09:00:00Z`, title }, [
    { type: "set_add", opId: randomUUID(), at: `${day}T09:01:00Z`, setId, exercise },
    { type: "set_complete", opId: randomUUID(), at: `${day}T09:02:00Z`, setId, baseRev: 1, actual: { reps, load, unit: "kg" } },
    { type: "finish", opId: randomUUID(), at: `${day}T09:20:00Z`, baseRev: 1, ...(notes ? { details: { notes } } : {}) },
  ], new Date(`${day}T10:00:00Z`));
  return id;
}
function sampleTrack(short: boolean) {
  const at = (i: number) => new Date(Date.UTC(2026, 11, 12, 16, 0, 8 * i)).toISOString();
  const pts = Array.from({ length: 121 }, (_, i) => ({
    lat: Number((0.003 * Math.sin(i / 10)).toFixed(6)), lon: i * 0.00019, at: at(i),
  }));
  return {
    version: 1 as const, source: "recorder" as const, id: randomUUID(), sport: "run" as const,
    start: at(0), end: at(121), tz: "UTC", segments: [pts.slice(0, 55), pts.slice(65)].map((s) => (short ? s.slice(0, 5) : s)),
  };
}

describe.skipIf(!HAS_BRANCH)("Activity sharing tenancy and Gate 07a isolation with real accounts", () => {
  let owner: Actor;
  let viewer: Actor;
  let other: Actor;
  let [hasRoutines, hasTracks] = [false, false];

  beforeAll(async () => {
    pointRequestClientAtBranch();
    [owner, viewer, other] = await Promise.all([actor(), actor(), actor()]);
    const [rProbe, tProbe] = await Promise.all([
      db().from("training_routines").select("id").limit(1),
      db().from("workout_tracks").select("workout_id").limit(1),
    ]);
    [hasRoutines, hasTracks] = [!rProbe.error, !tProbe.error];
  });
  afterAll(async () => {
    for (const id of created) {
      const { error } = await db().auth.admin.deleteUser(id);
      if (error) throw error;
    }
  });
  async function publish(draft: ShareDraft) {
    const { revision, preview } = sharePreviewResponseSchema.parse(await jsonOk(await post(owner, { action: "preview", draft })));
    const requestId = randomUUID();
    const action = { action: "share", draft, revision, requestId };
    expect((await post(owner, { ...action, revision: "0".repeat(64) })).status).toBe(409);
    expect((await feed(viewer)).cards.some((c) => c.id === requestId)).toBe(false);
    const { card } = shareCardResponseSchema.parse(await jsonOk(await post(owner, action)));
    expect(card).toMatchObject({ ...preview, mine: true });
    expect((await jsonOk(await post(owner, action))).card.id).toBe(card.id);
    return { card, action };
  }

  it("keeps notes and the title private, copies a lift independently, and revokes feed and direct reads", async () => {
    const canary = "private canary";
    const id = await seedLift(owner, canary, "2026-12-11", "Row", 8, 20, canary);
    const { card, action } = await publish({ kind: "lift", id, viewer: viewer.handle });
    expect(card.exercises).toEqual(["Row"]);
    const received = await direct(viewer, card.id);
    expect(received.mine).toBe(false);
    expect(JSON.stringify(await feed(viewer))).not.toContain(canary);
    expect(await serverRead(viewer, card.id)).toEqual(received);
    expect((await feed(other)).cards).toEqual([]);
    expect(await manage(other)).toEqual({ owned: [] });
    expect(await manage(viewer)).toEqual({ owned: [] });
    expect(await manage(owner)).toEqual({ owned: [card.id] });
    expect((await get(other, card.id)).status).toBe(404);
    await expect(serverRead(other, card.id)).rejects.toMatchObject({ status: 404 });
    expect((await post(other, { action: "revoke", id: card.id })).status).toBe(404);
    for (let i = 0; i < 2; i++) await jsonOk(await post(viewer, { action: "kudos", id: card.id }));
    if (hasRoutines) {
      for (let i = 0; i < 2; i++) await jsonOk(await post(viewer, { action: "copy", id: card.id }));
      expect(await direct(owner, card.id)).toMatchObject({ kudos: true, copied: true });
      const copies = ok(await viewer.client.from("training_routines").select("id, exercises, rev").eq("user_id", viewer.id)) ?? [];
      expect(copies).toHaveLength(1);
      ok(await viewer.client.from("training_routines").update({ name: "Changed", exercises: ["Squat"], rev: 2 })
        .eq("user_id", viewer.id).eq("id", copies[0].id));
      const original = await getSession(owner.client, owner.id, id);
      expect(original.sets[0].exercise).toBe("Row");
      expect(original.details.notes).toBe(canary);
      expect((await direct(owner, card.id)).exercises).toEqual(["Row"]);
    }
    await jsonOk(await post(owner, { action: "revoke", id: card.id }));
    expect(await manage(owner)).toEqual({ owned: [] });
    expect((await feed(viewer)).cards).toEqual([]);
    expect((await get(viewer, card.id)).status).toBe(404);
    await expect(serverRead(viewer, card.id)).rejects.toMatchObject({ status: 404 });
    expect((await post(owner, action)).status).toBe(409);
    if (hasRoutines) {
      const after = ok(await viewer.client.from("training_routines").select("exercises").eq("user_id", viewer.id)) ?? [];
      expect(after[0].exercises).toEqual(["Squat"]);
    }
  });

  it("enforces mutual blocks, handle changes, opt-out, suspension, and relative route geometry", async () => {
    const id = await seedLift(owner, "Block test lift", "2026-12-12", "Squat", 5, 60);
    const { card } = await publish({ kind: "lift", id, viewer: viewer.handle });
    const blocks = db().schema("social").from("blocks");
    for (const [blocker, blocked] of [[viewer, owner], [owner, viewer]]) {
      ok(await blocks.insert({ blocker_profile_id: blocker.profile, blocked_profile_id: blocked.profile }));
      expect((await get(viewer, card.id)).status).toBe(404);
      expect((await feed(viewer)).cards).toEqual([]);
      expect((await manage(owner)).owned).toContain(card.id);
      ok(await blocks.delete().eq("blocker_profile_id", blocker.profile));
    }
    const profiles = db().schema("social").from("profiles");
    ok(await profiles.update({ handle: viewer.handle + "_new" }).eq("user_id", viewer.id));
    expect((await feed(owner)).cards).toEqual([]);
    expect((await manage(owner)).owned).toContain(card.id);
    ok(await profiles.update({ handle: viewer.handle }).eq("user_id", viewer.id));
    for (const [table, patch, reset] of [
      [profiles, { is_active: false }, { is_active: true }],
      [db().from("social_accounts"), { social_opted_in: false }, { social_opted_in: true }],
    ] as const) {
      ok(await table.update(patch).eq("user_id", owner.id));
      expect((await get(viewer, card.id)).status).toBe(404);
      expect((await get(owner)).status).toBe(403);
      expect((await manage(owner)).owned).toContain(card.id);
      if ("social_opted_in" in patch) await jsonOk(await post(owner, { action: "revoke", id: card.id }));
      ok(await table.update(reset).eq("user_id", owner.id));
    }
    if (hasTracks) {
      for (const short of [true, false]) {
        const track = sampleTrack(short);
        const saved = await saveWorkoutTrack(owner.client, owner.id, track);
        const { card: trackCard } = await publish({ kind: "track", id: saved.workoutId, viewer: viewer.handle });
        const visible = await direct(viewer, trackCard.id);
        expect(visible.segments.length === 0).toBe(short);
        expect(JSON.stringify(visible)).not.toContain(track.start);
        await jsonOk(await post(owner, { action: "revoke", id: trackCard.id }));
      }
    }
  });
});
