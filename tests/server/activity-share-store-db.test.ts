import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  listShares, ownedShareIds, reactToShare, readShare, revokeShare, saveShare, type ShareRow,
} from "@/lib/server/activity-share-store";
import type { SharePreview } from "@/lib/training/shares";
import { anonClient, createTestUsers, HAS_BRANCH, type TestUser, userClient } from "../helpers/supabase";
import { expectHttpError } from "./_helpers";

type RoutineRow = { id: string; name: string; exercises: string[]; rev: number };
type ShareInput = Omit<ShareRow, "kudos" | "copied">;
const USER_C_CREDS = { email: "p0-user-c@meal-companion.test", password: "p0-user-c-password-1" };
async function ensureUserC(admin: SupabaseClient): Promise<TestUser> {
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email === USER_C_CREDS.email);
    if (hit) return { id: hit.id, ...USER_C_CREDS };
    if (data.users.length < 200) break;
  }
  const { data, error } = await admin.auth.admin.createUser({ ...USER_C_CREDS, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("could not create test user C");
  return { id: data.user.id, ...USER_C_CREDS };
}
async function listRoutines(client: SupabaseClient, userId: string): Promise<RoutineRow[]> {
  const { data, error } = await client.from("training_routines").select("id, name, exercises, rev")
    .eq("user_id", userId).order("created_at", { ascending: true }).order("id", { ascending: true });
  if (error) throw error;
  return (data ?? []) as RoutineRow[];
}
async function updateRoutine(client: SupabaseClient, userId: string,
  input: { id: string; baseRev: number; name: string; exercises: string[] }): Promise<RoutineRow> {
  const { data, error } = await client.from("training_routines")
    .update({ name: input.name, exercises: input.exercises, rev: input.baseRev + 1, updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("id", input.id).eq("rev", input.baseRev).select("id, name, exercises, rev").single();
  if (error) throw error;
  return data as RoutineRow;
}
const rev = (seed: string) => createHash("sha256").update(seed).digest("hex");
const liftPreview = (o: Partial<SharePreview> = {}): SharePreview => ({
  kind: "lift", owner: "owner_alpha", viewer: "viewer_beta", segments: [], exercises: ["Bench press", "Squat"], distanceM: null, ...o,
});
const trackPreview = (sport: "run" | "ride" = "run", o: Partial<SharePreview> = {}): SharePreview => ({
  kind: sport, owner: "owner_alpha", viewer: "viewer_beta",
  segments: [[{ lat: 0, lon: 0 }, { lat: 0.004, lon: 0.002 }]], exercises: [], distanceM: 5200, ...o,
});
const shareIn = (owner_id: string, viewer_id: string, o: Partial<ShareInput> = {}): ShareInput => {
  const source_kind = o.source_kind ?? "lift", source_id = o.source_id ?? randomUUID();
  const preview = o.preview ?? (source_kind === "lift" ? liftPreview() : trackPreview("run"));
  return {
    id: randomUUID(), owner_id, viewer_id, source_kind, source_id, preview,
    revision: rev(`${owner_id}:${viewer_id}:${source_kind}:${source_id}:${JSON.stringify(preview)}`), ...o,
  };
};
const notFound = (p: Promise<unknown>) => expectHttpError(p, 404, "not_found");
const omits = (msg: string, ...terms: string[]) => { for (const t of terms) expect(msg).not.toContain(t); };
describe.skipIf(!HAS_BRANCH)("activity share store on live database", () => {
  let a: { client: SupabaseClient; userId: string }, b: { client: SupabaseClient; userId: string };
  let c: { client: SupabaseClient; userId: string }, admin: SupabaseClient, hasRoutinesTable = false;
  const shares = () => admin.schema("social").from("activity_shares");
  const save = (row: ShareInput) => saveShare(admin, row);
  const read = (uid: string, id: string) => readShare(admin, uid, id);
  const revoke = (uid: string, id: string) => revokeShare(admin, uid, id);
  const react = (uid: string, id: string, act: "kudos" | "copy") => reactToShare(admin, uid, id, act);
  const clearData = async () => {
    const userIds = [a.userId, b.userId, c.userId];
    for (const col of ["owner_id", "viewer_id"] as const) {
      const { error } = await shares().delete().in(col, userIds); if (error) throw error;
    }
    if (hasRoutinesTable) {
      const { error } = await admin.from("training_routines").delete().in("user_id", userIds);
      if (error) throw error;
    }
  };
  const rawShareCount = async (ownerId: string, viewerId: string, sourceId: string) => {
    const { data, error } = await shares().select("id").eq("owner_id", ownerId).eq("viewer_id", viewerId).eq("source_id", sourceId);
    if (error) throw error;
    return (data ?? []).length;
  };
  beforeAll(async () => {
    ({ a, b, admin } = await createTestUsers());
    const userC = await ensureUserC(admin);
    c = { client: await userClient(userC), userId: userC.id };
    hasRoutinesTable = !(await admin.from("training_routines").select("id").limit(1)).error;
  });
  beforeEach(clearData);
  afterAll(clearData);
  it("saves, reads, and lists newest 30 active owned/received shares and rejects raw track data", async () => {
    expect(await listShares(admin, a.userId)).toEqual([]);
    expect(await listShares(admin, b.userId)).toEqual([]);
    const liftInput = shareIn(a.userId, b.userId, { source_kind: "lift" });
    const savedLift = await save({ ...liftInput, id: liftInput.id.toUpperCase() });
    expect(savedLift).toEqual({ ...liftInput, kudos: false, copied: false });
    expect(Object.keys(savedLift).sort()).toEqual(
      ["copied", "id", "kudos", "owner_id", "preview", "revision", "source_id", "source_kind", "viewer_id"],
    );
    const trackInput = shareIn(b.userId, a.userId, {
      source_kind: "track", preview: trackPreview("ride", { owner: "viewer_beta", viewer: "owner_alpha" }),
    });
    const savedTrack = await save(trackInput);
    expect(savedTrack).toEqual({ ...trackInput, kudos: false, copied: false });
    for (const [uid, row] of [[a.userId, savedLift], [b.userId, savedLift], [a.userId, savedTrack], [b.userId, savedTrack]] as const) {
      expect(await read(uid, row.id)).toEqual(row);
    }
    await notFound(read(a.userId, randomUUID()));
    const rawTrackPreview = {
      ...trackPreview("run"),
      segments: [[{ lat: 37.7749, lon: -122.4194, at: "2026-12-13T16:00:00.000Z" },
        { lat: 37.7799, lon: -122.4144, at: "2026-12-13T16:10:00.000Z" }]],
    } as unknown as SharePreview;
    const badTrackErr = await expectHttpError(
      save(shareIn(a.userId, b.userId, { source_kind: "track", preview: rawTrackPreview })), 400, "bad_request",
    );
    omits(badTrackErr.message, "37.7749", "owner_alpha");
    const baseMs = Date.parse("2026-11-01T10:00:00.000Z");
    const olderIds: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      const ownA = i % 2 === 0;
      const preview = liftPreview({ owner: ownA ? "owner_alpha" : "viewer_beta", viewer: ownA ? "viewer_beta" : "owner_alpha" });
      const created = await save(shareIn(ownA ? a.userId : b.userId, ownA ? b.userId : a.userId, { source_kind: "lift", preview }));
      olderIds.push(created.id);
      const { error } = await shares().update({ created_at: new Date(baseMs + i * 60_000).toISOString() }).eq("id", created.id);
      if (error) throw error;
    }
    const listed = await listShares(admin, a.userId);
    expect(listed).toHaveLength(30);
    const listedIds = listed.map((row) => row.id);
    expect([listedIds[0], listedIds[1]]).toEqual([savedTrack.id, savedLift.id]);
    omits(listedIds.join(","), olderIds[0], olderIds[1]);
    expect(listedIds).toContain(olderIds[29]);
    const manageable = await ownedShareIds(admin, a.userId);
    expect(manageable).toContain(olderIds[0]);
    expect(manageable).not.toContain(olderIds[1]);
  });
  it("converges concurrent identical replays, enforces one live card per source/viewer, and blocks revivals after revoke", async () => {
    const input = shareIn(a.userId, b.userId, { source_kind: "lift" });
    const concurrent = await Promise.all(Array.from({ length: 5 }, () => save(input)));
    const first = concurrent[0];
    for (const row of concurrent) expect(row).toEqual(first);
    expect(await rawShareCount(a.userId, b.userId, input.source_id)).toBe(1);
    const withKudos = await react(b.userId, first.id, "kudos");
    expect(withKudos.kudos).toBe(true);
    expect(await save(input)).toEqual(withKudos);
    omits((await expectHttpError(save({ ...input, revision: rev("changed-revision") }), 409, "share_conflict")).message,
      a.userId, "owner_alpha");
    await expectHttpError(save({ ...input, preview: liftPreview({ exercises: ["Deadlift"] }) }), 409, "share_conflict");
    await expectHttpError(save({ ...input, id: randomUUID() }), 409, "already_shared");
    expect(await rawShareCount(a.userId, b.userId, input.source_id)).toBe(1);
    const toC = await save(shareIn(a.userId, c.userId, {
      source_kind: "lift", source_id: input.source_id, preview: liftPreview({ viewer: "viewer_gamma" }),
    }));
    expect(toC.viewer_id).toBe(c.userId);
    await revoke(a.userId, first.id);
    await revoke(a.userId, first.id);
    await notFound(read(a.userId, first.id));
    await notFound(read(b.userId, first.id));
    expect((await listShares(admin, a.userId)).map((r) => r.id)).toEqual([toC.id]);
    expect(await listShares(admin, b.userId)).toEqual([]);
    await expectHttpError(save(input), 409, "share_revoked");
    await notFound(read(b.userId, first.id));
    const resharedIn = { ...input, id: randomUUID() };
    const reshared = await save(resharedIn);
    expect([reshared.id, reshared.kudos, reshared.copied]).toEqual([resharedIn.id, false, false]);
    expect(await read(b.userId, reshared.id)).toEqual(reshared);
    expect(await rawShareCount(a.userId, b.userId, input.source_id)).toBe(2);
  });
  it("handles atomic viewer kudos/copy into training_routines, refuses route copy, and keeps copied routine independent", async () => {
    const liftIn = shareIn(a.userId, b.userId, {
      source_kind: "lift", preview: liftPreview({ exercises: ["  Bench\tpress  ", "Squat", "bench press", "Barbell   row"] }),
    });
    const liftShare = await save(liftIn);
    for (const r of await Promise.all(Array.from({ length: 4 }, () => react(b.userId, liftShare.id, "kudos")))) {
      expect([r.kudos, r.copied]).toEqual([true, false]);
    }
    if (hasRoutinesTable) {
      for (const r of await Promise.all(Array.from({ length: 5 }, () => react(b.userId, liftShare.id, "copy")))) {
        expect([r.kudos, r.copied]).toEqual([true, true]);
      }
      expect(await listRoutines(a.client, a.userId)).toEqual([]);
      const viewerRoutines = await listRoutines(b.client, b.userId);
      expect(viewerRoutines).toHaveLength(1);
      const [copied] = viewerRoutines;
      expect(copied.id).not.toBe(liftShare.id);
      expect(copied.id).not.toBe(liftShare.source_id);
      expect(copied).toMatchObject({ rev: 1, name: "Shared by @owner_alpha", exercises: ["Bench press", "Squat", "Barbell row"] });
      const edited = await updateRoutine(b.client, b.userId, {
        id: copied.id, baseRev: 1, name: "My Edited Upper", exercises: ["Bench press", "Squat", "Barbell row", "Pull-up"],
      });
      expect(edited.rev).toBe(2);
      expect((await react(b.userId, liftShare.id, "copy")).copied).toBe(true);
      expect(await listRoutines(b.client, b.userId)).toEqual([edited]);
      expect((await read(a.userId, liftShare.id)).preview.exercises).toEqual(liftIn.preview.exercises);
      await revoke(a.userId, liftShare.id);
      expect(await listRoutines(b.client, b.userId)).toEqual([edited]);
      await notFound(react(b.userId, liftShare.id, "kudos"));
      await notFound(react(b.userId, liftShare.id, "copy"));
    } else await revoke(a.userId, liftShare.id);
    for (const sport of ["run", "ride"] as const) {
      const ts = await save(shareIn(a.userId, b.userId, { source_kind: "track", preview: trackPreview(sport) }));
      const tk = await react(b.userId, ts.id, "kudos");
      expect([tk.kudos, tk.copied]).toEqual([true, false]);
      await expectHttpError(react(b.userId, ts.id, "copy"), 409, "copy_not_supported");
      expect((await read(b.userId, ts.id)).copied).toBe(false);
    }
  });
  it("enforces role boundaries and denies all direct anon/authenticated access to social.activity_shares", async () => {
    const share = await save(shareIn(a.userId, b.userId, { source_kind: "lift" }));
    for (const act of [() => react(a.userId, share.id, "kudos"), () => react(a.userId, share.id, "copy"),
      () => revoke(b.userId, share.id)]) await notFound(act());
    expect(await read(a.userId, share.id)).toEqual(share);
    expect(await listShares(admin, c.userId)).toEqual([]);
    for (const act of [() => read(c.userId, share.id), () => revoke(c.userId, share.id),
      () => react(c.userId, share.id, "kudos"), () => react(c.userId, share.id, "copy")]) await notFound(act());
    omits((await expectHttpError(save(shareIn(c.userId, b.userId, { id: share.id })), 409, "share_conflict")).message,
      a.userId, "owner_alpha");
    for (const client of [a.client, b.client, c.client, anonClient()]) {
      const soc = client.schema("social"), tbl = soc.from("activity_shares");
      const results = [
        await tbl.select("id"),
        await tbl.insert({
          id: randomUUID(), owner_id: a.userId, viewer_id: b.userId, source_kind: "lift",
          source_id: randomUUID(), revision: rev("direct-insert"), preview: liftPreview(),
        }),
        await tbl.update({ kudos: true }).eq("id", share.id),
        await tbl.delete().eq("id", share.id),
        await soc.rpc("save_activity_share", {
          p_id: randomUUID(), p_owner_id: a.userId, p_viewer_id: b.userId, p_source_kind: "lift",
          p_source_id: randomUUID(), p_revision: rev("direct-rpc"), p_preview: liftPreview(),
        }),
        await soc.rpc("revoke_activity_share", { p_user_id: a.userId, p_id: share.id }),
        await soc.rpc("react_activity_share", { p_user_id: b.userId, p_id: share.id, p_action: "kudos" }),
      ];
      for (const r of results) expect(r.error).not.toBeNull();
    }
    expect(await read(a.userId, share.id)).toEqual(share);
  });
});
