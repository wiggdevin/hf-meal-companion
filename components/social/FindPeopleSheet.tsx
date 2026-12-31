"use client";

import { useEffect, useState } from "react";
import { Avatar, Kit } from "@/components/jados/Kit";
import Sheet from "@/components/Sheet";
import { findPeople, socialErrMsg } from "@/components/social/social-client";
import Notice from "@/components/ui/Notice";
import SearchField from "@/components/ui/SearchField";
import type { FoundPerson } from "@/lib/social/types";

const TYPING_MS = 250;
type Found = { q: string; people: FoundPerson[]; more?: boolean; error: string | null };

export default function FindPeopleSheet({ onOpen, onClose }: { onOpen: (handle: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [attempt, setAttempt] = useState(0);
  const q = typed.trim().replace(/^@/, "");

  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      findPeople(q).then((r) => { if (live) setFound({ q, people: r.people, more: r.more, error: null }); })
        .catch((c) => { if (live) setFound({ q, people: [], error: socialErrMsg(c, "Could not search for people.") }); });
    }, q ? TYPING_MS : 0);
    return () => { live = false; clearTimeout(wait); };
  }, [q, attempt]);

  // The last answer stays until the next one is in, so the list does not jump with each letter.
  const settled = found?.q === q;
  return (
    <Sheet title="Find people" subtitle="Members by handle or name" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <SearchField label="Search people" placeholder="@handle or name" value={typed} onValueChange={setTyped} maxLength={60} />
        {found?.error && <Notice tone="error" title={found.error} action={{ label: "Try again", onClick: () => setAttempt((n) => n + 1) }} />}
        {!found?.error && (
          <p className="m-0 text-caption text-muted" role="status">
            {!found || (!settled && !found.people.length) ? "Loading…"
              : found.people.length ? (found.q
                ? (found.more ? "The closest members. Type more to find others." : "Members")
                : (found.more ? `The first ${found.people.length} people you follow. Search to find the others.` : "People you follow"))
                : found.q ? `Nobody found for "${found.q}".` : "You do not follow anyone yet. Search for a handle or a name."}
          </p>
        )}
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {found?.people.map((p) => (
            <li key={p.publicProfileId}>
              <button type="button" className="tap flex min-h-14 w-full items-center gap-3 rounded-[16px] bg-fog p-2 text-left"
                onClick={() => onOpen(p.handle)}>
                <Kit className="size-11 shrink-0"><Avatar seed={p.publicProfileId} /></Kit>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-caption font-medium text-charcoal">{p.displayName}</span>
                  <span className="truncate text-tiny text-muted">@{p.handle}{p.city ? ` · ${p.city}` : ""}</span>
                </span>
                {p.isFollowing && found.q && <span className="shrink-0 pr-2 text-tiny text-muted">Following</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Sheet>
  );
}
