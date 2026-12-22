"use client";
import type { CoachFeed } from "@/lib/training/coach-notes";
import { OptionPills, Stack } from "../ui";

const EVERYONE = "everyone";
/** Who hears the note. Plain text only when it is for the one person there is; "Everyone" and someone who left stay a choice. */
export default function NoteFor({ linkId, people, onChange }: { linkId: string | null; people: CoachFeed["clients"]; onChange: (linkId: string | null) => void }) {
  if (people.length === 0) return null;
  if (people.length === 1 && linkId === people[0].id) return <p className="train-mono-meta m-0 break-words text-muted">{`For ${people[0].label}`}</p>;
  return <Stack gap={2}><span className="text-caption text-muted">For</span>
    <OptionPills label="Who it is for" value={linkId ?? EVERYONE} onChange={(v) => onChange(v === EVERYONE ? null : v)}
      options={[{ value: EVERYONE, label: "Everyone" }, ...people.map((p) => ({ value: p.id, label: p.label }))]} /></Stack>;
}
