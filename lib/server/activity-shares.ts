/**
 * Private 1-to-1 JADOS activity share cards.
 *
 * Enforces full Gate 07a adult + opt-in + active (non-suspended) + mutual non-blocked boundaries
 * for BOTH owner and viewer on every read, preview, share, and reaction. Never publishes custom
 * exercise text, workout titles, notes, timestamps, or raw GPS coordinates.
 */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isoDateIn } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { listShares, readShare, reactToShare, saveShare, type ShareRow } from "@/lib/server/activity-share-store";
import { assertSocialProfileReady, resolveVerifiedAdultBirthDate, type AdultSocialContext } from "@/lib/server/social-auth";
import { getMutualBlockedIds } from "@/lib/server/social-store";
import { getSession, listSessions } from "@/lib/server/training-sessions";
import { exerciseKey, liveSets } from "@/lib/training/shared";
import { shareTrace, trackDistanceMeters } from "@/lib/training/share-trace";
import type { ActivityCard, ShareAction, ShareChoice, ShareDraft, SharePreview } from "@/lib/training/shares";

const TRACKS_TABLE = "workout_tracks";
const MAX_RECENT_TRACKS = 30;
const TRACK_COLUMNS = "workout_id, track, health_workouts!inner(id)";

const missing = () => new HttpError(404, "not_found", "This activity is unavailable.");
const unavailable = () => new HttpError(503, "social_unavailable", "Could not check access.");

const storedTrackSchema = z.strictObject({
  version: z.literal(1),
  source: z.enum(["recorder", "healthkit"]),
  id: z.uuid().transform((s) => s.toLowerCase()),
  sport: z.enum(["run", "ride"]),
  start: z.string().min(1).max(40),
  end: z.string().min(1).max(40),
  tz: z.string().min(1).max(64),
  segments: z.array(
    z.array(z.strictObject({
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      at: z.string().min(1).max(40),
    })).min(2).max(10_000),
  ).min(1).max(128),
});

type StoredTrack = z.infer<typeof storedTrackSchema>;

function isMissingRelation(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

async function listOwnTracks(
  client: SupabaseClient,
  userId: string,
): Promise<{ workoutId: string; sport: "run" | "ride"; distanceM: number; start: string }[]> {
  const { data, error } = await client
    .from(TRACKS_TABLE)
    .select(TRACK_COLUMNS)
    .eq("user_id", userId)
    .is("health_workouts.deleted_at", null)
    .order("start_time", { ascending: false })
    .order("created_at", { ascending: false })
    .order("workout_id", { ascending: false })
    .limit(MAX_RECENT_TRACKS);

  if (error) {
    if (isMissingRelation(error)) return [];
    throw unavailable();
  }

  const summaries: { workoutId: string; sport: "run" | "ride"; distanceM: number; start: string }[] = [];
  for (const row of (data ?? []) as { workout_id?: unknown; track?: unknown }[]) {
    if (typeof row.workout_id !== "string") continue;
    const parsed = storedTrackSchema.safeParse(row.track);
    if (!parsed.success) continue;
    summaries.push({
      workoutId: row.workout_id.toLowerCase(),
      sport: parsed.data.sport,
      distanceM: Math.round(trackDistanceMeters(parsed.data)),
      start: parsed.data.start,
    });
  }
  return summaries;
}

async function readOwnTrack(
  client: SupabaseClient,
  userId: string,
  workoutId: string,
): Promise<StoredTrack> {
  const { data, error } = await client
    .from(TRACKS_TABLE)
    .select(TRACK_COLUMNS)
    .eq("user_id", userId)
    .eq("workout_id", workoutId)
    .is("health_workouts.deleted_at", null)
    .maybeSingle();

  if (error) {
    if (isMissingRelation(error)) throw missing();
    throw unavailable();
  }
  if (!data) throw missing();

  const parsed = storedTrackSchema.safeParse((data as { track?: unknown }).track);
  if (!parsed.success) {
    throw new HttpError(409, "track_unreadable", "A saved track could not be read.");
  }
  return parsed.data;
}

function currentProfile(ctx: AdultSocialContext) {
  assertSocialProfileReady(ctx);
  if (ctx.account?.public_profile_id !== ctx.publicProfileId) throw missing();
  return ctx.profile;
}

async function recipient(ctx: AdultSocialContext, handle: string, preloadedBlocked?: Set<string>) {
  const me = currentProfile(ctx);
  const { data, error } = await ctx.admin.schema("social").from("profiles")
    .select("user_id, public_profile_id").eq("handle", handle)
    .eq("is_active", true).eq("is_adult", true).maybeSingle();
  if (error) throw unavailable();
  if (!data || data.user_id === ctx.userId) throw missing();
  const blocked = preloadedBlocked ?? await getMutualBlockedIds(ctx.admin, me.publicProfileId);
  if (blocked.has(data.public_profile_id)) throw missing();
  try {
    const { account } = await resolveVerifiedAdultBirthDate(ctx.admin, data.user_id, isoDateIn("Etc/GMT+12"));
    if (!account.social_opted_in || account.public_profile_id !== data.public_profile_id) throw missing();
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) throw missing();
    throw e;
  }
  return { userId: String(data.user_id), profileId: String(data.public_profile_id) };
}

async function requireLive(ctx: AdultSocialContext, owner: string, kind: ShareDraft["kind"], id: string) {
  const query = ctx.admin.from("health_workouts").select("id").eq("user_id", owner).is("deleted_at", null);
  const { data, error } = await (kind === "track" ? query.eq("id", id) : query.eq("request_id", "training:" + id)).maybeSingle();
  if (error) throw unavailable();
  if (!data) throw missing();
}

function card(row: ShareRow, userId: string): ActivityCard {
  return { ...row.preview, id: row.id, mine: row.owner_id === userId, kudos: row.kudos, copied: row.copied };
}

async function visible(ctx: AdultSocialContext, row: ShareRow, preloadedBlocked?: Set<string>) {
  const me = currentProfile(ctx);
  const mine = row.owner_id === ctx.userId;
  if ((!mine && row.viewer_id !== ctx.userId) || me.handle !== (mine ? row.preview.owner : row.preview.viewer)) throw missing();
  const peer = await recipient(ctx, mine ? row.preview.viewer : row.preview.owner, preloadedBlocked);
  if (peer.userId !== (mine ? row.viewer_id : row.owner_id)) throw missing();
  await requireLive(ctx, row.owner_id, row.source_kind, row.source_id);
  return card(row, ctx.userId);
}

export async function readSharedActivity(ctx: AdultSocialContext, id: string) {
  return visible(ctx, await readShare(ctx.admin, ctx.userId, id));
}

export async function activityFeed(ctx: AdultSocialContext) {
  const me = currentProfile(ctx);
  const { handle } = me;
  const [sessions, tracks, rows] = await Promise.all([
    listSessions(ctx.client, ctx.userId),
    listOwnTracks(ctx.client, ctx.userId),
    listShares(ctx.admin, ctx.userId),
  ]);
  const choices: ShareChoice[] = [];
  for (const s of sessions.recent) {
    if (s.kind === "lift") {
      choices.push({ kind: "lift", id: s.id, label: (s.title ?? "Lift") + " · " + s.startedAt.slice(0, 16) + " UTC" });
    }
  }
  for (const t of tracks) {
    choices.push({
      kind: "track",
      id: t.workoutId,
      label: (t.sport === "ride" ? "Ride" : "Run") + " · " + t.distanceM + " m · " + t.start.slice(0, 16),
    });
  }
  // Hoist the caller's mutual block set once per feed request (eliminates bounded N+1 block queries).
  const blocked = rows.length > 0 ? await getMutualBlockedIds(ctx.admin, me.publicProfileId) : new Set<string>();
  const cards = await Promise.all(rows.map(async (row) => {
    try {
      return await visible(ctx, row, blocked);
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  }));
  return { choices, handle, cards: cards.filter((c) => c !== null) };
}

// Never publish arbitrary custom exercise text, workout titles, or notes to another account.
const CATALOG_MOVEMENTS: readonly string[] = [
  // Dumbbell program catalog
  "Goblet squat", "Dumbbell split squat", "Dumbbell reverse lunge", "Dumbbell front squat",
  "Dumbbell floor press", "Dumbbell overhead press", "Dumbbell Arnold press", "Dumbbell floor fly",
  "Dumbbell Romanian deadlift", "Dumbbell glute bridge", "Dumbbell sumo deadlift", "Dumbbell single-leg deadlift",
  "Dumbbell bent-over row", "Dumbbell gorilla row", "Dumbbell renegade row", "Dumbbell reverse fly",
  // Bodyweight program catalog
  "Bodyweight squat", "Reverse lunge", "Split squat", "Sumo squat",
  "Push-up", "Pike push-up", "Wide push-up", "Diamond push-up",
  "Glute bridge", "Single-leg glute bridge", "Bodyweight good morning", "Single-leg hip hinge",
  "Superman pull", "Reverse snow angel", "Prone W raise", "Prone T raise",
  // Common catalog movements
  "Bench press", "Bench", "Squat", "Deadlift", "Overhead press", "Row", "Pull-up", "Barbell row",
];

const SHAREABLE_MOVEMENTS: ReadonlyMap<string, string> = new Map(
  CATALOG_MOVEMENTS.map((name) => [exerciseKey(name), name]),
);

async function prepare(ctx: AdultSocialContext, draft: ShareDraft) {
  const me = currentProfile(ctx);
  const peer = await recipient(ctx, draft.viewer);
  const names = { owner: me.handle, viewer: draft.viewer };
  const { client, userId } = ctx;
  const { id, kind } = draft;
  await requireLive(ctx, userId, kind, id);
  let preview: SharePreview;
  let revisionId: string | number;
  if (kind === "track") {
    const track = await readOwnTrack(client, userId, id);
    preview = {
      ...names,
      kind: track.sport,
      exercises: [],
      distanceM: Math.round(trackDistanceMeters(track)),
      segments: shareTrace(track),
    };
    revisionId = track.id;
  } else {
    const lift = await getSession(client, userId, id);
    if (lift.kind !== "lift" || lift.status !== "finished") throw missing();
    const exercises = new Set<string>();
    for (const s of liveSets(lift)) {
      if (!s.done) continue;
      const name = SHAREABLE_MOVEMENTS.get(exerciseKey(s.exercise));
      if (name) exercises.add(name);
    }
    if (!exercises.size || exercises.size > 12) {
      throw new HttpError(409, "no_movements", "Choose a lift with 1–12 completed catalog movements.");
    }
    preview = { ...names, kind: "lift", exercises: [...exercises], distanceM: null, segments: [] };
    revisionId = lift.rev;
  }
  const revision = createHash("sha256").update(JSON.stringify([
    userId, me.publicProfileId, peer.userId, peer.profileId, kind, id, revisionId, preview,
  ])).digest("hex");
  return { preview, revision, viewerId: peer.userId };
}

export async function shareAction(ctx: AdultSocialContext, input: Exclude<ShareAction, { action: "revoke" }>) {
  if (input.action === "preview" || input.action === "share") {
    const { preview, revision, viewerId } = await prepare(ctx, input.draft);
    if (input.action === "preview") return { preview, revision };
    if (input.revision !== revision) throw new HttpError(409, "changed", "Preview this activity again.");
    const row = await saveShare(ctx.admin, {
      id: input.requestId,
      owner_id: ctx.userId,
      viewer_id: viewerId,
      source_kind: input.draft.kind,
      source_id: input.draft.id,
      revision,
      preview,
    });
    return { card: card(row, ctx.userId) };
  }
  if (input.action === "revoke") throw missing(); // Separate owner-only path, even after opt-out.
  const seen = await readSharedActivity(ctx, input.id);
  if (seen.mine) throw missing();
  return { card: card(await reactToShare(ctx.admin, ctx.userId, input.id, input.action), ctx.userId) };
}
