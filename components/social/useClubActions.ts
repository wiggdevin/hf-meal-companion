import { useState } from "react";
import { cancelClubEvent, createClubChallenge, createClubEvent, joinClubChallenge, joinClubEvent, joinSocialClub, leaveClubChallenge, leaveClubEvent, leaveSocialClub, showChallengeCount, socialErrMsg,
  type ClubChallengeInput, type ClubEventInput } from "@/components/social/social-client";
import type { ClubEventView, SocialChallengeView, SocialClubView } from "@/lib/social/types";

const leaveCh = (ch: SocialChallengeView) => ({ ...ch, joined: false, count: undefined, participantCount: Math.max(0, ch.participantCount - 1) });

/** What a member does with a club, in the list of clubs and on its own page. One thing at a time: `busyId` is the club or challenge that waits.
 *  `patchClub` changes the club where it is shown. */
export function useClubActions(patchClub: (id: string, fn: (c: SocialClubView) => SocialClubView) => void) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runBusy(id: string, fallback: string, fn: () => Promise<void>): Promise<boolean> {
    if (busyId) return false;
    setBusyId(id); setError(null);
    try { await fn(); return true; } catch (c) { setError(socialErrMsg(c, fallback)); return false; } finally { setBusyId(null); }
  }

  const patchChallenge = (clubId: string, ch: SocialChallengeView) =>
    patchClub(clubId, (c) => ({ ...c, challenges: c.challenges.map((x) => (x.id === ch.id ? ch : x)) }));

  const toggleClub = (club: SocialClubView) => runBusy(club.id, "Could not update club membership.", async () => {
    if (!club.joined) { const res = await joinSocialClub(club.id); patchClub(club.id, () => res.club); return; }
    await leaveSocialClub(club.id);
    patchClub(club.id, (c) => ({
      ...c, joined: false, viewerRole: null, events: undefined, memberCount: Math.max(0, c.memberCount - 1),
      challenges: c.challenges.map((ch) => (ch.joined ? leaveCh(ch) : ch)),
    }));
  });

  const toggleChallenge = (clubId: string, chId: string, joined: boolean) =>
    runBusy(chId, "Could not update challenge.", async () => {
      if (!joined) {
        const res = await joinClubChallenge(chId);
        patchChallenge(clubId, res.challenge);
        return;
      }
      await leaveClubChallenge(chId);
      patchClub(clubId, (c) => ({ ...c, challenges: c.challenges.map((x) => (x.id === chId ? leaveCh(x) : x)) }));
    });

  const showCount = (clubId: string, chId: string, shown: boolean) =>
    runBusy(chId, "Could not save that. Try again.", async () => patchChallenge(clubId, (await showChallengeCount(chId, shown)).challenge));

  const patchEvent = (clubId: string, id: string, fn: (e: ClubEventView) => ClubEventView) =>
    patchClub(clubId, (c) => ({ ...c, events: c.events?.map((e) => (e.id === id ? fn(e) : e)) }));
  const toggleEvent = (clubId: string, id: string, going: boolean) => runBusy(id, "Could not save that. Try again.", async () => {
    if (going) { const { event } = await joinClubEvent(id); patchEvent(clubId, id, () => event); return; }
    await leaveClubEvent(id);
    patchEvent(clubId, id, (e) => ({ ...e, going: false, goingCount: Math.max(0, e.goingCount - 1), with: [] }));
  });
  const cancelEvent = (clubId: string, id: string) => runBusy(id, "Could not cancel the event.", async () => {
    const { event } = await cancelClubEvent(id); patchEvent(clubId, id, () => event);
  });
  async function createEvent(input: ClubEventInput): Promise<boolean> {
    setError(null);
    try {
      const { event } = await createClubEvent(input);
      patchClub(input.clubId, (c) => ({ ...c, events: [...(c.events ?? []).filter((e) => e.id !== event.id), event].sort((a, b) => a.startsAt.localeCompare(b.startsAt)) }));
      return true;
    } catch (c) { setError(socialErrMsg(c, "Could not plan the event.")); return false; }
  }

  async function createChallenge(input: ClubChallengeInput): Promise<boolean> {
    setError(null);
    try {
      const res = await createClubChallenge(input);
      patchClub(input.clubId, (c) => ({ ...c, challenges: [res.challenge, ...c.challenges.filter((x) => x.id !== res.challenge.id)] }));
      return true;
    } catch (c) { setError(socialErrMsg(c, "Could not create challenge.")); return false; }
  }

  return { busyId, error, setError, toggleClub, toggleChallenge, showCount, createChallenge, toggleEvent, cancelEvent, createEvent };
}
