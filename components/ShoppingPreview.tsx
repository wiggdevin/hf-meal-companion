"use client";

import { useState, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import { ProteinShort } from "@/components/nutrition/MacroText";
import { proteinShortGrams } from "@/lib/nutrition-display";
import { displayAmount } from "@/lib/recipes/preview-display";
import { sameRuleMark } from "@/lib/rule-mark";
import { identityKey } from "@/lib/shopping/aggregate";
import { formatMoney, mealLabel, shoppingDate, shoppingRange } from "@/lib/shopping/labels";
import { meterWords } from "@/lib/shopping/pricing";
import type { AcceptedRecipeSelection, ShoppingPreviewResult } from "@/lib/shopping/preview-contract";
import { isCookedUnknownRaw } from "@/lib/shopping/purchase-form";
import type { IngredientIdentity, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";

export type ShoppingPreviewData = {
  period: ShoppingPeriod; lines: ShoppingLine[]; issues: string[]; blockingIssues?: string[]; unmetPins: string[];
  choices?: AcceptedRecipeSelection[]; windows?: ShoppingPreviewResult["windows"]; replenishment?: ShoppingPreviewResult["replenishment"];
  unfilledSlots?: ShoppingPreviewResult["unfilledSlots"]; proposedAdditions?: string[]; compromise?: string[];
  price?: ShoppingPreviewResult["price"]; priceSummary?: ShoppingPreviewResult["priceSummary"]; accept: () => Promise<void>;
};

const amount = (line: ShoppingLine) => line.buyGrams !== null ? `${displayAmount(line.buyGrams)} g to buy`
  : line.needGrams !== null ? `${displayAmount(line.needGrams)} g needed · package amount to buy unknown`
    : isCookedUnknownRaw(line) ? "raw weight unknown (cooked in recipe)" : "purchase amount unknown";
const netBuy = (line: ShoppingLine) => line.buyGrams ?? (line.needGrams === null ? null : Math.max(0, line.needGrams - (line.confirmedStockGrams ?? 0)));
const reopened = (old: ShoppingLine, next: ShoppingLine) => { const [b, a] = [netBuy(old), netBuy(next)]; return b !== null && a !== null && a > b; };
const lineKey = (line: ShoppingLine) => (line.origin === "plan" && line.identity ? `plan:${identityKey(line.identity)}` : `row:${line.id}`);

function ListBlock({ title, items, alert, footer }: { title: string; items: readonly ReactNode[]; alert?: boolean; footer?: ReactNode }) {
  if (!items.length) return null;
  const content = <>
    <h3 className="mb-1 text-sm font-semibold">{title}</h3>
    <ul className="m-0 list-disc pl-5 text-sm">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
    {footer}
  </>;
  return alert ? <div role="alert">{content}</div> : <section>{content}</section>;
}

export default function ShoppingPreview({ current, basket, confirmedPantry = [], preview, onAccepted, onCancel }: {
  current: ShoppingLine[]; basket?: IngredientIdentity[]; confirmedPantry?: IngredientIdentity[];
  preview: ShoppingPreviewData; onAccepted: () => void; onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const oldById = new Map(current.map((l) => [lineKey(l), l])), nextById = new Map(preview.lines.map((l) => [lineKey(l), l]));
  const added = preview.lines.filter((l) => !oldById.has(lineKey(l)));
  const amountsChanged = (old: ShoppingLine, l: ShoppingLine) => old.needGrams !== l.needGrams || old.buyGrams !== l.buyGrams || old.checked !== l.checked;
  const changed = preview.lines.filter((l) => { const old = oldById.get(lineKey(l)); return old && (amountsChanged(old, l) || !sameRuleMark(old.ruleMark, l.ruleMark)); });
  const removed = current.filter((l) => !nextById.has(lineKey(l)));
  const preservationIssues = current.flatMap((line) => {
    const next = nextById.get(lineKey(line));
    if (!next && (line.origin === "manual" || line.checked || line.note)) return [`${line.name}: a manual item, bought mark or note would be lost.`];
    if (next && next.note !== line.note) return [`${line.name}: a note would change.`];
    if (next && line.checked && !next.checked && line.needGrams !== null && next.needGrams !== null
      && next.needGrams <= line.needGrams && !reopened(line, next)) {
      return [`${line.name}: a bought mark would reset without increased need.`];
    }
    return [];
  });
  const allowed = new Set([...(basket ?? current.filter((l) => l.identity).map((l) => l.identity!)), ...confirmedPantry].map(identityKey));
  const lockIssues = preview.period.lockMode === "none" ? [] : preview.lines
    .filter((l) => l.origin === "plan" && l.identity && !allowed.has(identityKey(l.identity)))
    .map((l) => `${l.name}: outside the selected basket and confirmed pantry.`);
  const blockingIssues = [...new Set([...(preview.blockingIssues ?? []), ...preservationIssues, ...lockIssues])];
  const reopenedNotes = current.flatMap((line) => {
    const next = nextById.get(lineKey(line));
    if (!next || !line.checked || next.checked) return [];
    if (next.needGrams === null) return [`${line.name}: the bought mark comes off, because the amount to buy is unknown.`];
    if (line.needGrams === null) return [`${line.name}: the bought mark comes off, because the amount you bought was unknown.`];
    return reopened(line, next)
      ? [`${line.name}: the bought mark comes off. Less of it is confirmed in the pantry, so there is ${displayAmount(netBuy(next)! - netBuy(line)!)} g more to buy.`] : [];
  });
  const notes = [...new Set([...reopenedNotes, ...preview.issues])].filter((i) => !preview.compromise?.includes(i));
  const price = preview.price;
  // The planner names a pin by its identity key, which is not for reading.
  const pinNames = new Map([...preview.lines, ...current].flatMap((l) => l.identity ? [[identityKey(l.identity), l.name] as const] : []));

  async function accept() {
    setBusy(true); setError(null);
    try { await preview.accept(); onAccepted(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The plan changed. Refresh and preview again."); }
    finally { setBusy(false); }
  }

  return <section className="shell" aria-label="Plan and shopping preview"><div className="surface flex flex-col gap-3 p-4">
    <h2 className="m-0 text-title font-semibold">Review the list change</h2>
    <p className="ground-muted m-0 text-sm">Nothing changes until you accept. Your own items, ticks and notes are kept.</p>
    <ListBlock alert title="Fix these before accepting" items={blockingIssues}
      footer={<p className="ground-muted m-0 mt-1 text-sm">Change the meals, ingredients or list above, then preview again. Or keep the current plan.</p>} />
    <ListBlock title="Estimates and notes" items={notes} />
    <ListBlock alert title="Pins not met" items={preview.unmetPins.map((key) => pinNames.get(key) ?? "A pinned ingredient")} />
    {preview.choices && <section aria-label="Meal choices"><h3 className="mb-1 text-sm font-semibold">Meal choices</h3>
      <ul className="m-0 list-disc pl-5 text-sm">{preview.choices.map((c, i) => <li key={`${c.localDate}:${c.slotId}:${i}`}>
        {shoppingDate(c.localDate)} · {mealLabel(c.slotId)}: {c.recipeName} · {displayAmount(c.servingFraction, 2)} serving{c.servingFraction === 1 ? "" : "s"}
        {proteinShortGrams(c.proteinGapGrams) !== null && <> · <ProteinShort gap={c.proteinGapGrams} /></>}
      </li>)}</ul></section>}
    {(preview.replenishment?.length ?? 0) > 1 && <section aria-label="Weekly shopping needs">
      <h3 className="mb-1 text-sm font-semibold">Weekly shopping needs</h3>
      {preview.replenishment?.map((entry) => <div key={entry.window.startDate}>
        <h4 className="mb-1 text-sm font-semibold">{shoppingRange(entry.window.startDate, entry.window.endDate)}</h4>
        <ul className="m-0 list-disc pl-5 text-sm">{entry.lines.map((part) => {
          const line = preview.lines.find((item) => item.id === part.lineId);
          return <li key={part.lineId}>{line?.name ?? "Ingredient"}: {part.needGrams === null ? "need unknown" : `${displayAmount(part.needGrams)} g needed`}
            {" · "}{part.buyGrams === null ? "package amount to buy unknown" : `${displayAmount(part.buyGrams)} g to buy`}
            {part.checked ? " · already marked bought" : ""}{line?.ruleMark && <> <RuleMark mark={line.ruleMark} variant="tag" className="align-middle" /></>}</li>;
        })}</ul>
      </div>)}
      <p className="ground-muted m-0 text-sm">Each week shows its own need and proposed purchase amount.</p>
    </section>}
    <ListBlock title="Proposed ingredients" items={preview.proposedAdditions ?? []} />
    <ListBlock alert title="Meals this plan cannot fill" items={(preview.unfilledSlots ?? []).map((s) => `${shoppingDate(s.localDate)} · ${mealLabel(s.slotId)}: ${s.reasons.join("; ")}`)} />
    <ListBlock title="Plan tradeoffs" items={preview.compromise ?? []} />
    <div className="grid grid-cols-3 gap-2 text-sm"><span>Add {added.length}</span><span>Change {changed.length}</span><span>Remove {removed.length}</span></div>
    <ListBlock title="Added" items={added.map((l) => <span key={l.id}>{l.name} · {amount(l)}<RuleMark mark={l.ruleMark} className="mt-1 flex-wrap" /></span>)} />
    <ListBlock title="Changed" items={changed.map((l) => {
      const old = oldById.get(lineKey(l))!;
      return <span key={l.id}>{l.name} · {amountsChanged(old, l) ? `${amount(old)} → ${amount(l)}` : amount(l)}{old.ruleMark && !l.ruleMark ? " · no longer marked against your food rules" : ""}<RuleMark mark={l.ruleMark} className="mt-1 flex-wrap" /></span>;
    })} />
    <ListBlock title="Removed" items={removed.map((l) => <span key={l.id}>{l.name}<RuleMark mark={l.ruleMark} className="mt-1 flex-wrap" /></span>)} />
    <p className="ground-muted m-0 text-sm">{preview.priceSummary ? meterWords(preview.priceSummary) : <>
      {price?.estimatedCheckoutAmount != null && price.pricedLines === price.requiredLines
        ? `Estimated total: ${formatMoney(price.estimatedCheckoutAmount, price.currency ?? null)}.`
        : `Prices aren't available yet (${price?.pricedLines ?? 0} of ${price?.requiredLines ?? preview.lines.length} items priced), so there is no total.`}
      {price?.budgetMet == null ? "" : price.budgetMet ? " Within your budget." : " Over your budget."}
    </>}</p>
    <div className="flex flex-wrap gap-2">
      <Button variant="primary" disabled={busy || blockingIssues.length > 0} onClick={() => void accept()}>{busy ? "Accepting…" : "Accept plan and list"}</Button>
      <Button disabled={busy} onClick={onCancel}>Keep current plan</Button>
    </div>
    {error && <Notice tone="error" title={error} />}
  </div></section>;
}
