import { z } from "zod";
import { createChallenge, createClub, joinChallenge, joinClub, leaveChallenge, leaveClub,
  listClubsAndChallenges, readChallengeCounts, setCountShown } from "@/lib/server/social-clubs";
import { cancelEvent, createEvent, joinEvent, leaveEvent } from "@/lib/server/social-event-writes";
import { isIanaTimeZone } from "@/lib/health/contract";
import type { ClubFocus } from "@/lib/social/types";
import { enforceRateLimit, parseUuid, readJson, readySocial, requireUser, socialJson, socialRun } from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FOCUSES = ["running", "strength", "nutrition", "hybrid", "recovery"] as const;
const METRICS = ["sessions", "consistency_learning", "distance_km"] as const;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const uuid = z.string().uuid();
const requestId = uuid.optional();

const clubsPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_club"), name: z.string().trim().min(2).max(60),
    description: z.string().trim().max(300).optional(), focus: z.enum(FOCUSES),
    slug: z.string().trim().toLowerCase().regex(SLUG_RE, "Slug must be 3-48 lowercase letters, digits, or hyphens.").optional(),
    requestId,
  }),
  z.object({ action: z.literal("join_club"), clubId: uuid }),
  z.object({ action: z.literal("leave_club"), clubId: uuid }),
  z.object({
    action: z.literal("create_challenge"), clubId: uuid, title: z.string().trim().min(2).max(80),
    summary: z.string().trim().max(300).optional(), metricKind: z.enum(METRICS),
    startsOn: z.string().regex(DATE_RE), endsOn: z.string().regex(DATE_RE), target: z.number().positive().max(10_000).multipleOf(0.1).optional(), requestId,
  }).refine((v) => v.metricKind === "distance_km" || v.target === undefined || Number.isInteger(v.target), { path: ["target"], message: "Use a whole number." }),
  z.object({ action: z.literal("join_challenge"), challengeId: uuid }),
  z.object({ action: z.literal("leave_challenge"), challengeId: uuid }),
  z.object({
    action: z.literal("create_event"), clubId: uuid, title: z.string().trim().min(2).max(80), place: z.string().trim().min(2).max(120),
    note: z.string().trim().max(300).optional(), startsAt: z.iso.datetime({ offset: true }), timeZone: z.string().max(64).refine((zone) => /^[a-z]/i.test(zone) && isIanaTimeZone(zone), "Unknown time zone."), requestId,
  }),
  z.object({ action: z.literal("join_event"), eventId: uuid }),
  z.object({ action: z.literal("leave_event"), eventId: uuid }),
  z.object({ action: z.literal("cancel_event"), eventId: uuid }),
  z.discriminatedUnion("shown", [z.object({ action: z.literal("show_count"), challengeId: uuid, shown: z.literal(false) }),
    z.object({ action: z.literal("show_count"), challengeId: uuid, shown: z.literal(true), key: uuid })]),
]);

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:clubs:read:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  const sp = new URL(req.url).searchParams;
  const challenge = sp.get("challenge");
  if (challenge !== null) return readChallengeCounts(social.admin, social.publicProfileId, parseUuid(challenge, "challenge"), social.userId);
  const rawFocus = sp.get("focus")?.trim() || undefined;
  const focus = FOCUSES.includes(rawFocus as ClubFocus) ? (rawFocus as ClubFocus) : undefined;
  const opts = { q: sp.get("q")?.trim() || undefined, focus, joinedOnly: sp.get("joined") === "1", after: sp.get("after") ?? undefined };
  return listClubsAndChallenges(social.admin, social.publicProfileId, opts, social.userId);
});

export const POST = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:clubs:write:${auth.userId}`, 30, 60);
  const social = await readySocial(req, auth);
  const input = await readJson(req, clubsPostSchema, 8192);
  switch (input.action) {
    case "create_club": return socialJson({ club: await createClub(social.admin, social, input) }, { status: 201 });
    case "join_club": return { club: await joinClub(social.admin, social.publicProfileId, input.clubId, social.userId) };
    case "leave_club": return { ok: true, ...(await leaveClub(social.admin, social.publicProfileId, input.clubId)) };
    case "create_challenge": return socialJson({ challenge: await createChallenge(social.admin, social, input) }, { status: 201 });
    case "join_challenge": return { challenge: await joinChallenge(social.admin, social.publicProfileId, input.challengeId, social.userId) };
    case "show_count": return setCountShown(social.admin, social.publicProfileId, input.challengeId, social.userId, input);
    case "create_event": return socialJson({ event: await createEvent(social.admin, social, input) }, { status: 201 });
    case "join_event": return { event: await joinEvent(social.admin, social, input.eventId) };
    case "leave_event": await leaveEvent(social.admin, social, input.eventId); return { ok: true };
    case "cancel_event": return { event: await cancelEvent(social.admin, social, input.eventId) };
    case "leave_challenge": return { ok: true, ...(await leaveChallenge(social.admin, social.publicProfileId, input.challengeId)) };
  }
});
