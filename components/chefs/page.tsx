"use client";
import type { ReactNode } from "react";
import Chip from "@/components/ui/Chip";
import EmptyState from "@/components/ui/EmptyState";
import Notice from "@/components/ui/Notice";
import PageTitle, { type PageTitleBack } from "@/components/ui/PageTitle";

export function TextBox({ label, value, rows, max, onChange }: { label: string; value: string; rows: number; max: number; onChange: (value: string) => void }) {
  return <label className="flex flex-col gap-1"><span className="text-caption text-muted">{label}</span>
    <textarea value={value} rows={rows} maxLength={max} onChange={(e) => onChange(e.target.value)}
      className="well w-full resize-none bg-transparent px-3 py-2 text-body-md text-charcoal" /></label>;
}
/** Chips that keep their words on one line and wrap to the next row. */
export function Choices<K extends string>({ label, of, selected, onPick }: {
  label: string; of: Record<K, string>; selected: (key: K) => boolean; onPick: (key: K) => void;
}) {
  return <div role="group" aria-label={label} className="flex flex-col gap-2"><span aria-hidden="true" className="text-caption text-muted">{label}</span>
    <div className="flex flex-wrap gap-2">{(Object.keys(of) as K[]).map((key) => <Chip key={key} selected={selected(key)}
      className={`flex-none ${selected(key) ? "" : "chip-idle"}`} onClick={() => onPick(key)}>{of[key]}</Chip>)}</div></div>;
}

/** What every chef page says while it loads, when it can't, and while chefs are switched off. */
export function ChefsPage({ title, back, data, off, error, retry, children }: {
  title: string; back: PageTitleBack; data: unknown; off: boolean; error: string | null; retry: () => void; children: ReactNode;
}) {
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <PageTitle title={title} back={back} />
    {!data && !error && <p role="status" className="m-0 px-1 text-caption text-muted">Opening…</p>}
    {off && error && <EmptyState title={error} />}
    {error && !off && <Notice tone="error" title={error} action={{ label: "Try again", onClick: retry }} />}
    {children}
  </main>;
}
