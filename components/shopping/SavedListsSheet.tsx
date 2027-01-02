"use client";
import { useId, useState } from "react";
import { Check, Pencil, Trash2 } from "lucide-react";
import Sheet from "@/components/Sheet";
import { ChipGroup, useBusyError } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import DateField from "@/components/ui/DateField";
import Notice from "@/components/ui/Notice";
import { compactRange, cycleOrder, listName, newListDates, newListProblem, type NewListSpan } from "@/lib/shopping/saved-lists";
import type { ShoppingPeriod } from "@/lib/shopping/types";

type ListRow = Pick<ShoppingPeriod, "id" | "title" | "startDate" | "endDate" | "updatedAt" | "shared">;
const SPANS: { value: NewListSpan; label: string }[] = [
  { value: "this_week", label: "This week" }, { value: "next_week", label: "Next week" }, { value: "custom", label: "Custom" },
];

/** Sheet to switch, create, rename, or delete saved shopping lists. */
export default function SavedListsSheet({ periods, currentId, today, onClose, onOpen, onCreate, onRename, onDelete }: {
  periods: readonly ListRow[]; currentId: string | null; today: string; onClose: () => void; onOpen: (id: string) => void;
  onCreate: (title: string | null, dates: { startDate: string; endDate: string }) => Promise<void>;
  onRename: (id: string, title: string | null) => Promise<void>; onDelete: (id: string) => void;
}) {
  const [creating, setCreating] = useState(periods.length === 0);
  const [title, setTitle] = useState("");
  const [span, setSpan] = useState<NewListSpan>("this_week");
  const [custom, setCustom] = useState(() => newListDates("this_week", today));
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [confirming, setConfirming] = useState<ListRow | null>(null);
  const { busy, error, run } = useBusyError();
  const titleId = useId();
  const dates = newListDates(span, today, custom);
  const problem = newListProblem(dates);

  if (confirming) return <ConfirmSheet title={`Delete ${listName(confirming)}?`} confirmLabel="Delete list" destructive
    onCancel={() => setConfirming(null)}
    onConfirm={() => { const id = confirming.id; setConfirming(null); onDelete(id); onClose(); }}>
    Meals you already planned stay on Today.</ConfirmSheet>;

  return <Sheet title="Your lists" onClose={onClose}>
    <div className="flex flex-col gap-4">
      {error && <Notice tone="error" title={error} />}
      {!creating ? <Button variant="primary" block onClick={() => setCreating(true)}>New list</Button>
        : <form className="flex flex-col gap-3" aria-label="New list" onSubmit={(e) => {
          e.preventDefault(); if (problem || busy) return;
          void run(async () => { await onCreate(title.trim() || null, dates); onClose(); }, "That didn't save. Try again.");
        }}><label htmlFor={titleId} className="flex flex-col gap-1 text-sm">Name (optional)
            <input id={titleId} className="well min-h-11 w-full px-3" value={title} maxLength={60}
              placeholder="Weekly shop" autoComplete="off" onChange={(e) => setTitle(e.target.value)} /></label>
          <ChipGroup label="Dates" options={SPANS} selected={(v) => span === v} onPick={setSpan} className="p-1" />
          {span === "custom" ? <div className="flex gap-2">
            <DateField label="From" value={custom.startDate} today={today}
              onChange={(v) => v && setCustom((c) => ({ ...c, startDate: v }))} />
            <DateField label="Through" value={custom.endDate} today={today} min={custom.startDate}
              onChange={(v) => v && setCustom((c) => ({ ...c, endDate: v }))} /></div>
            : <p className="m-0 text-tiny text-muted">{compactRange(dates.startDate, dates.endDate)}</p>}
          {problem && <p className="m-0 text-tiny text-muted">{problem}</p>}
          <div className="flex gap-2"><Button type="submit" variant="primary" disabled={!!problem || busy}
            status={busy ? "pending" : undefined}>Start list</Button>
            {periods.length > 0 && <Button variant="tertiary" onClick={() => setCreating(false)}>Cancel</Button>}</div></form>}
      {periods.length > 0 && <ul className="m-0 flex list-none flex-col p-0" aria-label="Saved lists">{cycleOrder(periods).map((row, i, all) => {
        const open = row.id === currentId; const name = listName(row);
        return <li key={row.id} className={`flex min-h-14 items-center gap-2 py-1 ${i < all.length - 1 ? "border-b border-hairline" : ""}`}>
          {renaming?.id === row.id ? <form className="flex flex-1 items-center gap-2" aria-label={`Rename ${name}`}
            onSubmit={(e) => { e.preventDefault(); if (busy) return;
              void run(async () => { await onRename(row.id, renaming.title.trim() || null); setRenaming(null); },
                "That didn't save. Try again."); }}>
            <input className="well min-h-11 min-w-0 flex-1 px-3" value={renaming.title} maxLength={60}
              aria-label="List name" autoFocus placeholder={listName({ ...row, title: null })}
              onChange={(e) => setRenaming({ id: row.id, title: e.target.value })} />
            <Button type="submit" variant="primary" disabled={busy}>Save</Button></form> : <>
            <button type="button" onClick={() => { onOpen(row.id); onClose(); }} aria-current={open ? "true" : undefined}
              className="tap flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-1 text-left">
              <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-body font-medium text-charcoal">{name}</span>
                <span className="truncate text-tiny text-muted">{compactRange(row.startDate, row.endDate)}{row.shared && (row.shared === "aside" ? " · Only yours" : " · Shared")}</span></span>
              {open && <Check size={18} aria-label="Open now" className="shrink-0 text-charcoal" />}</button>
            {row.shared !== "theirs" && <><Button variant="quiet" shape="circle" aria-label={`Rename ${name}`} onClick={() => setRenaming({ id: row.id, title: row.title ?? "" })}>
              <Pencil size={16} aria-hidden="true" /></Button>
            <Button variant="quiet" shape="circle" aria-label={`Delete ${name}`} onClick={() => setConfirming(row)}>
              <Trash2 size={16} aria-hidden="true" /></Button></>}</>}</li>;
      })}</ul>}
    </div>
  </Sheet>;
}
