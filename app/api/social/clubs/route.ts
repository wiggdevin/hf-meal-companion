import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import {
  createChallenge,
  createClub,
  joinChallenge,
  joinClub,
  leaveChallenge,
  leaveClub,
  listClubsAndChallenges,
} from "@/lib/server/social-clubs";
import { socialError, socialJson } from "@/lib/server/social-http";
import type { ClubFocus } from "@/lib/social/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024;
const CLUB_FOCUSES = ["running", "strength", "nutrition", "hybrid", "recovery"] as const;
const CHALLENGE_METRICS = ["sessions", "consistency_learning", "distance_km"] as const;

const clubsPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_club"),
    name: z.string().trim().min(2).max(60),
    description: z.string().trim().max(300).optional(),
    focus: z.enum(CLUB_FOCUSES),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/, "Slug must be 3-48 lowercase letters, digits, or hyphens.")
      .optional(),
  }),
  z.object({
    action: z.literal("join_club"),
    clubId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("leave_club"),
    clubId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("create_challenge"),
    clubId: z.string().uuid(),
    title: z.string().trim().min(2).max(80),
    summary: z.string().trim().max(300).optional(),
    metricKind: z.enum(CHALLENGE_METRICS),
    startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  z.object({
    action: z.literal("join_challenge"),
    challengeId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("leave_challenge"),
    challengeId: z.string().uuid(),
  }),
]);

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:clubs:read:${auth.userId}`, 60, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const url = new URL(req.url);
    const q = url.searchParams.get("q")?.trim() || undefined;
    const rawFocus = url.searchParams.get("focus")?.trim() || undefined;
    const focus = CLUB_FOCUSES.includes(rawFocus as ClubFocus)
      ? (rawFocus as ClubFocus)
      : undefined;
    const joinedOnly = url.searchParams.get("joined") === "1";

    const clubs = await listClubsAndChallenges(
      social.admin,
      social.publicProfileId,
      { q, focus, joinedOnly },
      social.userId,
    );
    return socialJson({ clubs });
  } catch (err) {
    return socialError(err);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:clubs:write:${auth.userId}`, 30, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, clubsPostSchema, MAX_BYTES);

    switch (input.action) {
      case "create_club": {
        const club = await createClub(social.admin, social, {
          name: input.name,
          description: input.description,
          focus: input.focus,
          slug: input.slug,
        });
        return socialJson({ club }, { status: 201 });
      }
      case "join_club": {
        const club = await joinClub(social.admin, social.publicProfileId, input.clubId, social.userId);
        return socialJson({ club });
      }
      case "leave_club": {
        const out = await leaveClub(social.admin, social.publicProfileId, input.clubId);
        return socialJson({ ok: true, ...out });
      }
      case "create_challenge": {
        const challenge = await createChallenge(social.admin, social, {
          clubId: input.clubId,
          title: input.title,
          summary: input.summary,
          metricKind: input.metricKind,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
        });
        return socialJson({ challenge }, { status: 201 });
      }
      case "join_challenge": {
        const challenge = await joinChallenge(
          social.admin,
          social.publicProfileId,
          input.challengeId,
          social.userId,
        );
        return socialJson({ challenge });
      }
      case "leave_challenge": {
        const out = await leaveChallenge(social.admin, social.publicProfileId, input.challengeId);
        return socialJson({ ok: true, ...out });
      }
    }
  } catch (err) {
    return socialError(err);
  }
}
