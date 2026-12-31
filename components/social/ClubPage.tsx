"use client";

import { useState } from "react";
import { UserPlus } from "lucide-react";
import { Avatar, Kit } from "@/components/jados/Kit";
import ClubCard from "@/components/social/ClubCard";
import ClubEvents from "@/components/social/ClubEvents";
import type { ReportTarget } from "@/components/social/ReportSheet";
import { useClubActions } from "@/components/social/useClubActions";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import type { ClubMember, SocialClubView } from "@/lib/social/types";

/** A club that the posts of its members stand under. Until the answer is in, or when the club is gone, it holds the way back only. */
export default function ClubPage({ slug, club, members, viewerHandle, onBack, onChange, onMembership, onDoubt, onOpenPerson, onReport }: {
  slug: string; club: SocialClubView | null; members: readonly ClubMember[]; viewerHandle: string | null; onBack: () => void;
  onChange: (id: string, fn: (c: SocialClubView) => SocialClubView) => void;
  /** Joining or leaving changes what the viewer may see here. */
  onMembership: () => void;
  /** What is shown of the events can be old: a change was not answered, or they could not be read before. The club is read again. */
  onDoubt?: () => void;
  onOpenPerson: (handle: string) => void; onReport: (target: ReportTarget) => void;
}) {
  const { busyId, error, setError, toggleClub, toggleChallenge, showCount, createChallenge } = useClubActions(onChange), plans = useClubActions(onChange, onDoubt);
  const [said, setSaid] = useState<{ tone: "success" | "info"; text: string } | null>(null);

  async function invite({ name, slug }: SocialClubView) {
    const url = `${window.location.origin}/community?club=${slug}`, text = `Join “${name}” in JADOS Community. It is for adults (18+).`;
    setSaid(null);
    if (typeof navigator.share === "function") {
      try { await navigator.share({ title: name, text, url }); return; }
      catch (c) { if ((c as { name?: unknown } | null)?.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url); setSaid({ tone: "success", text: "The invite link is copied." }); }
    catch { setSaid({ tone: "info", text: `Copy this link: ${url}` }); }
  }

  return (
    <div id="community-club" role="region" aria-label={`Club ${club?.name ?? slug.replace(/-/g, " ")}`} tabIndex={-1}
      className="order-first flex flex-col gap-3 px-3.5 pb-3 outline-none">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="md" onClick={onBack}>All clubs</Button>
        {club && <Button variant="secondary" size="md" leading={<UserPlus size={16} aria-hidden="true" />} onClick={() => { void invite(club); }}>Invite</Button>}
      </div>
      {said && <Notice tone={said.tone} title={said.text} className="break-words" onDismiss={() => setSaid(null)} />}
      {error && <Notice tone="error" title={error} onDismiss={() => setError(null)} />}
      {club && <>
        <ClubCard
          club={club} isCreator={viewerHandle !== null && viewerHandle === club.creatorHandle} busyId={busyId}
          onToggleClub={(c) => { void toggleClub(c).then((ok) => { if (ok) onMembership(); }); }}
          onToggleChallenge={(cId, chId, joined) => { void toggleChallenge(cId, chId, joined); }}
          onShowCount={(cId, ch, shown) => { void showCount(cId, ch, shown); }} onCreateChallenge={createChallenge}
          onReportClub={(c) => onReport({ targetKind: "club", targetId: c.id, label: `club "${c.name}"` })}
          reportChallenge={(ch) => (ch.createdByHandle === viewerHandle ? undefined : () => onReport({ targetKind: "challenge", targetId: ch.id, label: `challenge "${ch.title}"` }))}
        />
        {club.joined && club.events !== undefined && <ClubEvents clubId={club.id} events={club.events} busy={plans.busyId !== null} error={plans.error} onErrorSeen={() => plans.setError(null)}
          onCreate={async (input) => { const ok = await plans.createEvent(input); if (ok && !club.events) onDoubt?.(); return ok; }}
          onGo={(id, going) => { void plans.toggleEvent(club.id, id, going); }} onCancel={(id) => plans.cancelEvent(club.id, id)}
          onReport={(e) => onReport({ targetKind: "event", targetId: e.id, label: `event "${e.title}"` })} />}
        {club.joined ? members.length > 0 && (
          <Disclosure title="Members" count={club.memberCount}>
            <ul className="m-0 flex list-none flex-col p-0" aria-label={`Members of ${club.name}`}>
              {members.map((m) => (
                <li key={m.publicProfileId}>
                  <button type="button" className="tap flex min-h-11 w-full items-center gap-3 text-left" onClick={() => onOpenPerson(m.handle)}>
                    <Kit className="size-11 shrink-0"><Avatar seed={m.publicProfileId} /></Kit>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-caption font-medium text-charcoal">{m.displayName}</span>
                      <span className="truncate text-tiny text-muted">@{m.handle}{m.role === "owner" ? " · Started the club" : ""}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {club.memberCount > members.length && <p className="m-0 pt-2 text-tiny text-muted">And {club.memberCount - members.length} more.</p>}
          </Disclosure>
        ) : (
          <p className="m-0 text-caption text-graphite">Join to see who is in the club and what they post. The other members see you too.</p>
        )}
      </>}
    </div>
  );
}
