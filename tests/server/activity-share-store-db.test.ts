import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "@/lib/server/auth";
import {
  listShares,
  ownedShareIds,
  reactToShare,
  readShare,
  revokeShare,
  saveShare,
  type ShareRow,
} from "@/lib/server/activity-share-store";
import type { SharePreview } from "@/lib/training/shares";
import {
  anonClient,
  createTestUsers,
  HAS_BRANCH,
  type TestUser,
  userClient,
} from "../helpers/supabase";

type RoutineRow = {
  id: string;
  name: string;
  exercises: string[];
  rev: number;
};

const USER_C_CREDS = {
  email: "p0-user-c@meal-companion.test",
  password: "p0-user-c-password-1",
};

async function ensureUserC(admin: SupabaseClient): Promise<TestUser> {
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email === USER_C_CREDS.email);
    if (hit) return { id: hit.id, ...USER_C_CREDS };
    if (data.users.length < 200) break;
  }
  const { data, error } = await admin.auth.admin.createUser({
    email: USER_C_CREDS.email,
    password: USER_C_CREDS.password,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("could not create test user C");
  return { id: data.user.id, ...USER_C_CREDS };
}

async function listRoutines(client: SupabaseClient, userId: string): Promise<RoutineRow[]> {
  const { data, error } = await client
    .from("training_routines")
    .select("id, name, exercises, rev")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;
  return (data ?? []) as RoutineRow[];
}

async function updateRoutine(
  client: SupabaseClient,
  userId: string,
  input: { id: string; baseRev: number; name: string; exercises: string[] },
): Promise<RoutineRow> {
  const { data, error } = await client
    .from("training_routines")
    .update({
      name: input.name,
      exercises: input.exercises,
      rev: input.baseRev + 1,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("id", input.id)
    .eq("rev", input.baseRev)
    .select("id, name, exercises, rev")
    .single();
  if (error) throw error;
  return data as RoutineRow;
}

async function expectHttpError(
  promise: Promise<unknown>,
  status: number,
  code?: string,
): Promise<HttpError> {
  try {
    await promise;
    throw new Error(`expected HttpError(${status}${code ? `, ${code}` : ""})`);
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    const http = err as HttpError;
    expect(http.status).toBe(status);
    if (code !== undefined) expect(http.code).toBe(code);
    return http;
  }
}

function makeRevision(seed: string): string {
  return createHash("sha256").update(seed).digest("hex");
}

function makeLiftPreview(overrides: Partial<SharePreview> = {}): SharePreview {
  return {
    kind: "lift",
    owner: "owner_alpha",
    viewer: "viewer_beta",
    segments: [],
    exercises: ["Bench press", "Squat"],
    distanceM: null,
    ...overrides,
  };
}

function makeTrackPreview(
  sport: "run" | "ride" = "run",
  overrides: Partial<SharePreview> = {},
): SharePreview {
  return {
    kind: sport,
    owner: "owner_alpha",
    viewer: "viewer_beta",
    segments: [
      [
        { lat: 0, lon: 0 },
        { lat: 0.004, lon: 0.002 },
      ],
    ],
    exercises: [],
    distanceM: 5200,
    ...overrides,
  };
}

function makeShareInput(
  ownerId: string,
  viewerId: string,
  overrides: Partial<Omit<ShareRow, "kudos" | "copied">> = {},
): Omit<ShareRow, "kudos" | "copied"> {
  const sourceKind = overrides.source_kind ?? "lift";
  const sourceId = overrides.source_id ?? randomUUID();
  const preview =
    overrides.preview
    ?? (sourceKind === "lift" ? makeLiftPreview() : makeTrackPreview("run"));
  return {
    id: randomUUID(),
    owner_id: ownerId,
    viewer_id: viewerId,
    source_kind: sourceKind,
    source_id: sourceId,
    revision: makeRevision(`${ownerId}:${viewerId}:${sourceKind}:${sourceId}:${JSON.stringify(preview)}`),
    preview,
    ...overrides,
  };
}

describe.skipIf(!HAS_BRANCH)("activity share store on live database", () => {
  let a: { client: SupabaseClient; userId: string };
  let b: { client: SupabaseClient; userId: string };
  let c: { client: SupabaseClient; userId: string };
  let admin: SupabaseClient;
  let hasRoutinesTable = false;

  async function clearData(): Promise<void> {
    const userIds = [a.userId, b.userId, c.userId];
    const [oRes, vRes] = await Promise.all([
      admin.schema("social").from("activity_shares").delete().in("owner_id", userIds),
      admin.schema("social").from("activity_shares").delete().in("viewer_id", userIds),
    ]);
    if (oRes.error) throw oRes.error;
    if (vRes.error) throw vRes.error;
    if (hasRoutinesTable) {
      const rRes = await admin.from("training_routines").delete().in("user_id", userIds);
      if (rRes.error) throw rRes.error;
    }
  }

  async function rawShareCount(ownerId: string, viewerId: string, sourceId: string): Promise<number> {
    const { data, error } = await admin
      .schema("social")
      .from("activity_shares")
      .select("id")
      .eq("owner_id", ownerId)
      .eq("viewer_id", viewerId)
      .eq("source_id", sourceId);
    if (error) throw error;
    return (data ?? []).length;
  }

  beforeAll(async () => {
    ({ a, b, admin } = await createTestUsers());
    const userC = await ensureUserC(admin);
    const clientC = await userClient(userC);
    c = { client: clientC, userId: userC.id };
    const probe = await admin.from("training_routines").select("id").limit(1);
    hasRoutinesTable = !probe.error;
  });

  beforeEach(async () => {
    await clearData();
  });

  afterAll(async () => {
    await clearData();
  });

  it("saves, reads, and lists newest 30 active owned/received shares and rejects raw track data", async () => {
    expect(await listShares(admin, a.userId)).toEqual([]);
    expect(await listShares(admin, b.userId)).toEqual([]);

    const liftInput = makeShareInput(a.userId, b.userId, { source_kind: "lift" });
    const savedLift = await saveShare(admin, {
      ...liftInput,
      id: liftInput.id.toUpperCase(),
    });
    expect(savedLift).toEqual({
      ...liftInput,
      kudos: false,
      copied: false,
    });
    expect(Object.keys(savedLift).sort()).toEqual([
      "copied",
      "id",
      "kudos",
      "owner_id",
      "preview",
      "revision",
      "source_id",
      "source_kind",
      "viewer_id",
    ]);

    const trackInput = makeShareInput(b.userId, a.userId, {
      source_kind: "track",
      preview: makeTrackPreview("ride", { owner: "viewer_beta", viewer: "owner_alpha" }),
    });
    const savedTrack = await saveShare(admin, trackInput);
    expect(savedTrack).toEqual({
      ...trackInput,
      kudos: false,
      copied: false,
    });

    expect(await readShare(admin, a.userId, savedLift.id)).toEqual(savedLift);
    expect(await readShare(admin, b.userId, savedLift.id)).toEqual(savedLift);
    expect(await readShare(admin, a.userId, savedTrack.id)).toEqual(savedTrack);
    expect(await readShare(admin, b.userId, savedTrack.id)).toEqual(savedTrack);
    await expectHttpError(readShare(admin, a.userId, randomUUID()), 404, "not_found");

    const rawTrackPreview = {
      ...makeTrackPreview("run"),
      segments: [
        [
          { lat: 37.7749, lon: -122.4194, at: "2026-12-13T16:00:00.000Z" },
          { lat: 37.7799, lon: -122.4144, at: "2026-12-13T16:10:00.000Z" },
        ],
      ],
    } as unknown as SharePreview;
    const badTrackErr = await expectHttpError(
      saveShare(admin, makeShareInput(a.userId, b.userId, { source_kind: "track", preview: rawTrackPreview })),
      400,
      "bad_request",
    );
    expect(badTrackErr.message).not.toContain("37.7749");
    expect(badTrackErr.message).not.toContain("owner_alpha");

    const baseMs = Date.parse("2026-11-01T10:00:00.000Z");
    const olderIds: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      const ownedByA = i % 2 === 0;
      const input = makeShareInput(
        ownedByA ? a.userId : b.userId,
        ownedByA ? b.userId : a.userId,
        {
          source_kind: "lift",
          preview: makeLiftPreview({
            owner: ownedByA ? "owner_alpha" : "viewer_beta",
            viewer: ownedByA ? "viewer_beta" : "owner_alpha",
          }),
        },
      );
      const created = await saveShare(admin, input);
      olderIds.push(created.id);
      const { error: tsErr } = await admin
        .schema("social")
        .from("activity_shares")
        .update({ created_at: new Date(baseMs + i * 60_000).toISOString() })
        .eq("id", created.id);
      if (tsErr) throw tsErr;
    }

    const listed = await listShares(admin, a.userId);
    expect(listed).toHaveLength(30);
    const listedIds = listed.map((row) => row.id);
    expect(listedIds[0]).toBe(savedTrack.id);
    expect(listedIds[1]).toBe(savedLift.id);
    expect(listedIds).not.toContain(olderIds[0]);
    expect(listedIds).not.toContain(olderIds[1]);
    expect(listedIds).toContain(olderIds[29]);
    const manageable = await ownedShareIds(admin, a.userId);
    expect(manageable).toContain(olderIds[0]);
    expect(manageable).not.toContain(olderIds[1]);
  });

  it("converges concurrent identical replays, enforces one live card per source/viewer, and blocks revivals after revoke", async () => {
    const input = makeShareInput(a.userId, b.userId, { source_kind: "lift" });

    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () => saveShare(admin, input)),
    );
    const first = concurrent[0];
    for (const row of concurrent) {
      expect(row).toEqual(first);
    }
    expect(await rawShareCount(a.userId, b.userId, input.source_id)).toBe(1);

    const withKudos = await reactToShare(admin, b.userId, first.id, "kudos");
    expect(withKudos.kudos).toBe(true);
    const replayed = await saveShare(admin, input);
    expect(replayed).toEqual(withKudos);

    const changedRevisionErr = await expectHttpError(
      saveShare(admin, {
        ...input,
        revision: makeRevision("changed-revision"),
      }),
      409,
      "share_conflict",
    );
    expect(changedRevisionErr.message).not.toContain(a.userId);
    expect(changedRevisionErr.message).not.toContain("owner_alpha");

    await expectHttpError(
      saveShare(admin, {
        ...input,
        preview: makeLiftPreview({ exercises: ["Deadlift"] }),
      }),
      409,
      "share_conflict",
    );

    await expectHttpError(
      saveShare(admin, {
        ...input,
        id: randomUUID(),
      }),
      409,
      "already_shared",
    );
    expect(await rawShareCount(a.userId, b.userId, input.source_id)).toBe(1);

    const toC = await saveShare(
      admin,
      makeShareInput(a.userId, c.userId, {
        source_kind: "lift",
        source_id: input.source_id,
        preview: makeLiftPreview({ viewer: "viewer_gamma" }),
      }),
    );
    expect(toC.viewer_id).toBe(c.userId);

    await revokeShare(admin, a.userId, first.id);
    await revokeShare(admin, a.userId, first.id);
    await expectHttpError(readShare(admin, a.userId, first.id), 404, "not_found");
    await expectHttpError(readShare(admin, b.userId, first.id), 404, "not_found");
    expect((await listShares(admin, a.userId)).map((r) => r.id)).toEqual([toC.id]);
    expect(await listShares(admin, b.userId)).toEqual([]);

    await expectHttpError(saveShare(admin, input), 409, "share_revoked");
    await expectHttpError(readShare(admin, b.userId, first.id), 404, "not_found");

    const resharedInput = {
      ...input,
      id: randomUUID(),
    };
    const reshared = await saveShare(admin, resharedInput);
    expect(reshared.id).toBe(resharedInput.id);
    expect(reshared.kudos).toBe(false);
    expect(reshared.copied).toBe(false);
    expect(await readShare(admin, b.userId, reshared.id)).toEqual(reshared);
    expect(await rawShareCount(a.userId, b.userId, input.source_id)).toBe(2);
  });

  it("handles atomic viewer kudos/copy into training_routines, refuses route copy, and keeps copied routine independent", async () => {
    const liftInput = makeShareInput(a.userId, b.userId, {
      source_kind: "lift",
      preview: makeLiftPreview({
        exercises: ["  Bench\tpress  ", "Squat", "bench press", "Barbell   row"],
      }),
    });
    const liftShare = await saveShare(admin, liftInput);

    const kudosResults = await Promise.all(
      Array.from({ length: 4 }, () => reactToShare(admin, b.userId, liftShare.id, "kudos")),
    );
    for (const row of kudosResults) {
      expect(row.kudos).toBe(true);
      expect(row.copied).toBe(false);
    }

    if (hasRoutinesTable) {
      const copyResults = await Promise.all(
        Array.from({ length: 5 }, () => reactToShare(admin, b.userId, liftShare.id, "copy")),
      );
      for (const row of copyResults) {
        expect(row.kudos).toBe(true);
        expect(row.copied).toBe(true);
      }

      expect(await listRoutines(a.client, a.userId)).toEqual([]);
      const viewerRoutines = await listRoutines(b.client, b.userId);
      expect(viewerRoutines).toHaveLength(1);
      const copiedRoutine = viewerRoutines[0];
      expect(copiedRoutine.id).not.toBe(liftShare.id);
      expect(copiedRoutine.id).not.toBe(liftShare.source_id);
      expect(copiedRoutine.rev).toBe(1);
      expect(copiedRoutine.name).toBe("Shared by @owner_alpha");
      expect(copiedRoutine.exercises).toEqual(["Bench press", "Squat", "Barbell row"]);

      const editedRoutine = await updateRoutine(b.client, b.userId, {
        id: copiedRoutine.id,
        baseRev: 1,
        name: "My Edited Upper",
        exercises: ["Bench press", "Squat", "Barbell row", "Pull-up"],
      });
      expect(editedRoutine.rev).toBe(2);

      const copyReplay = await reactToShare(admin, b.userId, liftShare.id, "copy");
      expect(copyReplay.copied).toBe(true);
      expect(await listRoutines(b.client, b.userId)).toEqual([editedRoutine]);

      const rereadShare = await readShare(admin, a.userId, liftShare.id);
      expect(rereadShare.preview.exercises).toEqual(liftInput.preview.exercises);

      await revokeShare(admin, a.userId, liftShare.id);
      expect(await listRoutines(b.client, b.userId)).toEqual([editedRoutine]);
      await expectHttpError(reactToShare(admin, b.userId, liftShare.id, "kudos"), 404, "not_found");
      await expectHttpError(reactToShare(admin, b.userId, liftShare.id, "copy"), 404, "not_found");
    } else {
      await revokeShare(admin, a.userId, liftShare.id);
    }

    for (const sport of ["run", "ride"] as const) {
      const trackShare = await saveShare(
        admin,
        makeShareInput(a.userId, b.userId, {
          source_kind: "track",
          preview: makeTrackPreview(sport),
        }),
      );
      const trackKudos = await reactToShare(admin, b.userId, trackShare.id, "kudos");
      expect(trackKudos.kudos).toBe(true);
      expect(trackKudos.copied).toBe(false);

      await expectHttpError(
        reactToShare(admin, b.userId, trackShare.id, "copy"),
        409,
        "copy_not_supported",
      );
      const afterRefusedCopy = await readShare(admin, b.userId, trackShare.id);
      expect(afterRefusedCopy.copied).toBe(false);
    }
  });

  it("enforces role boundaries and denies all direct anon/authenticated access to social.activity_shares", async () => {
    const shareInput = makeShareInput(a.userId, b.userId, { source_kind: "lift" });
    const share = await saveShare(admin, shareInput);

    await expectHttpError(reactToShare(admin, a.userId, share.id, "kudos"), 404, "not_found");
    await expectHttpError(reactToShare(admin, a.userId, share.id, "copy"), 404, "not_found");

    await expectHttpError(revokeShare(admin, b.userId, share.id), 404, "not_found");
    expect(await readShare(admin, a.userId, share.id)).toEqual(share);

    expect(await listShares(admin, c.userId)).toEqual([]);
    await expectHttpError(readShare(admin, c.userId, share.id), 404, "not_found");
    await expectHttpError(revokeShare(admin, c.userId, share.id), 404, "not_found");
    await expectHttpError(reactToShare(admin, c.userId, share.id, "kudos"), 404, "not_found");
    await expectHttpError(reactToShare(admin, c.userId, share.id, "copy"), 404, "not_found");
    const cCollisionErr = await expectHttpError(
      saveShare(admin, makeShareInput(c.userId, b.userId, { id: share.id })),
      409,
      "share_conflict",
    );
    expect(cCollisionErr.message).not.toContain(a.userId);
    expect(cCollisionErr.message).not.toContain("owner_alpha");

    const ordinaryClients: SupabaseClient[] = [a.client, b.client, c.client, anonClient()];
    for (const client of ordinaryClients) {
      const sel = await client.schema("social").from("activity_shares").select("id");
      expect(sel.error).not.toBeNull();

      const ins = await client.schema("social").from("activity_shares").insert({
        id: randomUUID(),
        owner_id: a.userId,
        viewer_id: b.userId,
        source_kind: "lift",
        source_id: randomUUID(),
        revision: makeRevision("direct-insert"),
        preview: makeLiftPreview(),
      });
      expect(ins.error).not.toBeNull();

      const upd = await client
        .schema("social")
        .from("activity_shares")
        .update({ kudos: true })
        .eq("id", share.id);
      expect(upd.error).not.toBeNull();

      const del = await client
        .schema("social")
        .from("activity_shares")
        .delete()
        .eq("id", share.id);
      expect(del.error).not.toBeNull();

      const saveRpc = await client.schema("social").rpc("save_activity_share", {
        p_id: randomUUID(),
        p_owner_id: a.userId,
        p_viewer_id: b.userId,
        p_source_kind: "lift",
        p_source_id: randomUUID(),
        p_revision: makeRevision("direct-rpc"),
        p_preview: makeLiftPreview(),
      });
      expect(saveRpc.error).not.toBeNull();

      const revokeRpc = await client.schema("social").rpc("revoke_activity_share", {
        p_user_id: a.userId,
        p_id: share.id,
      });
      expect(revokeRpc.error).not.toBeNull();

      const reactRpc = await client.schema("social").rpc("react_activity_share", {
        p_user_id: b.userId,
        p_id: share.id,
        p_action: "kudos",
      });
      expect(reactRpc.error).not.toBeNull();
    }

    expect(await readShare(admin, a.userId, share.id)).toEqual(share);
  });
});
