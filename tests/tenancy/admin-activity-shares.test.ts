import "./local-only";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { adminClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { pointRequestClientAtBranch, sessionCookieFor } from "../log/fixtures";
import { GET, POST } from "@/app/api/training/shares/route";
import { createSession, getSession } from "@/lib/server/training-sessions";
import { readSharedActivity } from "@/lib/server/activity-shares";
import { requireAdultSocialUser } from "@/lib/server/social-auth";
import { shareFeedSchema, shareCardResponseSchema, sharePreviewResponseSchema, type ShareDraft } from "@/lib/training/shares";

vi.mock("server-only", () => ({}));

const url = "http://localhost/api/training/shares";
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
  const handle = "user_" + id.slice(0, 8);
  ok(await client.from("social_accounts").insert({
    user_id: id,
    public_profile_id: profile,
    adult_verified: true,
    adult_birth_date: "1990-01-01",
    tribe: "sweet",
    social_opted_in: true,
  }));
  ok(await admin.schema("social").from("profiles").insert({
    public_profile_id: profile,
    user_id: id,
    handle,
    display_name: handle,
    is_active: true,
    is_adult: true,
  }));
  const headers = { cookie: await sessionCookieFor(client), "x-smc-account": id };
  return { id, client, profile, handle, headers };
}

type Actor = Awaited<ReturnType<typeof actor>>;
const get = (a: Actor, id?: string) => GET(new Request(url + (id ? "?id=" + id : ""), { headers: a.headers }));
const post = (a: Actor, body: unknown) => POST(new Request(url, {
  method: "POST",
  body: JSON.stringify(body),
  headers: a.headers,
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
const serverRead = async (a: Actor, id: string) =>
  readSharedActivity(await requireAdultSocialUser(new Request(url, { headers: a.headers })), id);

function sampleTrack(short: boolean) {
  const at = (i: number) => new Date(Date.UTC(2026, 11, 12, 16, 0, 8 * i)).toISOString();
  const points = Array.from({ length: 121 }, (_, i) => ({
    lat: Number((0.003 * Math.sin(i / 10)).toFixed(6)),
    lon: i * 0.00019,
    at: at(i),
  }));
  const segments = [points.slice(0, 55), points.slice(65)].map((s) => (short ? s.slice(0, 5) : s));
  return {
    version: 1 as const,
    source: "recorder" as const,
    id: randomUUID(),
    sport: "run" as const,
    start: at(0),
    end: at(121),
    tz: "UTC",
    segments,
  };
}

describe.skipIf(!HAS_BRANCH)("Activity sharing tenancy and Gate 07a isolation with real accounts", () => {
  let owner: Actor;
  let viewer: Actor;
  let other: Actor;
  let hasRoutines = false;
  let hasTracks = false;

  beforeAll(async () => {
    pointRequestClientAtBranch();
    [owner, viewer, other] = await Promise.all([actor(), actor(), actor()]);
    const db = adminClient();
    const [rProbe, tProbe] = await Promise.all([
      db.from("training_routines").select("id").limit(1),
      db.from("workout_tracks").select("workout_id").limit(1),
    ]);
    hasRoutines = !rProbe.error;
    hasTracks = !tProbe.error;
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
    expect((await feed(viewer)).cards.some((c) => c.id === requestId)).toBe(false);
    const { card } = shareCardResponseSchema.parse(await body(await post(owner, action)));
    expect(card).toMatchObject({ ...preview, mine: true });
    expect((await body(await post(owner, action))).card.id).toBe(card.id);
    return { card, action };
  }

  it("keeps notes and the title private, copies a lift independently, and revokes feed and direct reads", async () => {
    const id = randomUUID();
    const setId = randomUUID();
    const canary = "private canary";
    await createSession(owner.client, owner.id, {
      id, kind: "lift", origin: "web", tz: "UTC",
      startedAt: "2026-12-11T09:00:00Z", title: canary,
    }, [
      { type: "set_add", opId: randomUUID(), at: "2026-12-11T09:01:00Z", setId, exercise: "Row" },
      {
        type: "set_complete", opId: randomUUID(), at: "2026-12-11T09:02:00Z", setId, baseRev: 1,
        actual: { reps: 8, load: 20, unit: "kg" },
      },
      { type: "finish", opId: randomUUID(), at: "2026-12-11T09:20:00Z", baseRev: 1, details: { notes: canary } },
    ], new Date("2026-12-11T10:00:00Z"));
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

    for (let i = 0; i < 2; i++) await body(await post(viewer, { action: "kudos", id: card.id }));
    if (hasRoutines) {
      for (let i = 0; i < 2; i++) await body(await post(viewer, { action: "copy", id: card.id }));
      expect(await direct(owner, card.id)).toMatchObject({ kudos: true, copied: true });
      const copies = ok(await viewer.client.from("training_routines").select("id, exercises, rev").eq("user_id", viewer.id)) ?? [];
      expect(copies).toHaveLength(1);
      ok(await viewer.client.from("training_routines").update({
        name: "Changed", exercises: ["Squat"], rev: 2,
      }).eq("user_id", viewer.id).eq("id", copies[0].id));
      const original = await getSession(owner.client, owner.id, id);
      expect(original.sets[0].exercise).toBe("Row");
      expect(original.details.notes).toBe(canary);
      expect((await direct(owner, card.id)).exercises).toEqual(["Row"]);
    }

    await body(await post(owner, { action: "revoke", id: card.id }));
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
    const db = adminClient();
    const id = randomUUID();
    const setId = randomUUID();
    await createSession(owner.client, owner.id, {
      id, kind: "lift", origin: "web", tz: "UTC",
      startedAt: "2026-12-12T09:00:00Z", title: "Block test lift",
    }, [
      { type: "set_add", opId: randomUUID(), at: "2026-12-12T09:01:00Z", setId, exercise: "Squat" },
      {
        type: "set_complete", opId: randomUUID(), at: "2026-12-12T09:02:00Z", setId, baseRev: 1,
        actual: { reps: 5, load: 60, unit: "kg" },
      },
      { type: "finish", opId: randomUUID(), at: "2026-12-12T09:20:00Z", baseRev: 1 },
    ], new Date("2026-12-12T10:00:00Z"));

    const { card } = await publish({ kind: "lift", id, viewer: viewer.handle });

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

    ok(await profiles.update({ is_active: false }).eq("user_id", owner.id));
    expect((await get(viewer, card.id)).status).toBe(404);
    expect((await get(owner)).status).toBe(403);
    expect((await manage(owner)).owned).toContain(card.id);
    ok(await profiles.update({ is_active: true }).eq("user_id", owner.id));

    ok(await db.from("social_accounts").update({ social_opted_in: false }).eq("user_id", owner.id));
    expect((await get(viewer, card.id)).status).toBe(404);
    expect((await get(owner)).status).toBe(403);
    expect((await manage(owner)).owned).toContain(card.id);
    await body(await post(owner, { action: "revoke", id: card.id }));
    ok(await db.from("social_accounts").update({ social_opted_in: true }).eq("user_id", owner.id));

    if (hasTracks) {
      for (const short of [true, false]) {
        const track = sampleTrack(short);
        const workoutId = randomUUID();
        ok(await db.from("health_workouts").insert({
          id: workoutId,
          user_id: owner.id,
          source_id: null,
          modality: "endurance",
          start_time: track.start,
          end_time: track.end,
          tz: track.tz,
        }));
        ok(await db.from("workout_tracks").insert({
          user_id: owner.id,
          workout_id: workoutId,
          source: track.source,
          id: track.id,
          start_time: track.start,
          track,
        }));
        const { card: trackCard } = await publish({ kind: "track", id: workoutId, viewer: viewer.handle });
        const visible = await direct(viewer, trackCard.id);
        expect(visible.segments.length === 0).toBe(short);
        expect(JSON.stringify(visible)).not.toContain(track.start);
        await body(await post(owner, { action: "revoke", id: trackCard.id }));
      }
    }
  });
});
