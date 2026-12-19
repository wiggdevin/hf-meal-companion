"use client";
import { useEffect, useRef, useState } from "react";
import { flightOutcome, fly, flyingUnder, setFlightOutcome, useFlying } from "@/components/single-flight";
import CatalogRecipeResults from "@/components/CatalogRecipeResults";
import CoachComposedCard from "@/components/CoachComposedCard";
import PanelReview from "@/components/plan/PanelReview";
import PhotoResult, { SwitchLine } from "@/components/plan/PhotoResult";
import type { useHubAsk } from "@/components/recipes-hub/useHubAsk";
import type { HubDay } from "@/components/recipes-hub/useHubDay";
import AiLabel from "@/components/ui/AiLabel";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import Thinking from "@/components/ui/Thinking";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction } from "@/lib/coach/apply-client";
import { USED_BEFORE, usedBefore } from "@/lib/coach/apply-shared";
import { AccountChanged, assertCurrent, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { portionQuestion, portionToLog } from "@/lib/recipes-hub/hub";

const ACCT_CHANGED = "Account changed. Close and reopen.";
const NOT_SAVED = "That didn’t save. Try again.";
export const hubApplyPrefix = (userId: string | null | undefined) => `hub-apply:${userId ?? "-"}:`;

/** Applies `action` once per account via module-level flight lock; records outcome while hub is open. */
export function applyAs(h: AccountHandle, action: CoachAction, rules: RulesStamp | null, tz: string,
  hubOpen: () => boolean): Promise<string> | null {
  const prefix = hubApplyPrefix(h.userId);
  if (flyingUnder(prefix)) return null;
  return fly(`${prefix}${action.actionId}`, async () => {
    let text: string;
    try {
      assertCurrent(h);
      const res = await applyCoachAction(action, { owner: h.userId, rules, tz });
      text = !isCurrent(h) ? ACCT_CHANGED : usedBefore(res) ? USED_BEFORE
        : res.status === "applied" ? "Done." : res.reason || NOT_SAVED;
    } catch (c) { text = c instanceof AccountChanged || !isCurrent(h) ? ACCT_CHANGED : NOT_SAVED; }
    if (hubOpen()) setFlightOutcome(prefix, text);
    return text;
  });
}

const LogConfirm = ({ text, label, busy, onLog, onCancel }: {
  text: string; label: string; busy: boolean; onLog: () => void; onCancel?: () => void;
}) => <section aria-label="Log this" className="well flex flex-col gap-2 p-3">
  <p className="m-0 text-body-md text-charcoal">Log “{text}” to {label}?</p>
  <p className="m-0 text-tiny text-muted">The amounts are matched to foods and shown to you first; nothing is saved until you log it.</p>
  <div className="flex gap-2">
    <Button variant="primary" className="flex-1" status={busy ? "pending" : undefined} onClick={onLog}>Check it</Button>
    {onCancel && <Button variant="tertiary" disabled={busy} onClick={onCancel}>Not now</Button>}
  </div>
</section>;

/** Recipe widget answer body: catalog matches, coach words, composed meals, and photo/text log review. */
export default function HubAnswer({ ask, day, sourceEpoch, onPlanned, hubAlive }: {
  ask: ReturnType<typeof useHubAsk>; day: HubDay; sourceEpoch?: number;
  onPlanned?: () => void; hubAlive?: { current: boolean };
}) {
  const [owner] = useState(() => currentAccountOrNull()?.userId ?? null);
  const [applied, setApplied] = useState<string | null>(null);
  const [tz] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const { response, catalog, asked, photo } = ask;
  const answer = response?.messages.findLast((m) => m.role === "assistant");
  const composed = (response?.composed ?? []).filter((m) => m.items.length > 0);
  const portion = response && asked && !composed.length && portionQuestion(asked.text) ? portionToLog(response.suggestions) : null;
  const saving = useFlying(hubApplyPrefix(owner));
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const out = !saving ? flightOutcome<string>(hubApplyPrefix(owner)) : undefined;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (out !== undefined) setApplied(out);
  }, [saving, owner]);
  const apply = (action: CoachAction) => {
    const h = ask.account();
    const flight = h ? applyAs(h, action, response?.rules ?? null, tz, () => hubAlive?.current ?? true) : null;
    if (!flight) return;
    setApplied("Saving…"); void flight.then((t) => { if (mounted.current) setApplied(t); });
  };
  const shown = applied ?? (saving ? "Saving…" : null);
  const withAcct = <T,>(fn: (h: AccountHandle, a: T) => void) => (a: T) => { const h = ask.account(); if (h) fn(h, a); };

  return <div className="flex min-w-0 flex-col gap-3">
    {(ask.loading || ask.reading) && <Thinking size="inline" label={ask.reading ? "Reading your photo…" : "Finding recipes that fit…"} />}
    {ask.matching && !portion && <Thinking size="inline" label="Matching your foods…" />}
    {ask.error && <Notice tone="error" title={ask.error.message}
      action={ask.error.retryable ? { label: "Try again", onClick: ask.retry } : undefined} />}
    {ask.logged && <Notice tone="success" title={ask.logged} />}
    {ask.confirm && <LogConfirm text={ask.confirm} label={day.label} busy={photo.logging !== null}
      onLog={() => ask.logIt(ask.confirm!)} onCancel={ask.cancelConfirm} />}
    {photo.review && <PanelReview key={photo.review.draft.draftId} pending={photo.review} label={day.label}
      onConfirm={ask.confirmReview} onCancel={photo.cancelReview} onDone={ask.reviewDone} />}
    {photo.shown && !ask.reading && !photo.review && <PhotoResult result={photo.shown} label={day.label}
      targetKcal={day.remaining?.kcal} busy={ask.busy} logging={photo.logging}
      onLogPlate={withAcct((h, f: number) => photo.reviewPlate(h, f))}
      onPick={withAcct((h, p: Parameters<typeof photo.reviewPick>[1]) => photo.reviewPick(h, p))}
      onSwitch={(r) => void ask.rereadPhoto(r)} />}
    {!photo.shown && ask.photoRead === "ingredients" && asked?.label === "Your photo" && !ask.loading && !ask.reading
      && <SwitchLine current="ingredients" busy={ask.busy} onSwitch={(r) => void ask.rereadPhoto(r)} />}
    {!ask.loading && catalog && catalog.length > 0 && <section aria-label="Recipes that match" className="flex min-w-0 flex-col gap-2">
      <h3 className="m-0 text-caption font-medium text-graphite">From the recipe catalog</h3>
      <CatalogRecipeResults blockId={`hub:${asked?.label ?? ""}`} sourceEpoch={sourceEpoch} stale={ask.catalogStale}
        recipes={catalog} initialDate={day.date} onPlanned={onPlanned} />
    </section>}
    {answer?.content && !ask.loading && <p role="status" className="m-0 text-body-md text-charcoal">
      {answer.content}<AiLabel provenance={ask.madeBy} className="ml-1.5 align-middle" /></p>}
    {portion && !ask.logged && <LogConfirm text={portion} label={day.label} busy={photo.logging !== null} onLog={() => ask.logIt(portion)} />}
    {!ask.loading && composed.length > 0 && <section aria-label="Meals that fit" className="flex min-w-0 flex-col gap-2">
      <h3 className="m-0 text-caption font-medium text-graphite">Meals built to fit</h3>
      {composed.map((meal, i) => <div key={`${meal.wish}-${i}`} className="flex flex-col gap-1">
        <p className="m-0 text-body-md font-medium text-charcoal">{meal.wish}</p>
        <CoachComposedCard messageId={answer?.id} cardIndex={response?.composed?.indexOf(meal)}
          meal={meal} tz={tz} onAction={apply} provenance={ask.madeBy} />
      </div>)}
      {shown && <Notice tone={shown === "Done." ? "success" : shown === "Saving…" || shown === USED_BEFORE ? "info" : "error"} title={shown} />}
    </section>}
  </div>;
}
