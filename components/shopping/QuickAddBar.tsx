"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { planQuickAdd, quickAddParts } from "@/lib/shopping/quick-add";
import type { ShoppingLine } from "@/lib/shopping/types";

const key = (name: string) => name.trim().toLocaleLowerCase().replace(/\s+/g, " ");

/**
 * The quick-add box (2026-10-02, moved to the top of the list in Lane 1): type "2 avocados, oat
 * milk" and Add. A name already on the list is skipped; one already bought (ticked) offers a tap
 * that puts it back on the list instead of dead-ending.
 */
export default function QuickAddBar({ lines, onAdd, label = "Add something else", placeholder = "2 avocados, oat milk",
  isChecked, onUncheck, onPick, compact = false }: {
  lines: readonly ShoppingLine[];
  onAdd: (names: string[]) => Promise<void>;
  /** The accessible label of the box; the list and Shop mode each use their own. */
  label?: string;
  placeholder?: string;
  /** Whether a line is bought; with `onUncheck`, a typed bought item can go back on the list. */
  isChecked?: (line: ShoppingLine) => boolean;
  onUncheck?: (line: ShoppingLine) => void;
  onPick?: (line: ShoppingLine) => (() => void) | undefined;
  compact?: boolean;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const feedback = useActionFeedback();
  const plan = planQuickAdd(text, lines);
  const typed = new Set(quickAddParts(text).map((part) => key(part.name)));
  /** Typed names that are on the list already ticked: each can be put back. */
  const bought = isChecked && onUncheck
    ? lines.filter((line) => typed.has(key(line.name)) && isChecked(line)) : [];

  // Use the same text field to retrieve a line without creating a second shopping entry.
  const query = key(text);
  const matches = onPick && query.length >= 2 && !/[,;\n]/.test(text) && !bought.length
    ? lines.flatMap((line) => {
      if (!key(line.name).includes(query) || line.ruleMark || isChecked?.(line)) return [];
      const pick = onPick(line);
      return pick ? [{ line, pick }] : [];
    }).slice(0, 4) : [];

  async function addTyped() {
    if (busy || plan.items.length === 0) return;
    const sent = text;
    const names = plan.items;
    const added = names.length === 1 ? `${names[0]} added` : `${names.length} items added`;
    const left = quickAddParts(plan.rest).length;
    setBusy(true);
    // The field clears as the items land, so the count is said in the notice.
    const outcome = await feedback.run(() => onAdd(names), { kind: "commit", confirm: "notice",
      successMessage: left ? `${added}; ${left} more left in the box.` : `${added}.`,
      failureMessage: (cause) => cause instanceof Error ? cause.message : "Those items didn't save." });
    setBusy(false);
    // Only what was sent: an item typed while the add was in flight stays in the field.
    if (outcome.ok) setText((current) => current === sent ? plan.rest : current);
  }
  function putBack(line: ShoppingLine) {
    onUncheck?.(line);
    const gone = key(line.name);
    setText((current) => quickAddParts(current).filter((part) => key(part.name) !== gone)
      .map((part) => part.text).join(", "));
  }

  return <div className="shop-add flex flex-col gap-2">
    <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); void addTyped(); }}>
      <label className={`flex flex-1 flex-col gap-1 ${compact ? "text-tiny" : "text-sm"}`}>{label}
        <input className="well min-h-11 w-full px-3" value={text} enterKeyHint="done" autoComplete="off"
          placeholder={placeholder} onChange={(event) => setText(event.target.value)} /></label>
      <Button type="submit" disabled={busy || plan.items.length === 0}>{matches.length && plan.items.length ? "Add new" : "Add"}</Button>
    </form>
    {matches.length > 0 && <div className="shop-matches" role="group" aria-label="On your list">
      {matches.map(({ line, pick }) => <button type="button" key={line.id} disabled={busy}
        aria-label={`Put ${line.name} in cart`} onClick={() => { pick(); setText(""); }}>
        <span>{line.name}</span><b>Into cart</b>
      </button>)}
    </div>}
    {bought.length > 0 && <div className="flex flex-wrap items-center gap-2">
      <p className="m-0 text-tiny text-muted">Already bought.</p>
      {bought.map((line) => <Button key={line.id} variant="quiet" size="sm"
        onClick={() => putBack(line)}>Put {line.name} back on the list</Button>)}</div>}
    {bought.length === 0 && plan.items.length === 0 && plan.duplicates > 0
      && <p className="m-0 text-tiny text-muted">Already on your list.</p>}
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
  </div>;
}
