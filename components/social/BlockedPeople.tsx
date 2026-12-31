"use client";

import { useEffect, useId, useState } from "react";
import { getBlockedPeople, socialErrMsg, unblockPerson } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import type { BlockedPerson } from "@/lib/social/types";

export default function BlockedPeople({ changes = 0, onUnblocked }: {
  /** Goes up with each block or unblock made outside this list, so an open list is read again. */
  changes?: number; onUnblocked?: (profileId: string) => void;
}) {
  const panelId = useId().replace(/:/g, "");
  const [open, setOpen] = useState(false);
  const [people, setPeople] = useState<BlockedPerson[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    getBlockedPeople().then((r) => { if (live) setPeople(r.people); })
      .catch((c) => { if (live) setError(socialErrMsg(c, "Could not load blocked accounts.")); });
    return () => { live = false; };
  }, [open, changes]);

  async function unblock(id: string) {
    setBusy(id); setError(null);
    try {
      await unblockPerson(id);
      setPeople((p) => p && p.filter((x) => x.publicProfileId !== id));
      onUnblocked?.(id);
    } catch (c) { setError(socialErrMsg(c, "Could not unblock account.")); } finally { setBusy(null); }
  }

  return (
    <div className="flex flex-col gap-3">
      <Button type="button" variant="ghost" size="md" className="self-start" aria-expanded={open} aria-controls={panelId}
        onClick={() => { setError(null); setOpen((p) => !p); }}>Blocked accounts</Button>
      <DisclosurePanel id={panelId} open={open} keepMounted={false}>
        <div className="flex flex-col gap-2">
          {error && <Notice tone="error" title={error} />}
          {!people && !error && <p className="m-0 text-caption text-muted" role="status">Loading…</p>}
          {people?.length === 0 && <p className="m-0 text-caption text-muted">You have not blocked anyone.</p>}
          {people?.map((p) => {
            const name = p.handle ? `@${p.handle}` : "A member who left";
            return (
              <div key={p.publicProfileId} className="flex items-center justify-between gap-3 rounded-[16px] bg-fog p-3">
                <span className="min-w-0 truncate text-caption font-medium text-charcoal">{name}</span>
                <Button type="button" variant="secondary" size="sm" aria-label={`Unblock ${name}`} disabled={busy !== null}
                  onClick={() => { void unblock(p.publicProfileId); }}>Unblock</Button>
              </div>
            );
          })}
        </div>
      </DisclosurePanel>
    </div>
  );
}
