import { useState } from "react";
import { cancelClubEvent, createClubChallenge, createClubEvent, joinClubChallenge, joinClubEvent, joinSocialClub, leaveClubChallenge, leaveClubEvent, leaveSocialClub, showChallengeCount, socialErrMsg,
  type ClubChallengeInput, type ClubEventInput } from "@/components/social/social-client";
import type { ClubEventView, SocialChallengeView, SocialClubView } from "@/lib/social/types";

const leaveCh = (ch: SocialChallengeView) => ({ ...ch, joined: false, shown: undefined, showKey: undefined, othersShown: undefined, done: undefined, participantCount: Math.max(0, ch.participantCount - 1) });

/** What a member does with a club, in the list of clubs and on its own page. One thing at a time: `busyId` is the club or challenge that waits.
 *  `patchClub` changes the club where it is shown. `readAgain` is for a change without an answer, which can be saved all the same. */
export function useClubActions(patchClub: (id: string, fn: (c: SocialClubView) => SocialClubView) => void, readAgain?: () => void) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runBusy(id: string, fallback: string, fn: () => Promise<void>): Promise<boolean> {
    if (busyId) return false;
    setBusyId(id); setError(null);
    try { await fn(); return true; } catch (c) { setError(socialErrMsg(c, fallback)); readAgain?.(); return false; } finally { setBusyId(null); }
  }

  const patchChallenge = (clubId: string, id: string, fn: (ch: SocialChallengeView) => SocialChallengeView) =>
    patchClub(clubId, (c) => ({ ...c, challenges: c.challenges.map((x) => (x.id === id ? fn(x) : x)) }));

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
        patchChallenge(clubId, chId, () => res.challenge);
        return;
      }
      await leaveClubChallenge(chId);
      patchChallenge(clubId, chId, leaveCh);
    });

  const showCount = (clubId: string, { id, showKey }: SocialChallengeView, shown: boolean) =>
    runBusy(id, "Could not save that. Try again.", async () => {
      const say = (now: Partial<SocialChallengeView>) => patchChallenge(clubId, id, (x) => ({ ...x, ...now }));
      // Without an answer it can be saved all the same, so the row must not say that nobody sees the count.
      try { say({ shown, showKey: (await showChallengeCount(id, shown, showKey)).showKey ?? undefined }); } catch (c) { say({ shown: null }); throw c; }
    });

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
  async function create(fallback: string, fn: () => Promise<void>): Promise<boolean> {
    setError(null);
    try { await fn(); return true; } catch (c) { setError(socialErrMsg(c, fallback)); readAgain?.(); return false; }
  }
  const createEvent = (input: ClubEventInput) => create("Could not plan the event.", async () => {
    const { event } = await createClubEvent(input);
    // Without the others in it, a list of this one event would say that nothing else is planned.
    patchClub(input.clubId, (c) => (c.events ? { ...c, events: [...c.events.filter((e) => e.id !== event.id), event].sort((a, b) => a.startsAt.localeCompare(b.startsAt)) } : c));
  });
  const createChallenge = (input: ClubChallengeInput) => create("Could not create challenge.", async () => {
    const { challenge } = await createClubChallenge(input);
    patchClub(input.clubId, (c) => ({ ...c, challenges: [challenge, ...c.challenges.filter((x) => x.id !== challenge.id)] }));
  });

  return { busyId, error, setError, toggleClub, toggleChallenge, showCount, createChallenge, toggleEvent, cancelEvent, createEvent };
}
