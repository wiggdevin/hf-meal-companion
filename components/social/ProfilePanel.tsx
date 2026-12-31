"use client";

import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import BlockedPeople from "@/components/social/BlockedPeople";
import { TribeChips } from "@/components/social/CommunityOptInCard";
import DmPreferencesCard from "@/components/social/DmPreferencesCard";
import { leaveSocialCommunity, qualityOrErrMsg, saveSocialProfile, socialErrMsg, toggleCircle,
  type SocialMeResponse } from "@/components/social/social-client";
import Button, { buttonClasses } from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import type { FlexMetric, SocialCircle, Tribe } from "@/lib/social/types";

const FLEX_META: { metric: FlexMetric; title: string; desc: string }[] = [
  { metric: "weight_milestone", title: "Weight trend",
    desc: "The change in your average weight, in steps, never the weight itself. Only members who share theirs can see it. It needs about six weeks of weigh-ins, three a week." },
  { metric: "avg_meal_cost", title: "Est. avg meal cost", desc: "Optional opt-in badge computed from your saved shopping & meal prices." },
  { metric: "active_streak", title: "Active streak", desc: "Optional opt-in badge computed from your recent logged days." },
];

export function LeaveCommunityControl({
  onLeft, disabled = false, onLeavingChange,
}: { onLeft?: () => void; disabled?: boolean; onLeavingChange?: (leaving: boolean) => void }) {
  const panelId = useId().replace(/:/g, "");
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (leaving || disabled) return;
    setLeaving(true); onLeavingChange?.(true); setError(null);
    try { await leaveSocialCommunity(); setOpen(false); onLeft?.(); }
    catch (c) { setError(socialErrMsg(c, "Please try again.")); }
    finally { setLeaving(false); onLeavingChange?.(false); }
  }

  return (
    <div className="flex flex-col gap-3" data-testid="leave-community-section">
      <Button
        type="button" variant="ghost" size="md" className="self-start" aria-expanded={open}
        aria-controls={`${panelId}-leave-confirm`} disabled={leaving || disabled}
        onClick={() => { setError(null); setOpen((p) => !p); }}
      >
        Leave the community
      </Button>
      <DisclosurePanel id={`${panelId}-leave-confirm`} open={open} keepMounted={false}>
      <div className="flex flex-col gap-3 rounded-[16px] bg-fog p-3">
        <p className="m-0 text-caption text-graphite">
          Other members stop seeing your profile and posts now. Nothing is deleted, and you can come back any time.
        </p>
        {error && <Notice tone="error" title="We could not confirm that you left. Check again.">{error}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="tertiary" size="md" disabled={leaving || disabled}
            onClick={() => { setOpen(false); setError(null); }}>Cancel</Button>
          <Button type="button" variant="danger" size="md" data-armed="true" disabled={leaving || disabled}
            status={leaving ? "pending" : "idle"} onClick={() => { void confirm(); }}>Leave now</Button>
        </div>
      </div>
      </DisclosurePanel>
    </div>
  );
}

export default function ProfilePanel({
  me, circles, onSaved, onCircleToggled, onLeft, onClose, blockChanges, onUnblocked, onYourPosts,
}: {
  me: SocialMeResponse; circles: SocialCircle[]; onSaved: (next: SocialMeResponse) => void;
  onCircleToggled: (circleId: string, joined: boolean) => void; onLeft?: () => void; onClose?: () => void;
  onYourPosts?: () => void; blockChanges?: number; onUnblocked?: (profileId: string) => void;
}) {
  const [draft, setDraft] = useState({
    displayName: me.profile?.displayName ?? "", bio: me.profile?.bio ?? "",
    tribe: (me.profile?.tribe ?? "sweet") as Tribe, city: me.profile?.city ?? "",
  });
  const [consents, setConsents] = useState<Record<FlexMetric, boolean>>({
    weight_milestone: Boolean(me.consents?.weight_milestone),
    avg_meal_cost: Boolean(me.consents?.avg_meal_cost),
    active_streak: Boolean(me.consents?.active_streak),
  });
  const [touched, setTouched] = useState<ReadonlySet<FlexMetric>>(new Set());
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busyCircleId, setBusyCircleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const badges = new Map([...(me.badges ?? []), ...(me.profile?.badges ?? [])].map((b) => [b.metric, b]));

  /** A chip goes on only when it was switched on here: another device may have switched it off since this screen opened. */
  const choices = () => Object.fromEntries(FLEX_META.flatMap(({ metric }) =>
    (consents[metric] && !touched.has(metric) ? [] : [[metric, consents[metric]]]))) as Partial<Record<FlexMetric, boolean>>;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (saving || leaving || !me.profile) return;
    setSaving(true); setError(null); setSavedNote(null);
    try {
      const updated = await saveSocialProfile({
        handle: me.profile.handle, displayName: draft.displayName.trim() || me.profile.displayName,
        bio: draft.bio.trim(), tribe: draft.tribe, city: draft.city.trim() || null, consents: choices(),
      });
      // The switches are locked during a save, so the answer covers every choice made here.
      if (updated.consents) setConsents({ ...updated.consents });
      setTouched(new Set());
      onSaved(updated); setSavedNote("Profile and Flex Chip settings saved.");
    } catch (c) { setError(qualityOrErrMsg(c, "Could not save profile.")); } finally { setSaving(false); }
  }

  async function handleToggleCircle(c: SocialCircle) {
    if (busyCircleId) return;
    setBusyCircleId(c.id); setError(null);
    try { await toggleCircle(c.id, !c.joined); onCircleToggled(c.id, !c.joined); }
    catch (err) { setError(socialErrMsg(err, "Could not update circle.")); }
    finally { setBusyCircleId(null); }
  }

  return (
    <CardFrame
      as="section" size="md" title={me.profile ? `@${me.profile.handle}` : "Your JADOS Profile"}
      meta="Profile, Tribe, Circles & opt-in Flex Chips"
      aside={onClose ? <Button variant="ghost" size="sm" onClick={onClose}>Done</Button> : undefined}
    >
      {me.reports !== undefined && <Link href="/community/review" className={buttonClasses({ variant: "secondary", block: true, className: "mt-3" })}>
        {me.reports ? `Reports to decide: ${me.reports}` : "Reports"}</Link>}
      {me.profile && onYourPosts && <Button variant="secondary" size="md" className="mt-3" onClick={onYourPosts}>See your posts</Button>}
      {me.profile && (
        <form onSubmit={(e) => { void handleSave(e); }} className="mt-3 flex flex-col gap-4">
          {error && <Notice tone="error" title={error} />}
          {savedNote && <Notice tone="success" title={savedNote} />}
          <div className="grid grid-cols-2 gap-3">
            <Field id="profile-display-name" label="Display name" value={draft.displayName}
              onChange={(e) => setDraft((d) => ({ ...d, displayName: e.target.value }))} placeholder="Your name" />
            <Field id="profile-city" label="City (optional)" value={draft.city}
              onChange={(e) => setDraft((d) => ({ ...d, city: e.target.value }))} placeholder="Los Angeles" />
          </div>
          <p className="m-0 text-tiny text-muted">Members can find you by this name and by your handle.</p>
          <TribeChips value={draft.tribe} onChange={(tribe) => setDraft((d) => ({ ...d, tribe }))}
            label="JADOS Tribe" ariaLabel="Profile tribe" />
          <label htmlFor="profile-bio" className="text-caption text-muted">Bio</label>
          <textarea id="profile-bio" rows={2} value={draft.bio}
            onChange={(e) => setDraft((d) => ({ ...d, bio: e.target.value }))}
            placeholder="What you cook, train for, or love in your tribe…"
            className="well min-h-11 w-full bg-transparent p-3 text-body-md text-charcoal outline-none placeholder:text-muted" />
          <div className="flex flex-col gap-2" data-testid="flex-chips-settings">
            <h3 className="m-0 text-caption font-semibold text-charcoal">Opt-in Flex Chips (all default OFF)</h3>
            <p className="m-0 text-tiny text-muted">Only share what you explicitly switch on. Badges show verified server numbers.</p>
            {FLEX_META.filter((item) => item.metric !== "weight_milestone" || !me.weightBadgeOff || me.consents?.weight_milestone).map((item) => {
              // Still listed when it was on before, so that it can be switched off for good.
              const off = item.metric === "weight_milestone" && me.weightBadgeOff;
              const on = consents[item.metric];
              const badge = badges.get(item.metric);
              return (
                <div key={item.metric} className="flex items-start justify-between gap-3 rounded-[16px] bg-fog p-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-caption font-medium text-charcoal">{item.title}</span>
                    <span className="text-tiny text-muted">{off ? "Your health answers turn this badge off. Nobody sees it." : item.desc}</span>
                    {on && !off && <Tag tone="sage" size="md">{badge ? badge.displayValue : "No badge yet"}</Tag>}
                  </div>
                  <Button variant={on ? "secondary" : "tertiary"} size="sm" role="switch" aria-checked={on}
                    aria-label={`Share ${item.title}`} disabled={saving || (off && !on)}
                    onClick={() => {
                      setTouched((prev) => new Set(prev).add(item.metric));
                      setConsents((prev) => ({ ...prev, [item.metric]: !prev[item.metric] }));
                    }}>
                    {on ? "On" : "Off"}
                  </Button>
                </div>
              );
            })}
          </div>
          {circles.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="m-0 text-caption font-semibold text-charcoal">Circles</h3>
              {circles.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-3 rounded-[16px] bg-fog p-3">
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-caption font-medium text-charcoal">{c.name}</span>
                    <span className="truncate text-tiny text-muted">{c.description}</span>
                  </div>
                  <Button variant={c.joined ? "secondary" : "tertiary"} size="sm" disabled={busyCircleId === c.id}
                    onClick={() => { void handleToggleCircle(c); }}>{c.joined ? "Joined" : "Join"}</Button>
                </div>
              ))}
            </div>
          )}
          <Button type="submit" variant="primary" block disabled={saving || leaving} status={saving ? "pending" : "idle"}>
            Save profile
          </Button>
        </form>
      )}
      {me.profile && <div className="mt-4 border-t border-hairline pt-4"><DmPreferencesCard /></div>}
      {me.profile && <div className="mt-4 border-t border-hairline pt-4"><BlockedPeople changes={blockChanges} onUnblocked={onUnblocked} /></div>}
      {me.socialOptedIn && (
        <div className={me.profile ? "mt-4 border-t border-hairline pt-4" : "mt-3"}>
          <LeaveCommunityControl onLeft={onLeft} disabled={saving} onLeavingChange={setLeaving} />
        </div>
      )}
    </CardFrame>
  );
}
