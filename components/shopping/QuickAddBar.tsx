"use client";
import { useState, type ClipboardEvent } from "react";
import { errMsg } from "@/components/shopping/shared";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import { copiedNames, planQuickAdd, quickAddParts } from "@/lib/shopping/quick-add";
import type { ShoppingLine } from "@/lib/shopping/types";

const key = (n: string) => n.trim().toLocaleLowerCase().replace(/\s+/g, " ");

/** Inline quick-add input that skips duplicates, restores bought items, and surfaces open matches. */
export default function QuickAddBar({ lines, onAdd, label = "Add something else", placeholder = "2 avocados, oat milk",
  isChecked, onUncheck, onPick, compact = false }: {
  lines: readonly ShoppingLine[]; onAdd: (names: string[]) => Promise<void>; label?: string; placeholder?: string;
  isChecked?: (line: ShoppingLine) => boolean; onUncheck?: (line: ShoppingLine) => void;
  onPick?: (line: ShoppingLine) => (() => void) | undefined; compact?: boolean;
}) {
  const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const feedback = useActionFeedback(); const plan = planQuickAdd(text, lines);
  const typed = new Set(quickAddParts(text).map((p) => key(p.name)));
  const bought = isChecked && onUncheck ? lines.filter((l) => typed.has(key(l.name)) && isChecked(l)) : [];
  const q = key(text);
  const matches = onPick && q.length >= 2 && !/[,;\n]/.test(text) && !bought.length
    ? lines.flatMap((l) => {
      if (!key(l.name).includes(q) || l.ruleMark || isChecked?.(l)) return [];
      const pick = onPick(l); return pick ? [{ line: l, pick }] : [];
    }).slice(0, 4) : [];

  async function addTyped() {
    if (busy || !plan.items.length) return;
    const sent = text; const n = plan.items.length; const left = quickAddParts(plan.rest).length;
    const added = n === 1 ? `${plan.items[0]} added` : `${n} items added`;
    setBusy(true);
    const out = await feedback.run(() => onAdd(plan.items), { kind: "commit", confirm: "notice",
      successMessage: left ? `${added}; ${left} more left in the box.` : `${added}.`,
      failureMessage: (c) => errMsg(c, "Those items didn't save.") });
    setBusy(false); if (out.ok) setText((c) => c === sent ? plan.rest : c);
  }
  /** A one-line box drops line breaks, so the title and headings of a list copied from here would become foods. */
  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const { value, selectionStart, selectionEnd } = e.currentTarget, names = copiedNames(e.clipboardData.getData("text"));
    if (!names.length) return;
    e.preventDefault();
    const typed = `${value.slice(0, selectionStart ?? value.length)}${value.slice(selectionEnd ?? value.length)}`.trim();
    setText([typed, ...names.map((n) => `☐ ${n}`)].filter(Boolean).join(" "));
  }
  const putBack = (l: ShoppingLine) => {
    onUncheck?.(l); setText((c) => quickAddParts(c).filter((p) => key(p.name) !== key(l.name)).map((p) => p.text).join(", "));
  };
  return <div className="shop-add flex flex-col gap-2">
    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void addTyped(); }}>
      <label className={`flex flex-1 flex-col gap-1 ${compact ? "text-tiny" : "text-sm"}`}>{label}
        <input className="well min-h-11 w-full px-3" value={text} enterKeyHint="done" autoComplete="off"
          placeholder={placeholder} onPaste={onPaste} onChange={(e) => setText(e.target.value)} /></label>
      <Button type="submit" disabled={busy || !plan.items.length}>{matches.length && plan.items.length ? "Add new" : "Add"}</Button>
    </form>
    {matches.length > 0 && <div className="shop-matches" role="group" aria-label="On your list">
      {matches.map(({ line, pick }) => <button type="button" key={line.id} disabled={busy}
        aria-label={`Put ${line.name} in cart`} onClick={() => { pick(); setText(""); }}>
        <span>{line.name}</span><b>Into cart</b></button>)}
    </div>}
    {bought.length > 0 && <div className="flex flex-wrap items-center gap-2">
      <p className="m-0 text-tiny text-muted">Already bought.</p>
      {bought.map((l) => <Button key={l.id} variant="quiet" size="sm" onClick={() => putBack(l)}>Put {l.name} back on the list</Button>)}
    </div>}
    {!bought.length && !plan.items.length && plan.duplicates > 0 && <p className="m-0 text-tiny text-muted">Already on your list.</p>}
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
  </div>;
}
