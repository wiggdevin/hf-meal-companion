"use client";

import Button from "@/components/ui/Button";
import LogMealWarnings from "@/components/coach/LogMealWarnings";
import RoleConfirm from "@/components/coach/RoleConfirm";
import { MacroLine } from "@/components/nutrition/MacroText";
import { MACROS, formatMacro, type MacroValues } from "@/components/nutrition/spec";
import Thinking from "@/components/ui/Thinking";
import type { CoachAction } from "@/lib/coach/actions";
import { cardFor } from "@/lib/coach/actions/cards";
import { serverLines, type ServerCard } from "@/components/coach/server-card";
import { actionCardNotes, appliedLabel, ALREADY_UNDONE_COPY, type CoachActionStatus } from "@/components/coach/action-notes";
import type { CardLine } from "@/lib/coach/actions/spec";
import { componentFromCatalog } from "@/lib/plan/catalog-component";
import { proposalLines, proposalTitle } from "@/lib/coach/actions/confirm";
import { heldHere } from "@/lib/coach/avoid-now";
import { loadStore } from "@/lib/store";

export { ALREADY_UNDONE_COPY, type CoachActionStatus };
const cardOf = (a: CoachAction) => cardFor(a.kind);
export const actionTitle = (a: CoachAction): string => cardOf(a)?.title(a) ?? "Updated your plan";
export const actionFlaggedCopy = (flagged: string[]): string | null => flagged.length ? `Marked off-plan: ${flagged.join(", ")}` : null;
export const actionUndoLabel = (): "Undo" => "Undo";
const pendingTitle = (a: CoachAction): string => cardOf(a)?.pending?.(a) ?? actionTitle(a);

function actionMacroTotals(action: CoachAction): MacroValues | null {
  const items = cardOf(action)?.macroItems?.(action) ?? [];
  if (!items.length) return null;
  const total = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const i of items) {
    const { macros } = componentFromCatalog(i.name, { energy_kcal: i.kcalPer100g, protein: i.proteinPer100g, carbohydrate: i.carbsPer100g, fat_total: i.fatPer100g }, i.grams);
    for (const k of MACROS) total[k] += macros[k];
  }
  return total;
}
export function actionMacroStrip(action: CoachAction): string | null {
  const t = actionMacroTotals(action);
  return t && `${formatMacro(t.kcal!)} kcal · ${formatMacro(t.protein!)}g PRO · ${formatMacro(t.carbs!)}g CAR · ${formatMacro(t.fat!)}g FAT`;
}

export default function CoachActionCard({
  action, server, status, reason, canUndo, busy = false, nutritionUnchecked = false, already = false, notices = [],
  onRetry, onUndo, onConfirm, onDismiss,
}: {
  action: CoachAction; server?: ServerCard; status: CoachActionStatus; reason?: string; canUndo: boolean;
  busy?: boolean; nutritionUnchecked?: boolean; already?: boolean; notices?: readonly string[];
  onRetry?: () => void; onUndo: () => void; onConfirm?: (named: readonly string[]) => void; onDismiss?: () => void;
}) {
  const totals = server ? null : actionMacroTotals(action), flagged = server ? null : actionFlaggedCopy(action.flagged);
  const title = server ? server.what ?? server.card.title : status === "proposed" ? "Confirm this change?"
    : status === "dismissed" ? "Change dismissed" : status === "pending" ? pendingTitle(action) : actionTitle(action);
  const lines: CardLine[] = server ? serverLines(server) : cardOf(action)?.lines?.(action) ?? [], preview = lines.some((l) => l.detail), items = preview ? [] : lines;
  // What this card says about Avoid goes with the tap, so that nothing comes off that it did not name.
  const held = (status === "proposed" || status === "dismissed") && (action.kind === "remove_from_avoid" || action.kind === "add_to_eats") ? heldHere(action.name) : [];
  const notes = actionCardNotes({ status, already, reason, notices, nutritionUnchecked });
  return (
    <div className="meal-card ml-4" data-action-id={action.actionId}><div className="meal-card-in flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 text-caption font-normal text-on-charcoal">{title}</h3>
          {!server && (status === "proposed" || status === "dismissed") && [proposalTitle(action) ?? pendingTitle(action), ...proposalLines(action, loadStore().settings, () => held)].map((l) => <p key={l} className="m-0 text-tiny font-normal text-on-charcoal">{l}</p>)}
          {items.length > 0 && <ul className="m-0 list-none p-0 text-tiny font-normal text-on-charcoal-muted">
            {items.map((i, idx) => <li key={`${i.name}-${idx}`}>{i.name}{i.grams === null ? "" : ` · ${i.grams} g`}</li>)}
          </ul>}
        </div>
        <span role="status" className="flex shrink-0 items-center gap-1.5 text-tiny font-normal text-on-charcoal-muted">
          {status === "proposed" ? "Waiting for you" : status === "dismissed" ? "Dismissed"
            : status === "pending" ? <Thinking size="compact" label="Applying…" hint="Still working…" announce={false} />
              : status === "applied" ? appliedLabel(notices) : status === "undoing" ? (reason ?? "Undoing…")
                : status === "undone" ? "Undone" : <>Failed<span className="sr-only">. {reason ?? "That did not save."}</span></>}
        </span>
      </div>
      {preview && <ul className="m-0 flex list-none flex-col gap-2 p-0 text-tiny font-normal">
        {lines.map((l, i) => <li key={`${l.name}-${i}`} className="text-on-charcoal">{l.name}{status === "proposed" && <span className="block text-on-charcoal-muted">{l.detail}</span>}</li>)}
      </ul>}
      {totals && <div className="olive-panel px-3 py-2 text-tiny font-normal tabular-nums text-charcoal"><MacroLine values={totals} /></div>}
      {flagged && <p className="m-0 text-tiny font-normal text-amber">{flagged}</p>}
      {notes.map((n, i) => <p key={`${i}-${n}`} className="m-0 text-tiny font-normal text-on-charcoal-muted">{n}</p>)}
      {!server && <><LogMealWarnings action={action} /><RoleConfirm action={action} active={status === "applied"} /></>}
      {status === "proposed" && <div className="flex items-center gap-2"><Button variant="primary" size="sm" onClick={() => onConfirm?.(held)}>Confirm</Button><Button variant="tertiary" size="sm" onClick={onDismiss}>Dismiss</Button></div>}
      {status === "failed" && <div className="flex items-center justify-between gap-3">
        <p className="m-0 text-tiny font-normal text-on-charcoal-muted">{reason ?? "That did not save."}</p>
        {(canUndo || onRetry) && <Button variant="ghost" size="sm" onClick={canUndo ? onUndo : onRetry} disabled={busy}>{canUndo ? "Undo again" : "Retry"}</Button>}
      </div>}
      {((status === "applied" && canUndo) || status === "undoing") && <div className="self-start">
        <Button variant="tertiary" size="sm" onClick={onUndo} disabled={status === "undoing"}>{status === "undoing" ? "Undoing…" : actionUndoLabel()}</Button>
      </div>}
    </div></div>
  );
}
