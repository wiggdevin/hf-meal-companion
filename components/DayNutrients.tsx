"use client";

import { useId, useRef, useState } from "react";
import { DisclosureChevron, DisclosurePanel } from "@/components/ui/Disclosure";
import { MACRO_CODES, nutrientLabel, TRACKED_MICROS } from "@/lib/nutrients/codes";
import { driReference, lifeStageCounts, percentDri } from "@/lib/nutrients/dri";
import { formatAmount } from "@/lib/nutrients/format";
import { useLifeStages } from "@/lib/nutrients/life-stage-client";
import { microCoverage } from "@/lib/nutrients/totals";
import { dayHasPartialNutrition, dayNutrientTotals } from "@/lib/resolve";
import { PARTIAL_DAY_LINE } from "@/lib/nutrition-display";
import { PRESS_SLOP_PX, SWIPE_REVEAL_PX, swipeDismissDecision, todayDismissalKey } from "@/lib/today/presentation";
import type { ResolvedDay, Settings } from "@/lib/types";

const readDismissed = (k: string) => { try { return typeof window !== "undefined" && window.sessionStorage.getItem(k) === "1"; } catch { return false; } };
const writeDismissed = (k: string) => { try { window.sessionStorage.setItem(k, "1"); } catch {} };

export default function DayNutrients({ day, profile, accountId = null }: {
  day: ResolvedDay; profile: Pick<Settings, "sex" | "birthYear">; accountId?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [dismissedHere, setDismissedHere] = useState<ReadonlySet<string>>(() => new Set());
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [dragX, setDragX] = useState<number | null>(null);
  const microsId = `${useId().replace(/:/g, "")}-micros`;
  const cardKey = todayDismissalKey(accountId ?? "", day.date, "nutrients");
  const swipe = useRef<{ x: number; y: number; moved: boolean; captured: boolean } | null>(null);
  const suppressClick = useRef(false);

  const totals = dayNutrientTotals(day);
  const hidden = !totals.size || dismissedHere.has(cardKey) || (accountId !== null && readDismissed(cardKey));
  const stages = useLifeStages(accountId, !hidden && lifeStageCounts(profile, day.date));
  if (hidden) return null;
  const revealed = revealedKey === cardKey, rest = revealed ? -SWIPE_REVEAL_PX : 0, offset = dragX ?? rest;
  const dismiss = () => { if (accountId !== null) writeDismissed(cardKey); setDismissedHere((k) => new Set(k).add(cardKey)); setRevealedKey(null); setDragX(null);
    // The card leaves with the button that had focus: the plan heading below it takes focus.
    const next = document.querySelector<HTMLElement>(".plan-title h2");
    if (next) { next.tabIndex = -1; next.focus({ preventScroll: true }); }
  };
  const fiber = totals.get(MACRO_CODES.fiber), fiberG = fiber && fiber.itemsWithValue > 0 ? fiber.amount : null;
  const coverage = microCoverage(totals, TRACKED_MICROS), partial = dayHasPartialNutrition(day);
  const reference = driReference(profile, day.date, stages), fiberRef = reference.rows?.find((r) => r.code === MACRO_CODES.fiber)?.value;
  const fiberLine = fiberG === null ? "No fibre logged yet"
    : fiberRef !== undefined && Math.round(fiberG * 10) / 10 >= fiberRef ? `At or above the ${fiberRef} g reference`
    : partial ? `At least ${formatAmount(MACRO_CODES.fiber, fiberG, "g")} counted`
    : fiberRef !== undefined ? `Under the ${fiberRef} g reference` : null;

  return (
    <section id="day-nutrients" className="relative" aria-label="Nutrients today">
      {offset < 0 && <button type="button" tabIndex={-1} aria-hidden="true" onClick={dismiss}
        className="absolute inset-y-0 right-0 flex w-16 items-center justify-center text-caption text-alert">Clear</button>}
      <div data-swipe-card data-swipe={revealed ? "revealed" : "rest"} className="shell relative"
        style={{ translate: `${offset}px 0`, touchAction: "pan-y", transition: dragX === null ? "translate 200ms cubic-bezier(0.2, 0.8, 0.2, 1)" : undefined }}
        onPointerDown={(e) => {
          suppressClick.current = false; swipe.current = null;
          if ((e.pointerType === "mouse" && e.button !== 0) || (e.target instanceof Element && e.target.closest("button, a, input, select, textarea, [role='button']"))) return;
          swipe.current = { x: e.clientX, y: e.clientY, moved: false, captured: false };
        }}
        onPointerMove={(e) => {
          const s = swipe.current; if (!s) return;
          const dx = e.clientX - s.x, dy = e.clientY - s.y;
          if (Math.hypot(dx, dy) > PRESS_SLOP_PX) s.moved = true;
          if (!s.moved || Math.abs(dx) <= Math.abs(dy)) return;
          if (!s.captured) { s.captured = true; e.currentTarget.setPointerCapture?.(e.pointerId); }
          setDragX(Math.min(0, rest + dx));
        }}
        onPointerUp={(e) => {
          const s = swipe.current; swipe.current = null; setDragX(null); if (!s?.moved) return;
          suppressClick.current = true;
          const decision = swipeDismissDecision(rest + e.clientX - s.x, e.clientY - s.y);
          if (decision === "dismiss") dismiss(); else setRevealedKey(decision === "reveal" ? cardKey : null);
        }}
        onPointerCancel={() => { swipe.current = null; setDragX(null); }}
        onClickCapture={(e) => { if (!suppressClick.current || e.detail === 0) { suppressClick.current = false; return; } suppressClick.current = false; e.stopPropagation(); }}>
        <div className="surface flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-eyebrow-sm uppercase tracking-[0.2em] text-muted">Fibre</span>
            <span className="flex items-center gap-1">
              <span className="text-subheading tabular-nums text-charcoal ">{formatAmount(MACRO_CODES.fiber, fiberG, "g")}</span>
              <button type="button" aria-label="Clear the nutrients card for this day" onClick={dismiss}
                className="tap -my-2 -mr-2 flex h-11 items-center justify-center rounded-full px-3 text-caption text-muted focus-visible:outline-2 focus-visible:outline-primary">Clear</button>
            </span>
          </div>
          {fiberLine && <p className="text-caption font-normal text-graphite">{fiberLine}</p>}
          {partial && <p className="text-caption font-normal text-muted" data-partial-day="">{PARTIAL_DAY_LINE}</p>}
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={open ? microsId : undefined} className="pill tap self-start">
            <span className="pill-in flex h-11 items-center gap-1.5 px-4 text-caption text-graphite">
              {coverage.covered} of {coverage.tracked} nutrients have data today <DisclosureChevron open={open} size={16} />
            </span>
          </button>
          <DisclosurePanel id={microsId} open={open} keepMounted={false}>
            <dl className="flex flex-col gap-1.5 border-t border-hairline pt-3">
              {TRACKED_MICROS.map((code, i) => {
                const total = totals.get(code), measured = total && total.itemsWithValue > 0, pct = percentDri(total, reference.rows?.[i]);
                return <div key={code} className="flex items-baseline justify-between gap-3">
                  <dt className="truncate text-caption font-normal text-graphite">{nutrientLabel(code)}</dt>
                  <dd className="shrink-0 text-caption tabular-nums text-charcoal ">
                    {formatAmount(code, measured ? total.amount : null, total?.unit ?? "")}
                    {pct !== null && measured && <span className="pl-2 font-normal text-text-faint">{Math.round(pct)}% of reference</span>}
                  </dd>
                </div>;
              })}
            </dl>
          </DisclosurePanel>
          <p className="text-tiny font-normal text-text-faint">Information only, not targets. {reference.note}</p>
        </div>
      </div>
    </section>
  );
}
