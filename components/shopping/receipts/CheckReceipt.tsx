"use client";
import { useEffect, useId, useRef, useState } from "react";
import { ChipGroup } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import { DisclosureChevron, DisclosurePanel } from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import { formatMoney } from "@/lib/shopping/labels";
import { amountText, gapOf, isWeighed, lineOf, sizeText, UNITS, type CheckRow, type Gap } from "@/lib/shopping/receipt/check";

const ASK: Record<Gap, string> = { size: "How much was in it?", paid: "What did you pay for it?", count: "How many did you buy?" };
/** One food of the receipt. It opens in place, and a missing size takes one tap where the usual pack is known. */
function Line({ row, onChange, onDrop }: { row: CheckRow; onChange: (row: CheckRow) => void; onDrop: () => void }) {
  const id = useId(), head = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false), line = lineOf(row), gap = gapOf(row), { common } = row;
  const put = (part: Partial<CheckRow>) => onChange({ ...row, ...part });
  return <li className="flex flex-col py-1">
    <button ref={head} type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className="tap flex min-h-12 w-full items-center gap-3 rounded-xl text-left">
      <span className="flex min-w-0 flex-1 flex-col"><span className={`text-body text-charcoal ${open ? "" : "truncate"}`}>{row.name}</span>
        <span className="text-tiny text-muted">{line ? amountText(line) : gap && ASK[gap]}</span></span>
      <span className="shrink-0 text-body text-charcoal">{line ? formatMoney(line.paid, "USD") : row.paid && `$${row.paid.replace(/^[$\s]+/, "")}`}</span>
      <DisclosureChevron open={open} size={16} />
    </button>
    {gap === "size" && !open && common && <ChipGroup label={`How much was in ${row.name}?`} className="mb-2" options={[{ value: "common", label: sizeText(common) }, { value: "other", label: "Something else" }]}
      selected={() => false} onPick={(v) => { head.current?.focus(); if (v === "common") put({ size: String(common.size), unit: common.unit }); else setOpen(true); }} />}
    <DisclosurePanel id={id} open={open} keepMounted={false} className="flex flex-col gap-3 pb-3 pt-1">
      <div className="flex gap-2">
        <Field id={`${id}-paid`} label="Paid ($)" className="flex-1" inputMode="decimal" autoComplete="off" value={row.paid} onChange={(e) => put({ paid: e.target.value })} />
        {!isWeighed(row) && <Field id={`${id}-count`} label="How many" className="flex-1" inputMode="numeric" autoComplete="off" value={row.count} onChange={(e) => put({ count: e.target.value })} />}
        <Field id={`${id}-size`} label={isWeighed(row) ? "Weight" : "Size of one"} className="flex-1" inputMode="decimal" autoComplete="off" value={row.size} onChange={(e) => put({ size: e.target.value })} />
      </div>
      <ChipGroup label="Measured in" options={UNITS} selected={(u) => row.unit === u} onPick={(unit) => put({ unit })} />
      <Button variant="tertiary" size="sm" className="self-start" aria-label={`Leave out ${row.name}`} onClick={onDrop}>Leave it out</Button>
    </DisclosurePanel>
  </li>;
}

export type CheckReceiptProps = {
  rows: readonly CheckRow[]; onRows: (rows: CheckRow[]) => void;
  store: string; onStore: (store: string) => void; date: string; onDate: (date: string) => void; today: string;
  /** Stores of the person, to pick from when the photo did not say which. */ stores: readonly string[];
};
/** What was read, to look over. Nothing is saved from here without the button below. */
export default function CheckReceipt({ rows, onRows, store, onStore, date, onDate, today, stores }: CheckReceiptProps) {
  const id = useId(), left = rows.filter((r) => !lineOf(r)).length, names = [...new Set(stores)], [ask] = useState(!store && names.length > 0);
  // The pressed button goes with its food: the next one takes over.
  const list = useRef<HTMLUListElement>(null), dropped = useRef<number | null>(null);
  useEffect(() => {
    if (dropped.current === null || !list.current) return;
    const heads = list.current.querySelectorAll<HTMLButtonElement>(":scope > li > button");
    (heads[Math.min(dropped.current, heads.length - 1)] ?? list.current).focus(); dropped.current = null;
  }, [rows]);
  return <div className="flex flex-col gap-4">
    <div className="flex flex-wrap gap-2">
      <Field id={`${id}-store`} label="Store" className="min-w-36 flex-1" autoComplete="off" maxLength={60} value={store} onChange={(e) => onStore(e.target.value)} />
      <Field id={`${id}-date`} label="Day" type="date" className="min-w-36 flex-1" max={today} value={date} onChange={(e) => onDate(e.target.value)} />
    </div>
    {ask && <ChipGroup label="Which store was it?" options={names.map((name) => ({ value: name, label: name }))} selected={(name) => store === name} onPick={onStore} />}
    <p role="status" className="m-0 text-caption text-muted">{left === 0 ? "Tap a food to change it."
      : `${left} ${left === 1 ? "food is" : "foods are"} not complete. Tap to fill in what is missing, or ${left === 1 ? "it stays" : "they stay"} out.`}</p>
    <ul ref={list} tabIndex={-1} className="shop-divided-list m-0 flex list-none flex-col p-0 outline-none" aria-label="Foods on the receipt">{rows.map((row, at) => <Line key={row.id} row={row}
      onChange={(next) => onRows(rows.map((r) => (r.id === next.id ? next : r)))} onDrop={() => { dropped.current = at; onRows(rows.filter((r) => r.id !== row.id)); }} />)}</ul>
  </div>;
}
