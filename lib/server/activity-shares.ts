/** Private 1-to-1 activity shares; enforces Gate 07a boundaries for both owner and viewer. */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isoDateIn } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { listShares, readShare, reactToShare, saveShare, type ShareRow } from "@/lib/server/activity-share-store";
import { isMissingTable } from "@/lib/server/query-helpers";
import { assertSocialProfileReady, resolveVerifiedAdultBirthDate, type AdultSocialContext } from "@/lib/server/social-auth";
import { getMutualBlockedIds } from "@/lib/server/social-store";
import { getSession, listSessions } from "@/lib/server/training-sessions";
import { dayText, timeText } from "@/lib/training/figures";
import { exerciseKey, liveSets } from "@/lib/training/shared";
import { shareTrace, trackDistanceMeters } from "@/lib/training/share-trace";
import type { ActivityCard, ShareAction, ShareChoice, ShareDraft, SharePreview } from "@/lib/training/shares";

const TRACK_COLUMNS = "workout_id, track, health_workouts!inner(id)";
const missing = () => new HttpError(404, "not_found", "This activity is unavailable.");
const unavailable = () => new HttpError(503, "social_unavailable", "Could not check access.");
const storedTrackSchema = z.strictObject({
  version: z.literal(1), source: z.enum(["recorder", "healthkit"]), id: z.uuid().transform((s) => s.toLowerCase()),
  sport: z.enum(["run", "ride"]), start: z.string().min(1).max(40), end: z.string().min(1).max(40), tz: z.string().min(1).max(64),
  segments: z.array(z.array(z.strictObject({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), at: z.string().min(1).max(40) })).min(2).max(10_000)).min(1).max(128),
});
const trackBase = (client: SupabaseClient, userId: string) =>
  client.from("workout_tracks").select(TRACK_COLUMNS).eq("user_id", userId).is("health_workouts.deleted_at", null);
/** The day and time where it was recorded, as the list of routes says it. A zone this server does not know is read as UTC, and says so. */
const whenText = (at: string, tz: string): string => {
  try { return `${dayText(at, tz)}, ${timeText(at, tz)}`; } catch { return `${new Date(at).toISOString().slice(0, 16)} UTC`; }
};
async function listOwnTracks(client: SupabaseClient, userId: string) {
  const { data, error } = await trackBase(client, userId)
    .order("start_time", { ascending: false }).order("created_at", { ascending: false }).order("workout_id", { ascending: false }).limit(30);
  if (error) { if (isMissingTable(error)) return []; throw unavailable(); }
  return ((data ?? []) as { workout_id?: unknown; track?: unknown }[]).flatMap((row) => {
    const parsed = typeof row.workout_id === "string" ? storedTrackSchema.safeParse(row.track) : null;
    return parsed?.success ? [{ workoutId: (row.workout_id as string).toLowerCase(), sport: parsed.data.sport,
      distanceM: Math.round(trackDistanceMeters(parsed.data)), when: whenText(parsed.data.start, parsed.data.tz) }] : [];
  });
}
async function readOwnTrack(client: SupabaseClient, userId: string, workoutId: string) {
  const { data, error } = await trackBase(client, userId).eq("workout_id", workoutId).maybeSingle();
  if (error) { if (isMissingTable(error)) throw missing(); throw unavailable(); }
  if (!data) throw missing();
  const parsed = storedTrackSchema.safeParse((data as { track?: unknown }).track);
  if (!parsed.success) throw new HttpError(409, "track_unreadable", "A saved track could not be read.");
  return parsed.data;
}
function currentProfile(ctx: AdultSocialContext) {
  assertSocialProfileReady(ctx);
  if (ctx.account?.public_profile_id !== ctx.publicProfileId) throw missing();
  return ctx.profile;
}
async function recipient(ctx: AdultSocialContext, handle: string, preloadedBlocked?: Set<string>) {
  const me = currentProfile(ctx);
  const { data, error } = await ctx.admin.schema("social").from("profiles").select("user_id, public_profile_id")
    .eq("handle", handle).eq("is_active", true).eq("is_adult", true).maybeSingle();
  if (error) throw unavailable();
  if (!data || data.user_id === ctx.userId) throw missing();
  if ((preloadedBlocked ?? await getMutualBlockedIds(ctx.admin, me.publicProfileId)).has(data.public_profile_id)) throw missing();
  try {
    const { account } = await resolveVerifiedAdultBirthDate(ctx.admin, data.user_id, isoDateIn("Etc/GMT+12"));
    if (!account.social_opted_in || account.public_profile_id !== data.public_profile_id) throw missing();
  } catch (e) { if (e instanceof HttpError && e.status === 403) throw missing(); throw e; }
  return { userId: String(data.user_id), profileId: String(data.public_profile_id) };
}
async function requireLive(ctx: AdultSocialContext, owner: string, kind: ShareDraft["kind"], id: string) {
  const q = ctx.admin.from("health_workouts").select("id").eq("user_id", owner).is("deleted_at", null);
  const { data, error } = await (kind === "track" ? q.eq("id", id) : q.eq("request_id", `training:${id}`)).maybeSingle();
  if (error) throw unavailable();
  if (!data) throw missing();
}
const card = (row: ShareRow, userId: string): ActivityCard => ({ ...row.preview, id: row.id, mine: row.owner_id === userId, kudos: row.kudos, copied: row.copied });
async function visible(ctx: AdultSocialContext, row: ShareRow, preloadedBlocked?: Set<string>) {
  const me = currentProfile(ctx);
  const mine = row.owner_id === ctx.userId;
  if ((!mine && row.viewer_id !== ctx.userId) || me.handle !== (mine ? row.preview.owner : row.preview.viewer)) throw missing();
  const peer = await recipient(ctx, mine ? row.preview.viewer : row.preview.owner, preloadedBlocked);
  if (peer.userId !== (mine ? row.viewer_id : row.owner_id)) throw missing();
  await requireLive(ctx, row.owner_id, row.source_kind, row.source_id);
  return card(row, ctx.userId);
}
export const readSharedActivity = async (ctx: AdultSocialContext, id: string) => visible(ctx, await readShare(ctx.admin, ctx.userId, id));
export async function activityFeed(ctx: AdultSocialContext) {
  const me = currentProfile(ctx);
  const [sessions, tracks, rows] = await Promise.all([listSessions(ctx.client, ctx.userId), listOwnTracks(ctx.client, ctx.userId), listShares(ctx.admin, ctx.userId)]);
  const choices: ShareChoice[] = [
    ...sessions.recent.filter((s) => s.kind === "lift").map((s): ShareChoice => ({ kind: "lift", id: s.id, label: `${s.title ?? "Lift"} · ${s.startedAt.slice(0, 16)} UTC` })),
    ...tracks.map((t): ShareChoice => ({ kind: "track", id: t.workoutId, label: `${t.sport === "ride" ? "Ride" : "Run"} · ${t.distanceM} m · ${t.when}` })),
  ];
  const blocked = rows.length > 0 ? await getMutualBlockedIds(ctx.admin, me.publicProfileId) : new Set<string>();
  const cards = await Promise.all(rows.map((row) => visible(ctx, row, blocked).catch((e) => { if (e instanceof HttpError && e.status === 404) return null; throw e; })));
  return { choices, handle: me.handle, cards: cards.filter((c) => c !== null) };
}
// Allowlist only: never publish custom exercise text, workout titles, or notes.
const SHAREABLE_MOVEMENTS = new Map([
  "Goblet squat", "Dumbbell split squat", "Dumbbell reverse lunge", "Dumbbell front squat",
  "Dumbbell floor press", "Dumbbell overhead press", "Dumbbell Arnold press", "Dumbbell floor fly",
  "Dumbbell Romanian deadlift", "Dumbbell glute bridge", "Dumbbell sumo deadlift", "Dumbbell single-leg deadlift",
  "Dumbbell bent-over row", "Dumbbell gorilla row", "Dumbbell renegade row", "Dumbbell reverse fly",
  "Bodyweight squat", "Reverse lunge", "Split squat", "Sumo squat", "Push-up", "Pike push-up", "Wide push-up",
  "Diamond push-up", "Glute bridge", "Single-leg glute bridge", "Bodyweight good morning", "Single-leg hip hinge",
  "Superman pull", "Reverse snow angel", "Prone W raise", "Prone T raise",
  "Dumbbell suitcase carry", "Dumbbell Russian twist", "Weighted dead bug", "Dumbbell side bend",
  "Forearm plank", "Dead bug", "Hollow body hold", "Mountain climber", "World's greatest stretch", "Cat-cow flow",
  "90/90 hip switch", "Thoracic open book", "Deep squat hold", "Downward dog pedal", "Bench press", "Bench", "Squat",
  "Deadlift", "Overhead press", "Row", "Pull-up", "Barbell row",
  "Back squat", "Leg press", "Barbell front squat", "Hack squat", "Leg extension", "Barbell overhead press", "Incline bench press",
  "Machine chest press", "Cable triceps pushdown", "Barbell Romanian deadlift", "Conventional deadlift", "Barbell hip thrust",
  "Seated leg curl", "Lat pulldown", "Seated cable row", "Cable face pull", "Cable biceps curl", "Cable crunch", "Cable Pallof press",
  "Cable woodchop", "Machine crunch",
].map((name) => [exerciseKey(name), name]));
async function prepare(ctx: AdultSocialContext, draft: ShareDraft) {
  const me = currentProfile(ctx);
  const peer = await recipient(ctx, draft.viewer);
  const names = { owner: me.handle, viewer: draft.viewer };
  await requireLive(ctx, ctx.userId, draft.kind, draft.id);
  let preview: SharePreview; let revisionId: string | number;
  if (draft.kind === "track") {
    const track = await readOwnTrack(ctx.client, ctx.userId, draft.id);
    preview = { ...names, kind: track.sport, exercises: [], distanceM: Math.round(trackDistanceMeters(track)), segments: shareTrace(track) };
    revisionId = track.id;
  } else {
    const lift = await getSession(ctx.client, ctx.userId, draft.id);
    if (lift.kind !== "lift" || lift.status !== "finished") throw missing();
    const exercises = new Set<string>();
    for (const s of liveSets(lift)) { const n = s.done ? SHAREABLE_MOVEMENTS.get(exerciseKey(s.exercise)) : undefined; if (n) exercises.add(n); }
    if (!exercises.size || exercises.size > 12) throw new HttpError(409, "no_movements", "Choose a lift with 1–12 completed catalog movements.");
    preview = { ...names, kind: "lift", exercises: [...exercises], distanceM: null, segments: [] };
    revisionId = lift.rev;
  }
  const revision = createHash("sha256").update(JSON.stringify([ctx.userId, me.publicProfileId, peer.userId, peer.profileId, draft.kind, draft.id, revisionId, preview])).digest("hex");
  return { preview, revision, viewerId: peer.userId };
}
export async function shareAction(ctx: AdultSocialContext, input: Exclude<ShareAction, { action: "revoke" }>) {
  if (input.action === "preview" || input.action === "share") {
    const { preview, revision, viewerId } = await prepare(ctx, input.draft);
    if (input.action === "preview") return { preview, revision };
    if (input.revision !== revision) throw new HttpError(409, "changed", "Preview this activity again.");
    return { card: card(await saveShare(ctx.admin, { id: input.requestId, owner_id: ctx.userId, viewer_id: viewerId,
      source_kind: input.draft.kind, source_id: input.draft.id, revision, preview }), ctx.userId) };
  }
  if (input.action === "revoke") throw missing();
  if ((await readSharedActivity(ctx, input.id)).mine) throw missing();
  return { card: card(await reactToShare(ctx.admin, ctx.userId, input.id, input.action), ctx.userId) };
}
