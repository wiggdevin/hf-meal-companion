"use client";

import { useEffect, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import SearchField from "@/components/ui/SearchField";
import ClubCard from "@/components/social/ClubCard";
import {
  createClubChallenge,
  createSocialClub,
  getClubs,
  joinClubChallenge,
  joinSocialClub,
  leaveClubChallenge,
  leaveSocialClub,
} from "@/components/social/social-clubs-client";
import type { ChallengeMetricKind, ClubFocus, SocialClubView } from "@/lib/social/types";

const FOCUS_OPTIONS: readonly { id: ClubFocus | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "running", label: "Running" },
  { id: "strength", label: "Strength" },
  { id: "nutrition", label: "Nutrition" },
  { id: "hybrid", label: "Hybrid" },
  { id: "recovery", label: "Recovery" },
];

export default function ClubsPanel({
  viewerHandle,
  onReportClub,
}: {
  viewerHandle: string | null;
  onReportClub?: (club: SocialClubView) => void;
}) {
  const [clubs, setClubs] = useState<SocialClubView[]>([]);
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<ClubFocus | "all">("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [clubName, setClubName] = useState("");
  const [clubDesc, setClubDesc] = useState("");
  const [clubFocus, setClubFocus] = useState<ClubFocus>("hybrid");
  const [creating, setCreating] = useState(false);

  const requestKey = `${focus}:${query.trim()}`;
  const loading = settledKey !== requestKey;

  useEffect(() => {
    let live = true;
    void getClubs({
      q: query.trim() || undefined,
      focus: focus === "all" ? undefined : focus,
    })
      .then((res) => {
        if (!live) return;
        setClubs(res.clubs);
        setError(null);
      })
      .catch((cause) => {
        if (!live) return;
        setError(cause instanceof Error ? cause.message : "Could not load clubs.");
      })
      .finally(() => {
        if (live) setSettledKey(requestKey);
      });
    return () => { live = false; };
  }, [focus, query, requestKey]);

  async function handleCreateClub(event: FormEvent) {
    event.preventDefault();
    if (creating || clubName.trim().length < 2) return;
    setCreating(true);
    setError(null);
    try {
      const res = await createSocialClub({
        name: clubName.trim(),
        description: clubDesc.trim() || undefined,
        focus: clubFocus,
      });
      setClubs((prev) => [res.club, ...prev]);
      setClubName("");
      setClubDesc("");
      setCreateOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create club.");
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleClub(club: SocialClubView) {
    if (busyId) return;
    setBusyId(club.id);
    setError(null);
    try {
      if (club.joined) {
        await leaveSocialClub(club.id);
        setClubs((prev) =>
          prev.map((c) =>
            c.id === club.id
              ? {
                  ...c,
                  joined: false,
                  viewerRole: null,
                  memberCount: Math.max(0, c.memberCount - 1),
                  challenges: c.challenges.map((ch) =>
                    ch.joined
                      ? { ...ch, joined: false, participantCount: Math.max(0, ch.participantCount - 1) }
                      : ch,
                  ),
                }
              : c,
          ),
        );
      } else {
        const res = await joinSocialClub(club.id);
        setClubs((prev) => prev.map((c) => (c.id === club.id ? res.club : c)));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update club membership.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateChallenge(input: {
    clubId: string;
    title: string;
    summary?: string;
    metricKind: ChallengeMetricKind;
    startsOn: string;
    endsOn: string;
  }): Promise<boolean> {
    setError(null);
    try {
      const res = await createClubChallenge(input);
      setClubs((prev) =>
        prev.map((c) => (c.id === input.clubId ? { ...c, challenges: [res.challenge, ...c.challenges] } : c)),
      );
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create challenge.");
      return false;
    }
  }

  async function handleToggleChallenge(clubId: string, challengeId: string, joined: boolean) {
    if (busyId) return;
    setBusyId(challengeId);
    setError(null);
    try {
      if (joined) {
        await leaveClubChallenge(challengeId);
        setClubs((prev) =>
          prev.map((c) =>
            c.id === clubId
              ? {
                  ...c,
                  challenges: c.challenges.map((ch) =>
                    ch.id === challengeId
                      ? { ...ch, joined: false, participantCount: Math.max(0, ch.participantCount - 1) }
                      : ch,
                  ),
                }
              : c,
          ),
        );
      } else {
        const res = await joinClubChallenge(challengeId);
        setClubs((prev) =>
          prev.map((c) =>
            c.id === clubId
              ? { ...c, challenges: c.challenges.map((ch) => (ch.id === challengeId ? res.challenge : ch)) }
              : c,
          ),
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update challenge.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="flex flex-col gap-3" aria-label="Community clubs and challenges" data-testid="clubs-panel">
      <CardFrame as="div" size="md" title="Clubs & Challenges" meta="18+ adult groups · 07a">
        <div className="mt-2 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <p className="m-0 text-caption text-graphite">
              Join training or nutrition clubs and opt into voluntary challenges. Free-text chat stays
              off until 07b moderation launches.
            </p>
            <Button variant="secondary" size="sm" onClick={() => setCreateOpen((prev) => !prev)}>
              {createOpen ? "Close" : "New club"}
            </Button>
          </div>

          {error && <Notice tone="error" title={error} onDismiss={() => setError(null)} />}

          {createOpen && (
            <form onSubmit={(e) => { void handleCreateClub(e); }} className="flex flex-col gap-2.5 rounded-[16px] bg-fog p-3">
              <Field
                id="club-name"
                label="Club name"
                value={clubName}
                onChange={(e) => setClubName(e.target.value)}
                placeholder="Morning Tempo Crew"
              />
              <Field
                id="club-description"
                label="Description"
                value={clubDesc}
                onChange={(e) => setClubDesc(e.target.value)}
                placeholder="Easy aerobic miles and post-run breakfasts."
              />
              <div role="group" aria-label="Club focus" className="flex flex-wrap gap-1.5">
                {FOCUS_OPTIONS.filter((opt) => opt.id !== "all").map((opt) => (
                  <Chip
                    key={opt.id}
                    selected={clubFocus === opt.id}
                    onClick={() => setClubFocus(opt.id as ClubFocus)}
                  >
                    {opt.label}
                  </Chip>
                ))}
              </div>
              <Button type="submit" variant="primary" size="md" disabled={creating || clubName.trim().length < 2}>
                {creating ? "Creating…" : "Create club"}
              </Button>
            </form>
          )}

          <SearchField
            id="clubs-search"
            label="Search clubs"
            value={query}
            onValueChange={setQuery}
            placeholder="Search clubs by name or topic"
          />

          <div role="group" aria-label="Club focus filter" className="flex flex-wrap gap-1.5">
            {FOCUS_OPTIONS.map((opt) => (
              <Chip key={opt.id} selected={focus === opt.id} onClick={() => setFocus(opt.id)}>
                {opt.label}
              </Chip>
            ))}
          </div>

          {loading ? (
            <div className="h-28 rounded-[16px] bg-fog" role="status" aria-label="Loading clubs" />
          ) : clubs.length === 0 ? (
            <p className="m-0 rounded-[16px] bg-fog p-3 text-caption text-muted">
              No clubs match this filter yet. Start the first one above.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {clubs.map((club) => (
                <ClubCard
                  key={club.id}
                  club={club}
                  isCreator={viewerHandle !== null && viewerHandle === club.creatorHandle}
                  busyId={busyId}
                  onToggleClub={(target) => { void handleToggleClub(target); }}
                  onToggleChallenge={(cId, chId, joined) => { void handleToggleChallenge(cId, chId, joined); }}
                  onCreateChallenge={handleCreateChallenge}
                  onReportClub={onReportClub}
                />
              ))}
            </div>
          )}
        </div>
      </CardFrame>
    </section>
  );
}
