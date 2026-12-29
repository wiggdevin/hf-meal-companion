"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import ClubCard from "@/components/social/ClubCard";
import { createClubChallenge, createSocialClub, getClubs, joinClubChallenge, joinSocialClub, leaveClubChallenge, leaveSocialClub,
  socialErrMsg, type ClubChallengeInput } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import SearchField from "@/components/ui/SearchField";
import type { ClubFocus, SocialChallengeView, SocialClubView } from "@/lib/social/types";

const FOCUS_OPTS: readonly { id: ClubFocus | "all"; label: string }[] = [
  { id: "all", label: "All" }, { id: "running", label: "Running" }, { id: "strength", label: "Strength" },
  { id: "nutrition", label: "Nutrition" }, { id: "hybrid", label: "Hybrid" }, { id: "recovery", label: "Recovery" },
];
const leaveCh = (ch: SocialChallengeView) => ({ ...ch, joined: false, participantCount: Math.max(0, ch.participantCount - 1) });

export default function ClubsPanel({
  viewerHandle, onReportClub,
}: { viewerHandle: string | null; onReportClub?: (club: SocialClubView) => void }) {
  const [clubs, setClubs] = useState<SocialClubView[]>([]);
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<ClubFocus | "all">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState({ name: "", desc: "", focus: "hybrid" as ClubFocus });
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [more, setMore] = useState<"idle" | "loading" | "failed">("idle");
  // Moves when a first page is asked for and when it lands. A next page asked for before either is dropped.
  const loads = useRef(0);

  const search = query.trim();
  const requestKey = `${focus}:${search}:${attempt}`;
  const reload = () => setAttempt((n) => n + 1);
  const patchClub = (id: string, fn: (c: SocialClubView) => SocialClubView) =>
    setClubs((prev) => prev.map((c) => (c.id === id ? fn(c) : c)));

  const filters = { q: search || undefined, focus: focus === "all" ? undefined : focus };

  useEffect(() => {
    let live = true;
    loads.current += 1;
    void getClubs({ q: search || undefined, focus: focus === "all" ? undefined : focus })
      .then((res) => {
        if (!live) return;
        loads.current += 1;
        setClubs(res.clubs); setNext(res.next); setMore("idle"); setError(null); setLoadError(null);
      })
      .catch((c) => { if (live) setLoadError(socialErrMsg(c, "Could not load clubs.")); })
      .finally(() => { if (live) setSettledKey(requestKey); });
    return () => { live = false; };
  }, [focus, search, requestKey]);

  async function showMore() {
    if (next === null || more === "loading") return;
    setMore("loading");
    const load = loads.current;
    try {
      const res = await getClubs({ ...filters, after: next });
      if (loads.current !== load) return;
      setClubs((prev) => [...prev, ...res.clubs.filter((c) => !prev.some((p) => p.id === c.id))]);
      setNext(res.next); setMore("idle");
    } catch { if (loads.current === load) setMore("failed"); }
  }

  async function runBusy(id: string, fb: string, fn: () => Promise<void>) {
    if (busyId) return;
    setBusyId(id); setError(null);
    try { await fn(); } catch (c) { setError(socialErrMsg(c, fb)); } finally { setBusyId(null); }
  }

  async function handleCreateClub(e: FormEvent) {
    e.preventDefault();
    if (creating || draft.name.trim().length < 2) return;
    setCreating(true); setError(null); setMade(null);
    try {
      const res = await createSocialClub({ name: draft.name.trim(), description: draft.desc.trim() || undefined, focus: draft.focus });
      setClubs((prev) => [res.club, ...prev.filter((c) => c.id !== res.club.id)]);
      setDraft({ name: "", desc: "", focus: "hybrid" }); setCreateOpen(false); setMade(res.club.name);
      if (loadError) reload();
    } catch (c) { setError(socialErrMsg(c, "Could not create club.")); } finally { setCreating(false); }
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

  return (
    <section className="flex flex-col gap-3" aria-label="Community clubs and challenges" data-testid="clubs-panel">
      <CardFrame as="div" size="md" title="Clubs & Challenges" meta="18+ adult groups · 07a">
        <div className="mt-2 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <p className="m-0 text-caption text-graphite">
              Join training or nutrition clubs and opt into voluntary challenges. Free-text chat stays off until 07b moderation launches.
            </p>
            <Button variant="secondary" size="sm" onClick={() => setCreateOpen((p) => !p)}>{createOpen ? "Close" : "New club"}</Button>
          </div>
          {error && (
            <Notice tone="error" title={error} onDismiss={() => setError(null)} />
          )}
          {made && <Notice tone="success" title={`Created ${made}.`} onDismiss={() => setMade(null)} />}
          {createOpen && (
            <form onSubmit={(e) => { void handleCreateClub(e); }} className="flex flex-col gap-2.5 rounded-[16px] bg-fog p-3">
              <Field id="club-name" label="Club name" value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder="Morning Tempo Crew" />
              <Field id="club-description" label="Description" value={draft.desc}
                onChange={(e) => setDraft((d) => ({ ...d, desc: e.target.value }))}
                placeholder="Easy aerobic miles and post-run breakfasts." />
              <div role="group" aria-label="Club focus" className="flex flex-wrap gap-1.5">
                {FOCUS_OPTS.filter((o) => o.id !== "all").map((o) => (
                  <Chip key={o.id} selected={draft.focus === o.id} onClick={() => setDraft((d) => ({ ...d, focus: o.id as ClubFocus }))}>
                    {o.label}
                  </Chip>
                ))}
              </div>
              <Button type="submit" variant="primary" size="md" disabled={creating || draft.name.trim().length < 2}>
                {creating ? "Creating…" : "Create club"}
              </Button>
            </form>
          )}
          <SearchField id="clubs-search" label="Search clubs" value={query}
            onValueChange={setQuery} placeholder="Search clubs by name or topic" />
          <div role="group" aria-label="Club focus filter" className="flex flex-wrap gap-1.5">
            {FOCUS_OPTS.map((o) => <Chip key={o.id} selected={focus === o.id} onClick={() => setFocus(o.id)}>{o.label}</Chip>)}
          </div>
          {settledKey !== requestKey ? (
            <div className="h-28 rounded-[16px] bg-fog" role="status" aria-label="Loading clubs" />
          ) : loadError ? (
            <Notice tone="error" title={loadError} action={{ label: "Try again", onClick: reload }} />
          ) : clubs.length === 0 && next === null ? (
            <p className="m-0 rounded-[16px] bg-fog p-3 text-caption text-muted">
              No clubs match this filter yet. Start the first one above.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {clubs.map((club) => (
                <ClubCard
                  key={club.id} club={club} isCreator={viewerHandle !== null && viewerHandle === club.creatorHandle}
                  busyId={busyId} onToggleClub={(t) => { void toggleClub(t); }}
                  onToggleChallenge={(cId, chId, j) => { void toggleChallenge(cId, chId, j); }}
                  onCreateChallenge={createChallenge} onReportClub={onReportClub}
                />
              ))}
            </div>
          )}
          {settledKey === requestKey && !loadError && next !== null && (
            <Button variant="secondary" size="sm" disabled={more === "loading"} onClick={() => { void showMore(); }}>
              {more === "failed" ? "Could not load more. Try again" : more === "loading" ? "Loading…" : "Show more clubs"}
            </Button>
          )}
        </div>
      </CardFrame>
    </section>
  );
}
