/** Planning, joining and cancelling an event of a club. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import type { AdultSocialContext } from "@/lib/server/social-auth";
import { readVisibleClubOrThrow, requireClubMembership } from "@/lib/server/social-clubs";
import { EVENT_COLS, eventViews, isOver, type EventRow } from "@/lib/server/social-events";
import { createId, errCodeOf, fail404, fail503, moderateAndAuditText, mustData, mustOk, soc } from "@/lib/server/social-store";
import type { ClubEventView } from "@/lib/social/types";

type Member = AdultSocialContext & { publicProfileId: string };
const YEAR_MS = 366 * 86_400_000, MOST_PLANNED = 5;
const NOT_IN = "Join this club before you plan an event.";
const notFound = () => fail404("event_not_found", "This event is no longer there.");
const readEvent = async (admin: SupabaseClient, id: string) =>
  (await mustData(soc(admin, "club_events").select(EVENT_COLS).eq("id", id).eq("is_active", true).maybeSingle(), "Could not load the event.") ?? null) as EventRow | null;

/** The club as this member sees it. Refuses who is not in it, and a club that is closed to them. */
async function enter(admin: SupabaseClient, me: Member, clubId: string, message: string) {
  const { club, blockedIds, optInCache } = await readVisibleClubOrThrow(admin, me.publicProfileId, clubId, me.userId);
  await requireClubMembership(admin, club.id, me.publicProfileId, message);
  const viewer = { profileId: me.publicProfileId, blockedIds, optInCache };
  const show = async (row: EventRow): Promise<ClubEventView> => {
    const [view] = await eventViews(admin, viewer, club, [row]);
    if (!view) throw notFound();
    return view;
  };
  return { club, show };
}
const goes = (admin: SupabaseClient, eventId: string, profileId: string) => mustOk(soc(admin, "club_event_guests").upsert(
  { event_id: eventId, profile_id: profileId, joined_at: new Date().toISOString() }, { onConflict: "event_id,profile_id", ignoreDuplicates: true }), "Could not save that you go.");

export async function createEvent(admin: SupabaseClient, me: Member, input: {
  clubId: string; title: string; place: string; note?: string; startsAt: string; timeZone: string; requestId?: string;
}, now = Date.now()): Promise<ClubEventView> {
  const starts = Date.parse(input.startsAt);
  const { show } = await enter(admin, me, input.clubId, NOT_IN);
  const id = await createId("event", me.publicProfileId, input.requestId);
  let row = input.requestId ? await readEvent(admin, id) : null;
  if (!row) {
    if (!(starts > now) || starts > now + YEAR_MS) throw new HttpError(400, "invalid_start", "Choose a time that is still to come, at most a year from now.");
    const checkOthers = async (most: number) => {
      const planned = (await mustData(soc(admin, "club_events").select("id").eq("club_id", input.clubId).eq("created_by", me.publicProfileId)
        .eq("is_active", true).is("cancelled_at", null).gte("starts_at", new Date(now).toISOString()).limit(most + 1), "Could not check your other events.") ?? []) as unknown[];
      if (planned.length > most) throw new HttpError(409, "too_many_events", `You already have ${MOST_PLANNED} events planned in this club. Cancel one first.`);
    };
    await checkOthers(MOST_PLANNED - 1);
    const [title, place, note] = [input.title.trim(), input.place.trim(), (input.note ?? "").trim()];
    await moderateAndAuditText(admin, { subjectType: "post", subjectId: id, text: [title, place, note].filter(Boolean).join("\n"), kind: "post", userId: me.userId });
    const { data, error } = await soc(admin, "club_events").insert({ id, club_id: input.clubId, title, place, note, starts_at: new Date(starts).toISOString(),
      time_zone: input.timeZone, created_by: me.publicProfileId, is_active: true, cancelled_at: null, created_at: new Date(now).toISOString() }).select(EVENT_COLS).single();
    row = !error ? data as EventRow | null : errCodeOf(error) === "23505" ? await readEvent(admin, id) : null;
    if (!row) throw fail503("Could not plan the event.");
    // Since the checks above, the member can be out of the club, and another request of theirs can be saved.
    try {
      await requireClubMembership(admin, input.clubId, me.publicProfileId, NOT_IN);
      await checkOthers(MOST_PLANNED);
    } catch (refused) {
      await mustOk(soc(admin, "club_events").delete().eq("id", id), "Could not plan the event.");
      throw refused;
    }
  }
  // Also for a repeated request: the first one may have saved the event and then failed here.
  if (row.cancelled_at === null) await goes(admin, row.id, me.publicProfileId);
  const saved = row;
  // The event is saved, so what cannot be read here must not fail it. The same holds for the two below.
  return show(saved).catch(() => ({ id: saved.id, title: saved.title, place: saved.place, note: saved.note, startsAt: new Date(saved.starts_at).toISOString(),
    timeZone: saved.time_zone, hostHandle: me.profile?.handle ?? "", cancelled: saved.cancelled_at !== null, going: saved.cancelled_at === null, goingCount: 1, with: [],
    mine: true, canCancel: saved.cancelled_at === null }));
}

export async function joinEvent(admin: SupabaseClient, me: Member, eventId: string): Promise<ClubEventView> {
  const row = await readEvent(admin, eventId);
  if (!row || isOver(row)) throw notFound();
  // Hidden from this member, for example because the host blocked them: then it is not there, and nothing is saved.
  const look = async (event: EventRow) => (await enter(admin, me, row.club_id, "Join this club before you go to its events.")).show(event);
  const before = await look(row);
  if (before.cancelled) throw new HttpError(409, "event_cancelled", "This event was cancelled.");
  await goes(admin, row.id, me.publicProfileId);
  // Whoever left the club or blocked the host since the first look did so too early for this to be found and ended.
  try {
    const saved = await readEvent(admin, eventId);
    if (!saved) throw notFound();
    return await look(saved);
  } catch (e) {
    if (!(e instanceof HttpError) || e.status >= 500) return { ...before, going: true, goingCount: before.goingCount + (before.going ? 0 : 1) };
    await leaveEvent(admin, me, eventId);
    throw e;
  }
}

/** Always possible, also when the event is hidden from this person by now. */
export const leaveEvent = (admin: SupabaseClient, me: Member, eventId: string): Promise<void> =>
  mustOk(soc(admin, "club_event_guests").delete().eq("event_id", eventId).eq("profile_id", me.publicProfileId), "Could not save that you do not go.");

/** By who planned it, or by who started the club. */
export async function cancelEvent(admin: SupabaseClient, me: Member, eventId: string): Promise<ClubEventView> {
  const row = await readEvent(admin, eventId);
  if (!row) throw notFound();
  const { club, show } = await enter(admin, me, row.club_id, "Join this club first.");
  const before = await show(row);
  if (row.created_by !== me.publicProfileId && club.creator_profile_id !== me.publicProfileId) {
    throw new HttpError(403, "not_your_event", "Only the person who planned this event or started the club can cancel it.");
  }
  const at = row.cancelled_at ?? new Date().toISOString();
  if (row.cancelled_at === null) await mustOk(soc(admin, "club_events").update({ cancelled_at: at }).eq("id", row.id).is("cancelled_at", null), "Could not cancel the event.");
  return show({ ...row, cancelled_at: at }).catch(() => ({ ...before, cancelled: true, canCancel: false }));
}
