"use client";

import { useState, type FormEvent } from "react";
import { Flag } from "lucide-react";
import { Kit, Runner } from "@/components/jados/Kit";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import { resolveClubArt } from "@/lib/social/post-art";
import type { ChallengeMetricKind, SocialClubView } from "@/lib/social/types";

const METRIC_LABELS: Record<ChallengeMetricKind, string> = {
  sessions: "Completed sessions",
  consistency_learning: "Consistency & learning",
  distance_km: "Distance (km)",
};

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function ClubCard({
  club,
  isCreator,
  busyId,
  onToggleClub,
  onToggleChallenge,
  onCreateChallenge,
  onReportClub,
}: {
  club: SocialClubView;
  isCreator: boolean;
  busyId: string | null;
  onToggleClub: (club: SocialClubView) => void;
  onToggleChallenge: (clubId: string, challengeId: string, joined: boolean) => void;
  onCreateChallenge: (input: {
    clubId: string;
    title: string;
    summary?: string;
    metricKind: ChallengeMetricKind;
    startsOn: string;
    endsOn: string;
  }) => Promise<boolean>;
  onReportClub?: (club: SocialClubView) => void;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [metric, setMetric] = useState<ChallengeMetricKind>("sessions");
  const [startsOn, setStartsOn] = useState(todayIso);
  const [endsOn, setEndsOn] = useState(() => addDaysIso(14));
  const [saving, setSaving] = useState(false);
  const art = resolveClubArt(club.focus);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving || title.trim().length < 2) return;
    setSaving(true);
    try {
      const ok = await onCreateChallenge({
        clubId: club.id,
        title: title.trim(),
        summary: summary.trim() || undefined,
        metricKind: metric,
        startsOn,
        endsOn,
      });
      if (ok) {
        setTitle("");
        setSummary("");
        setFormOpen(false);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="club-card-editorial">
      <div className="club-card-banner">
        {art.kind === "runner" ? (
          <div className="club-card-banner-img" aria-hidden="true">
            <Kit screen="community">
              <Runner />
            </Kit>
          </div>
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
            <h3 className="m-0 text-body-md font-semibold text-charcoal">{club.name}</h3>
            {club.description && <p className="m-0 text-caption text-graphite">{club.description}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!isCreator && onReportClub && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Report club ${club.name}`}
                onClick={() => onReportClub(club)}
              >
                <Flag size={14} aria-hidden="true" />
              </Button>
            )}
            <Button
              variant={club.joined ? "secondary" : "primary"}
              size="sm"
              disabled={busyId === club.id}
              onClick={() => onToggleClub(club)}
            >
              {club.joined ? "Leave" : "Join"}
            </Button>
          </div>
        </div>

        {club.challenges.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-hairline pt-2">
            {club.challenges.map((ch) => (
              <div key={ch.id} className="flex items-center justify-between gap-2">
                <div className="flex flex-col">
                  <span className="text-caption font-medium text-charcoal">{ch.title}</span>
                  <span className="text-tiny text-muted">
                    {METRIC_LABELS[ch.metricKind]} · {ch.startsOn} → {ch.endsOn} · {ch.participantCount} joined
                  </span>
                </div>
                <Button
                  variant={ch.joined ? "secondary" : "tertiary"}
                  size="sm"
                  disabled={!club.joined || busyId === ch.id}
                  onClick={() => onToggleChallenge(club.id, ch.id, ch.joined)}
                >
                  {ch.joined ? "Leave" : "Join"}
                </Button>
              </div>
            ))}
          </div>
        )}

        {club.joined && (
          <div className="flex flex-col gap-2 border-t border-hairline pt-2">
            <Button
              variant="ghost"
              size="md"
              className="self-start"
              aria-expanded={formOpen}
              aria-controls={`club-challenge-form-${club.id}`}
              onClick={() => setFormOpen((prev) => !prev)}
            >
              {formOpen ? "Cancel challenge" : "+ Start a challenge"}
            </Button>
            {formOpen && (
              <form
                id={`club-challenge-form-${club.id}`}
                onSubmit={(e) => { void handleSubmit(e); }}
                className="flex flex-col gap-2"
              >
                <Field
                  id={`ch-title-${club.id}`}
                  label="Challenge title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="10 steady sessions in 14 days"
                />
                <Field
                  id={`ch-summary-${club.id}`}
                  label="Summary (optional)"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Consistency over intensity."
                />
                <div role="group" aria-label="Challenge metric" className="flex flex-wrap gap-1.5">
                  {(Object.keys(METRIC_LABELS) as ChallengeMetricKind[]).map((kind) => (
                    <Chip key={kind} selected={metric === kind} onClick={() => setMetric(kind)}>
                      {METRIC_LABELS[kind]}
                    </Chip>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field
                    id={`ch-start-${club.id}`}
                    label="Starts"
                    type="date"
                    value={startsOn}
                    onChange={(e) => setStartsOn(e.target.value)}
                  />
                  <Field
                    id={`ch-end-${club.id}`}
                    label="Ends"
                    type="date"
                    value={endsOn}
                    onChange={(e) => setEndsOn(e.target.value)}
                  />
                </div>
                <Button type="submit" variant="primary" size="sm" disabled={saving || title.trim().length < 2}>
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
