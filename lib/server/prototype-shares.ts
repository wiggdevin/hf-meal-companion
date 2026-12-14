/** One-recipient Craft cards. Recheck both participants on every read, including coach references. */
import { createHash } from "node:crypto";
import { isoDateIn } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { assertSocialProfileReady, resolveVerifiedAdultBirthDate, type AdultSocialContext } from "@/lib/server/social-auth";
import { getMutualBlockedIds } from "@/lib/server/social-store";
import { listShares, readShare, reactToShare, saveShare, type ShareRow } from "@/lib/server/prototype-share-store";
import { listPrototypeTracks, readPrototypeTrack } from "@/lib/server/prototype-tracks";
import { getSession, listSessions } from "@/lib/server/training-sessions";
import { exerciseKey, liveSets } from "@/lib/training/shared";
import { programMovement } from "@/lib/training/strength-program";
import { shareTrace } from "@/lib/training/share-trace";
import { trackSummary } from "@/lib/training/track";
import type { ActivityCard, ShareAction, ShareChoice, ShareDraft, SharePreview } from "@/lib/training/shares";

const missing = () => new HttpError(404, "not_found", "This activity is unavailable.");
const unavailable = () => new HttpError(503, "social_unavailable", "Could not check access.");

function currentProfile(ctx: AdultSocialContext) {
  assertSocialProfileReady(ctx);
  if (ctx.account?.public_profile_id !== ctx.publicProfileId) throw missing();
  return ctx.profile;
}

async function recipient(ctx: AdultSocialContext, handle: string) {
  const me = currentProfile(ctx);
  const { data, error } = await ctx.admin.schema("social").from("profiles")
    .select("user_id, public_profile_id").eq("handle", handle)
    .eq("is_active", true).eq("is_adult", true).maybeSingle();
  if (error) throw unavailable();
  if (!data || data.user_id === ctx.userId) throw missing();
  const blocked = await getMutualBlockedIds(ctx.admin, me.publicProfileId);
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

async function visible(ctx: AdultSocialContext, row: ShareRow) {
  const me = currentProfile(ctx);
  const mine = row.owner_id === ctx.userId;
  if ((!mine && row.viewer_id !== ctx.userId) || me.handle !== (mine ? row.preview.owner : row.preview.viewer)) throw missing();
  const peer = await recipient(ctx, mine ? row.preview.viewer : row.preview.owner);
  if (peer.userId !== (mine ? row.viewer_id : row.owner_id)) throw missing();
  await requireLive(ctx, row.owner_id, row.source_kind, row.source_id);
  return card(row, ctx.userId);
}

export async function readSharedActivity(ctx: AdultSocialContext, id: string) {
  return visible(ctx, await readShare(ctx.admin, ctx.userId, id));
}

export async function activityFeed(ctx: AdultSocialContext) {
  const { handle } = currentProfile(ctx);
  const [sessions, tracks, rows] = await Promise.all([
    listSessions(ctx.client, ctx.userId), listPrototypeTracks(ctx.client, ctx.userId),
    listShares(ctx.admin, ctx.userId),
  ]);
  const choices: ShareChoice[] = [];
  for (const s of sessions.recent) {
    if (s.kind === "lift") choices.push({ kind: "lift", id: s.id, label: (s.title ?? "Lift") + " · " + s.startedAt.slice(0, 16) + " UTC" });
  }
  for (const t of tracks) choices.push({ kind: "track", id: t.workoutId,
    label: (t.sport === "ride" ? "Ride" : "Run") + " · " + t.distanceM + " m · " + t.start.slice(0, 16) });
  const cards = await Promise.all(rows.map(async row => {
    try { return await visible(ctx, row); }
    catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  }));
  return { choices, handle, cards: cards.filter(c => c !== null) };
}

// Never publish arbitrary exercise text, workout titles or notes to another account.
const common = ["Bench press", "Bench", "Squat", "Deadlift", "Overhead press", "Row", "Pull-up", "Barbell row"];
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
    const track = await readPrototypeTrack(client, userId, id);
    preview = { ...names, kind: track.sport, exercises: [], distanceM: trackSummary(track, id).distanceM,
      segments: shareTrace(track) };
    revisionId = track.id;
  } else {
    const lift = await getSession(client, userId, id);
    if (lift.kind !== "lift" || lift.status !== "finished") throw missing();
    const exercises = new Set<string>();
    for (const s of liveSets(lift)) {
      if (!s.done) continue;
      const name = programMovement(s.exercise) ?? common.find(n => exerciseKey(n) === exerciseKey(s.exercise));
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

export async function shareAction(ctx: AdultSocialContext, input: Exclude<ShareAction, {action: "revoke"}>) {
  if (input.action === "preview" || input.action === "share") {
    const { preview, revision, viewerId } = await prepare(ctx, input.draft);
    if (input.action === "preview") return { preview, revision };
    if (input.revision !== revision) throw new HttpError(409, "changed", "Preview this activity again.");
    const row = await saveShare(ctx.admin, {
      id: input.requestId, owner_id: ctx.userId, viewer_id: viewerId, source_kind: input.draft.kind,
      source_id: input.draft.id, revision, preview,
    });
    return { card: card(row, ctx.userId) };
  }
  if (input.action === "revoke") throw missing(); // Separate owner-only path, even after opt-out.
  const seen = await readSharedActivity(ctx, input.id);
  if (seen.mine) throw missing();
  return { card: card(await reactToShare(ctx.admin, ctx.userId, input.id, input.action), ctx.userId) };
}
