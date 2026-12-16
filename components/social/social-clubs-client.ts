import { accountFetch, accountHandle } from "@/lib/device/account";
import { parseSocialResponse } from "@/components/social/social-client";
import type {
  ChallengeMetricKind,
  ClubFocus,
  DmPreferencesView,
  ModerationReportReason,
  ModerationReportTargetKind,
  ModerationReportView,
  SocialChallengeView,
  SocialClubView,
} from "@/lib/social/types";

export async function getClubs(params: {
  q?: string;
  focus?: ClubFocus;
  joinedOnly?: boolean;
} = {}): Promise<{ clubs: SocialClubView[] }> {
  const h = accountHandle();
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.focus) query.set("focus", params.focus);
  if (params.joinedOnly) query.set("joined", "1");
  const qs = query.toString();
  const url = qs ? `/api/social/clubs?${qs}` : "/api/social/clubs";
  const res = await accountFetch(h, url, { cache: "no-store" }, { budget: "search" });
  const data = await parseSocialResponse<{ clubs?: SocialClubView[] }>(h, res);
  return { clubs: Array.isArray(data.clubs) ? data.clubs : [] };
}

export async function createSocialClub(input: {
  name: string;
  description?: string;
  focus: ClubFocus;
  slug?: string;
}): Promise<{ club: SocialClubView }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/clubs",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "create_club", ...input }),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ club: SocialClubView }>(h, res);
}

export async function joinSocialClub(clubId: string): Promise<{ club: SocialClubView }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/clubs",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "join_club", clubId }),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ club: SocialClubView }>(h, res);
}

export async function leaveSocialClub(clubId: string): Promise<{ ok: boolean; clubId: string }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/clubs",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "leave_club", clubId }),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ ok: boolean; clubId: string }>(h, res);
}

export async function createClubChallenge(input: {
  clubId: string;
  title: string;
  summary?: string;
  metricKind: ChallengeMetricKind;
  startsOn: string;
  endsOn: string;
}): Promise<{ challenge: SocialChallengeView }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/clubs",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "create_challenge", ...input }),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ challenge: SocialChallengeView }>(h, res);
}

export async function joinClubChallenge(challengeId: string): Promise<{ challenge: SocialChallengeView }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/clubs",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "join_challenge", challengeId }),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ challenge: SocialChallengeView }>(h, res);
}

export async function leaveClubChallenge(challengeId: string): Promise<{ ok: boolean; challengeId: string }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/clubs",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "leave_challenge", challengeId }),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ ok: boolean; challengeId: string }>(h, res);
}

export async function getDmPreferences(): Promise<{ preferences: DmPreferencesView }> {
  const h = accountHandle();
  const res = await accountFetch(h, "/api/social/dm-preferences", { cache: "no-store" }, { budget: "prefs" });
  return parseSocialResponse<{ preferences: DmPreferencesView }>(h, res);
}

export async function saveDmPreferences(input: {
  allowDmsFrom: DmPreferencesView["allowDmsFrom"];
  dailyCap: number;
  cooldownSeconds: number;
}): Promise<{ preferences: DmPreferencesView }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/dm-preferences",
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ preferences: DmPreferencesView }>(h, res);
}

export async function submitSafetyReport(input: {
  targetKind: ModerationReportTargetKind;
  targetId: string;
  reason: ModerationReportReason;
  detail?: string;
}): Promise<{ report: ModerationReportView; duplicate: boolean }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/reports",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ report: ModerationReportView; duplicate: boolean }>(h, res);
}
