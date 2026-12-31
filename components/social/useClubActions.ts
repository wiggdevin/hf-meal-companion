import { useState } from "react";
import { createClubChallenge, joinClubChallenge, joinSocialClub, leaveClubChallenge, leaveSocialClub, socialErrMsg,
  type ClubChallengeInput } from "@/components/social/social-client";
import type { SocialChallengeView, SocialClubView } from "@/lib/social/types";

const leaveCh = (ch: SocialChallengeView) => ({ ...ch, joined: false, participantCount: Math.max(0, ch.participantCount - 1) });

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

  const toggleClub = (club: SocialClubView) => runBusy(club.id, "Could not update club membership.", async () => {
    if (!club.joined) { const res = await joinSocialClub(club.id); patchClub(club.id, () => res.club); return; }
    await leaveSocialClub(club.id);
    patchClub(club.id, (c) => ({
      ...c, joined: false, viewerRole: null, memberCount: Math.max(0, c.memberCount - 1),
      challenges: c.challenges.map((ch) => (ch.joined ? leaveCh(ch) : ch)),
    }));
  });

  const toggleChallenge = (clubId: string, chId: string, joined: boolean) =>
    runBusy(chId, "Could not update challenge.", async () => {
      if (!joined) {
        const res = await joinClubChallenge(chId);
        patchClub(clubId, (c) => ({ ...c, challenges: c.challenges.map((x) => (x.id === chId ? res.challenge : x)) }));
        return;
      }
      await leaveClubChallenge(chId);
      patchClub(clubId, (c) => ({ ...c, challenges: c.challenges.map((x) => (x.id === chId ? leaveCh(x) : x)) }));
    });

  async function createChallenge(input: ClubChallengeInput): Promise<boolean> {
    setError(null);
    try {
      const res = await createClubChallenge(input);
      patchClub(input.clubId, (c) => ({ ...c, challenges: [res.challenge, ...c.challenges.filter((x) => x.id !== res.challenge.id)] }));
      return true;
    } catch (c) { setError(socialErrMsg(c, "Could not create challenge.")); return false; }
  }

  return { busyId, error, setError, toggleClub, toggleChallenge, createChallenge };
}
