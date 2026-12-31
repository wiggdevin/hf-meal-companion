"use client";

import { useState, type FormEvent } from "react";
import { ChevronRight, Flag } from "lucide-react";
import { Kit, Runner } from "@/components/jados/Kit";
import { localIsoDate, type ClubChallengeInput } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import { resolveClubArt } from "@/lib/social/post-art";
import type { ChallengeMetricKind, SocialClubView } from "@/lib/social/types";

const METRICS: Record<ChallengeMetricKind, string> = {
  sessions: "Completed sessions",
  consistency_learning: "Consistency & learning",
  distance_km: "Distance (km)",
};
const initDraft = () => ({
  title: "", summary: "", metric: "sessions" as ChallengeMetricKind,
  startsOn: null as string | null, endsOn: null as string | null,
});

export default function ClubCard({
  club, isCreator, busyId, onToggleClub, onToggleChallenge, onCreateChallenge, onReportClub, onOpen,
}: {
  club: SocialClubView; isCreator: boolean; busyId: string | null;
  onToggleClub: (c: SocialClubView) => void;
  onToggleChallenge: (clubId: string, chId: string, joined: boolean) => void;
  onCreateChallenge: (input: ClubChallengeInput) => Promise<boolean>;
  onReportClub?: (c: SocialClubView) => void;
  /** Opens the page of the club. Without it, the card stands on that page. */
  onOpen?: (c: SocialClubView) => void;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState(initDraft);
  const [saving, setSaving] = useState(false);
  const art = resolveClubArt(club.focus);
  // Read when they are used: the card can stay on screen past midnight.
  const startsOn = () => draft.startsOn ?? localIsoDate(0);
  const endsOn = () => draft.endsOn ?? localIsoDate(14);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || draft.title.trim().length < 2) return;
    setSaving(true);
    try {
      const ok = await onCreateChallenge({
        clubId: club.id, title: draft.title.trim(), summary: draft.summary.trim() || undefined,
        metricKind: draft.metric, startsOn: startsOn(), endsOn: endsOn(),
      });
      if (ok) { setDraft(initDraft()); setFormOpen(false); }
    } finally { setSaving(false); }
  }

  return (
    <article className="club-card-editorial">
      <div className="club-card-banner">
        {art.kind === "runner" ? (
          <div className="club-card-banner-img" aria-hidden="true"><Kit screen="community"><Runner /></Kit></div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- local static club art
          <img src={art.src} alt="" aria-hidden="true" className="club-card-banner-img" />
        )}
        <div className="club-card-banner-meta">
          <span className="club-card-focus-pill">{club.focus}</span>
          <span className="club-card-members-pill">
            {club.memberCount} {club.memberCount === 1 ? "member" : "members"} · @{club.creatorHandle}
          </span>
        </div>
      </div>
      <div className="club-card-body">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-body-md font-semibold text-charcoal">
              {onOpen ? (
                <button type="button" className="tap -my-2 flex min-h-11 items-center gap-1 text-left" onClick={() => onOpen(club)}>
                  {club.name}<ChevronRight size={16} className="shrink-0" aria-hidden="true" />
                </button>
              ) : club.name}
            </h3>
            {club.description && <p className="m-0 text-caption text-graphite">{club.description}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!isCreator && onReportClub && (
              <Button variant="ghost" size="sm" aria-label={`Report club ${club.name}`} onClick={() => onReportClub(club)}>
                <Flag size={14} aria-hidden="true" />
              </Button>
            )}
            <Button variant={club.joined ? "secondary" : "primary"} size="sm"
              disabled={busyId !== null} onClick={() => onToggleClub(club)}>{club.joined ? "Leave" : "Join"}</Button>
          </div>
        </div>
        {club.challenges.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-hairline pt-2">
            {club.challenges.map((ch) => (
              <div key={ch.id} className="flex items-center justify-between gap-2">
                <div className="flex flex-col">
                  <span className="text-caption font-medium text-charcoal">{ch.title}</span>
                  <span className="text-tiny text-muted">
                    {METRICS[ch.metricKind]} · {ch.startsOn} → {ch.endsOn} · {ch.participantCount} joined
                  </span>
                </div>
                <Button variant={ch.joined ? "secondary" : "tertiary"} size="sm"
                  disabled={!club.joined || busyId !== null}
                  onClick={() => onToggleChallenge(club.id, ch.id, ch.joined)}>{ch.joined ? "Leave" : "Join"}</Button>
              </div>
            ))}
          </div>
        )}
        {club.joined && (
          <div className="flex flex-col gap-2 border-t border-hairline pt-2">
            <Button variant="ghost" size="md" className="self-start" aria-expanded={formOpen}
              aria-controls={`club-challenge-form-${club.id}`} onClick={() => setFormOpen((p) => !p)}>
              {formOpen ? "Cancel challenge" : "+ Start a challenge"}
            </Button>
            {formOpen && (
              <form id={`club-challenge-form-${club.id}`} onSubmit={(e) => { void handleSubmit(e); }} className="flex flex-col gap-2">
                <Field
                  id={`ch-title-${club.id}`} label="Challenge title" value={draft.title}
                  onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} placeholder="10 steady sessions in 14 days"
                />
                <Field
                  id={`ch-summary-${club.id}`} label="Summary (optional)" value={draft.summary}
                  onChange={(e) => setDraft((d) => ({ ...d, summary: e.target.value }))} placeholder="Consistency over intensity."
                />
                <div role="group" aria-label="Challenge metric" className="flex flex-wrap gap-1.5">
                  {(Object.keys(METRICS) as ChallengeMetricKind[]).map((k) => (
                    <Chip key={k} selected={draft.metric === k} onClick={() => setDraft((d) => ({ ...d, metric: k }))}>{METRICS[k]}</Chip>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field id={`ch-start-${club.id}`} label="Starts" type="date" value={startsOn()}
                    onChange={(e) => setDraft((d) => ({ ...d, startsOn: e.target.value }))} />
                  <Field id={`ch-end-${club.id}`} label="Ends" type="date" value={endsOn()}
                    onChange={(e) => setDraft((d) => ({ ...d, endsOn: e.target.value }))} />
                </div>
                <Button type="submit" variant="primary" size="sm" disabled={saving || draft.title.trim().length < 2}>
                  {saving ? "Saving…" : "Create challenge"}
                </Button>
              </form>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
