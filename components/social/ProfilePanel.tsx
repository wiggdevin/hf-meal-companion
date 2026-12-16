"use client";

import { useId, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import DmPreferencesCard from "@/components/social/DmPreferencesCard";
import {
  isQualityGateError,
  leaveSocialCommunity,
  saveSocialProfile,
  toggleCircle,
  type SocialMeResponse,
} from "@/components/social/social-client";
import {
  JADAS_QUALITY_GATE_MESSAGE,
  type FlexMetric,
  type SocialCircle,
  type Tribe,
} from "@/lib/social/types";

const FLEX_METRIC_META: {
  metric: FlexMetric;
  title: string;
  description: string;
}[] = [
  {
    metric: "weight_milestone",
    title: "Weight milestone",
    description: "Optional opt-in badge computed from your verified JADOS weigh-ins.",
  },
  {
    metric: "avg_meal_cost",
    title: "Est. avg meal cost",
    description: "Optional opt-in badge computed from your saved shopping & meal prices.",
  },
  {
    metric: "active_streak",
    title: "Active streak",
    description: "Optional opt-in badge computed from your recent logged days.",
  },
];

export function LeaveCommunityControl({
  onLeft,
  disabled = false,
  onLeavingChange,
}: {
  onLeft?: () => void;
  disabled?: boolean;
  onLeavingChange?: (leaving: boolean) => void;
}) {
  const panelId = useId().replace(/:/g, "");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  async function handleConfirmLeave() {
    if (leaving || disabled) return;
    setLeaving(true);
    onLeavingChange?.(true);
    setLeaveError(null);
    try {
      await leaveSocialCommunity();
      setConfirmOpen(false);
      onLeft?.();
    } catch (cause) {
      setLeaveError(
        cause instanceof Error && cause.message
          ? cause.message
          : "Please try again.",
      );
    } finally {
      setLeaving(false);
      onLeavingChange?.(false);
    }
  }

  return (
    <div className="flex flex-col gap-3" data-testid="leave-community-section">
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="md"
          aria-expanded={confirmOpen}
          aria-controls={`${panelId}-leave-confirm`}
          disabled={leaving || disabled}
          onClick={() => {
            setLeaveError(null);
            setConfirmOpen((prev) => !prev);
          }}
        >
          Leave the community
        </Button>
      </div>

      <DisclosurePanel
        id={`${panelId}-leave-confirm`}
        open={confirmOpen}
        keepMounted={false}
      >
        <div className="flex flex-col gap-3 rounded-[16px] bg-fog p-3">
          <p className="m-0 text-caption text-graphite">
            Other members stop seeing your profile and posts now. Nothing is deleted, and you can
            come back any time.
          </p>
          {leaveError && (
            <Notice tone="error" title="We could not confirm that you left. Check again.">
              {leaveError}
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="tertiary"
              size="md"
              disabled={leaving || disabled}
              onClick={() => {
                setConfirmOpen(false);
                setLeaveError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="md"
              data-armed="true"
              disabled={leaving || disabled}
              status={leaving ? "pending" : "idle"}
              onClick={() => { void handleConfirmLeave(); }}
            >
              Leave now
            </Button>
          </div>
        </div>
      </DisclosurePanel>
    </div>
  );
}

export default function ProfilePanel({
  me,
  circles,
  onSaved,
  onCircleToggled,
  onLeft,
  onClose,
}: {
  me: SocialMeResponse;
  circles: SocialCircle[];
  onSaved: (next: SocialMeResponse) => void;
  onCircleToggled: (circleId: string, joined: boolean) => void;
  onLeft?: () => void;
  onClose?: () => void;
}) {
  const [displayName, setDisplayName] = useState(me.profile?.displayName ?? "");
  const [bio, setBio] = useState(me.profile?.bio ?? "");
  const [tribe, setTribe] = useState<Tribe>(me.profile?.tribe ?? "sweet");
  const [city, setCity] = useState(me.profile?.city ?? "");
  const [consents, setConsents] = useState<Record<FlexMetric, boolean>>({
    weight_milestone: Boolean(me.consents?.weight_milestone),
    avg_meal_cost: Boolean(me.consents?.avg_meal_cost),
    active_streak: Boolean(me.consents?.active_streak),
  });
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busyCircleId, setBusyCircleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const badgeByMetric = new Map(
    [...(me.badges ?? []), ...(me.profile?.badges ?? [])].map((b) => [b.metric, b]),
  );

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (saving || leaving || !me.profile) return;
    setSaving(true);
    setError(null);
    setSavedNote(null);
    try {
      const updated = await saveSocialProfile({
        handle: me.profile.handle,
        displayName: displayName.trim() || me.profile.displayName,
        bio: bio.trim(),
        tribe,
        city: city.trim() || null,
        consents,
      });
      onSaved(updated);
      setSavedNote("Profile and Flex Chip settings saved.");
    } catch (cause) {
      if (isQualityGateError(cause)) {
        setError(cause.message || JADAS_QUALITY_GATE_MESSAGE);
      } else {
        setError(cause instanceof Error ? cause.message : "Could not save profile.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleCircle(circle: SocialCircle) {
    if (busyCircleId) return;
    setBusyCircleId(circle.id);
    setError(null);
    try {
      const nextJoined = !circle.joined;
      await toggleCircle(circle.id, nextJoined);
      onCircleToggled(circle.id, nextJoined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update circle.");
    } finally {
      setBusyCircleId(null);
    }
  }

  return (
    <CardFrame
      as="section"
      size="md"
      title={me.profile ? `@${me.profile.handle}` : "Your JADOS Profile"}
      meta="Profile, Tribe, Circles & opt-in Flex Chips"
      aside={
        onClose ? (
          <Button variant="ghost" size="sm" onClick={onClose}>
            Done
          </Button>
        ) : undefined
      }
    >
      {me.profile && (
        <form onSubmit={(e) => { void handleSave(e); }} className="mt-3 flex flex-col gap-4">
          {error && <Notice tone="error" title={error} />}
          {savedNote && <Notice tone="success" title={savedNote} />}

          <div className="grid grid-cols-2 gap-3">
            <Field
              id="profile-display-name"
              label="Display name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
            />
            <Field
              id="profile-city"
              label="City (optional)"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Los Angeles"
            />
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-caption text-muted">JADOS Tribe</span>
            <div role="group" aria-label="Profile tribe" className="pill-in flex gap-1.5 rounded-full p-1">
              <Chip selected={tribe === "sweet"} onClick={() => setTribe("sweet")}>
                Just A Dash Of Sugar
              </Chip>
              <Chip selected={tribe === "salty"} onClick={() => setTribe("salty")}>
                Just A Dash Of Salt
              </Chip>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="profile-bio" className="text-caption text-muted">
              Bio
            </label>
            <textarea
              id="profile-bio"
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="What you cook, train for, or love in your tribe…"
              className="well min-h-11 w-full bg-transparent p-3 text-body-md text-charcoal outline-none placeholder:text-muted"
            />
          </div>

          <div className="flex flex-col gap-2" data-testid="flex-chips-settings">
            <div className="flex flex-col gap-0.5">
              <h3 className="m-0 text-caption font-semibold text-charcoal">
                Opt-in Flex Chips (all default OFF)
              </h3>
              <p className="m-0 text-tiny text-muted">
                Only share what you explicitly switch on. Badges show verified server numbers.
              </p>
            </div>
            {FLEX_METRIC_META.map((item) => {
              const enabled = consents[item.metric];
              const badge = badgeByMetric.get(item.metric);
              return (
                <div
                  key={item.metric}
                  className="flex items-start justify-between gap-3 rounded-[16px] bg-fog p-3"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-caption font-medium text-charcoal">{item.title}</span>
                    <span className="text-tiny text-muted">{item.description}</span>
                    {enabled && (
                      <div className="pt-1">
                        <Tag tone="sage" size="md">
                          {badge ? badge.displayValue : "Verified preview pending logs"}
                        </Tag>
                      </div>
                    )}
                  </div>
                  <Button
                    variant={enabled ? "secondary" : "tertiary"}
                    size="sm"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={`Share ${item.title}`}
                    onClick={() =>
                      setConsents((prev) => ({ ...prev, [item.metric]: !prev[item.metric] }))
                    }
                  >
                    {enabled ? "On" : "Off"}
                  </Button>
                </div>
              );
            })}
          </div>

          {circles.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="m-0 text-caption font-semibold text-charcoal">Circles</h3>
              <div className="flex flex-col gap-2">
                {circles.map((circle) => (
                  <div
                    key={circle.id}
                    className="flex items-center justify-between gap-3 rounded-[16px] bg-fog p-3"
                  >
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate text-caption font-medium text-charcoal">
                        {circle.name}
                      </span>
                      <span className="truncate text-tiny text-muted">{circle.description}</span>
                    </div>
                    <Button
                      variant={circle.joined ? "secondary" : "tertiary"}
                      size="sm"
                      disabled={busyCircleId === circle.id}
                      onClick={() => { void handleToggleCircle(circle); }}
                    >
                      {circle.joined ? "Joined" : "Join"}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            block
            disabled={saving || leaving}
            status={saving ? "pending" : "idle"}
          >
            Save profile
          </Button>
        </form>
      )}

      {me.profile && (
        <div className="mt-4 border-t border-hairline pt-4">
          <DmPreferencesCard />
        </div>
      )}

      {me.socialOptedIn && (
        <div className={me.profile ? "mt-4 border-t border-hairline pt-4" : "mt-3"}>
          <LeaveCommunityControl
            onLeft={onLeft}
            disabled={saving}
            onLeavingChange={setLeaving}
          />
        </div>
      )}
    </CardFrame>
  );
}
