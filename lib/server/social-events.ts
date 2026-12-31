/** The events of a club: what is planned, where, and who goes. Only members of the club get here: the caller has checked that. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { chunk, IN_CHUNK_SIZE } from "@/lib/server/paged-read";
import { mustData, mustOk, pushTo, resolveVisibleProfileIdsStrict, soc, socAll, socByKeys, socChunked, type OptInLookupCache } from "@/lib/server/social-store";
import type { ClubEventView } from "@/lib/social/types";

export type EventRow = { id: string; club_id: string; title: string; place: string; note: string; starts_at: string; time_zone: string;
  created_by: string; cancelled_at: string | null };
/** Who is hidden from the viewer, and what was already read about who is in Community. */
export type EventReader = { profileId: string; blockedIds: ReadonlySet<string>; optInCache: OptInLookupCache };
type Person = { public_profile_id: string; handle: string; display_name: string };
export const EVENT_COLS = "id,club_id,title,place,note,starts_at,time_zone,created_by,cancelled_at";
/** An event stays on the page for this long after it began, for who is late. */
const STAYS_MS = 3 * 3_600_000, MOST_EVENTS = 30, MOST_NAMES = 50;
const UNREAD = "Could not load the events of this club.";

export const isOver = (e: Pick<EventRow, "starts_at">, now = Date.now()) => Date.parse(e.starts_at) + STAYS_MS < now;

/** Events as the viewer may see them. A host who is blocked on either side or left Community hides the event. How many people go is for
 *  every member; their names are for who goes too, because a name with a time and a place says where someone will be. */
export async function eventViews(admin: SupabaseClient, viewer: EventReader, rows: readonly EventRow[], clubOwnerId: string): Promise<ClubEventView[]> {
  const open = rows.filter((e) => !viewer.blockedIds.has(e.created_by));
  if (!open.length) return [];
  const guests = (await socChunked<{ event_id: string; profile_id: string; joined_at: string }>(admin, "club_event_guests", open.map((e) => e.id), (q, b) =>
    q.select("event_id,profile_id,joined_at").in("event_id", b).order("event_id").order("profile_id"), UNREAD)).filter((g) => !viewer.blockedIds.has(g.profile_id));
  const visible = await resolveVisibleProfileIdsStrict(admin, [...new Set([...open.map((e) => e.created_by), ...guests.map((g) => g.profile_id)])], viewer.optInCache);
  const going = new Map<string, string[]>();
  for (const g of guests.sort((a, b) => a.joined_at.localeCompare(b.joined_at))) if (visible.has(g.profile_id)) pushTo(going, g.event_id, g.profile_id);
  const shown = open.filter((e) => visible.has(e.created_by)).map((e) => {
    const who = going.get(e.id) ?? [], mine = who.includes(viewer.profileId);
    return { e, who, mine, names: mine ? who.filter((id) => id !== viewer.profileId).slice(0, MOST_NAMES) : [] };
  });
  const people = new Map((await socByKeys<Person>(admin, "profiles", [...new Set(shown.flatMap((s) => [s.e.created_by, ...s.names]))], (q, b) =>
    q.select("public_profile_id,handle,display_name").in("public_profile_id", b), UNREAD)).map((p) => [p.public_profile_id, p]));
  return shown.flatMap(({ e, who, mine, names }) => {
    const host = people.get(e.created_by);
    return host ? [{
      id: e.id, title: e.title, place: e.place, note: e.note ?? "", startsAt: new Date(e.starts_at).toISOString(), timeZone: e.time_zone,
      hostHandle: host.handle, cancelled: e.cancelled_at !== null, going: mine, goingCount: who.length,
      with: names.flatMap((id) => people.get(id)?.display_name ?? []), mine: e.created_by === viewer.profileId,
      canCancel: e.cancelled_at === null && (e.created_by === viewer.profileId || clubOwnerId === viewer.profileId),
    }] : [];
  });
}

async function stay(admin: SupabaseClient, events: readonly { id: string }[], guest: string, failed: string): Promise<void> {
  for (const ids of chunk(events.map((e) => e.id), IN_CHUNK_SIZE)) {
    await mustOk(soc(admin, "club_event_guests").delete().in("event_id", ids).eq("profile_id", guest), failed);
  }
}

/** The next events of a club, the first one first. */
export async function eventsOf(admin: SupabaseClient, viewer: EventReader, club: { id: string; creator_profile_id: string }, now = Date.now()): Promise<ClubEventView[]> {
  const rows = (await mustData(soc(admin, "club_events").select(EVENT_COLS).eq("club_id", club.id).gte("starts_at", new Date(now - STAYS_MS).toISOString())
    .order("starts_at").order("id").limit(MOST_EVENTS), UNREAD) ?? []) as EventRow[];
  return eventViews(admin, viewer, rows, club.creator_profile_id);
}

/** Takes a guest off everything that this host planned. */
export async function partEvents(admin: SupabaseClient, host: string, guest: string, failed: string): Promise<void> {
  const rows = await socAll<{ id: string }>(admin, "club_events", (q) => q.select("id").eq("created_by", host).order("id"), failed);
  await stay(admin, rows, guest, failed);
}
/** For someone who leaves the club: they go to none of its events, and what they planned is off. */
export async function leaveEvents(admin: SupabaseClient, profileId: string, clubId: string, now = new Date()): Promise<void> {
  const failed = "Could not clean up the events of this club.";
  const rows = await socAll<{ id: string }>(admin, "club_events", (q) => q.select("id").eq("club_id", clubId).order("id"), failed);
  await stay(admin, rows, profileId, failed);
  await mustOk(soc(admin, "club_events").update({ cancelled_at: now.toISOString() }).eq("club_id", clubId).eq("created_by", profileId)
    .is("cancelled_at", null).gte("starts_at", now.toISOString()), failed);
}
