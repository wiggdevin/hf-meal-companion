"use client";

import { useId, useRef, useState } from "react";
import CatalogSearch from "@/components/CatalogSearch";
import Sheet from "@/components/Sheet";
import TimeWheelSheet, { normalizeTime, stepQuarter } from "@/components/TimeWheelSheet";
import ProjectedDayTotals, { type DayProjection } from "@/components/ProjectedDayTotals";
import { MacroFigure } from "@/components/nutrition/MacroText";
import Notice from "@/components/ui/Notice";
import Button from "@/components/ui/Button";
import RuleMark from "@/components/ui/RuleMark";
import VerdictTags, { addVerdict, type Verdict } from "@/components/ui/VerdictTags";
import { lineRuleMarks } from "@/components/SlotRuleMarks";
import { dbFood } from "@/lib/food-db";
import { componentFor, type Food } from "@/lib/foods";
import { addComponent, componentsForSlot, replaceComponent, slotDifference, stepComponent, sumComponents } from "@/lib/plan/slot-override";
import { servingOfDbFood } from "@/lib/catalog/serving";
import { completeComponentFromCatalog, type Per100g } from "@/lib/plan/catalog-component";
import { catalogSearchEnabled, getFoodDetail, openedVerdict, type CatalogRow } from "@/lib/catalog-client";
import { scanRulesStamp } from "@/lib/barcode/client";
import type { FoodComponent, Macros, RuleMark as RuleMarkValue, SlotOverride } from "@/lib/types";

const ROW = "rounded-2xl border border-hairline bg-surface", META = "text-tiny font-normal text-muted", LABEL = "text-tiny font-normal text-graphite";
const fmtQty = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const signed = (n: number) => (n > 0 ? `+${Math.round(n)}` : String(Math.round(n)));
const StepBtn = ({ children, onClick, ariaLabel }: { children: React.ReactNode; onClick: () => void; ariaLabel: string }) =>
  <Button shape="circle" aria-label={ariaLabel} onClick={onClick} className="text-graphite">{children}</Button>;

export default function EditSlotSheet({
  open, label, planned, override, target, foods, note, time, projection, replaced, ruleMarks, onSave, onClose, onSwap,
}: {
  open: boolean; label: string; planned: FoodComponent[]; override: SlotOverride | undefined; target: Macros | undefined;
  projection?: DayProjection; replaced?: Macros; ruleMarks?: (RuleMarkValue | null)[]; foods: Record<string, Food>;
  note?: string; time?: string; onSave: (components: FoodComponent[] | null, note?: string, time?: string) => void | Promise<void>;
  onClose: () => void; onSwap?: () => void;
}) {
  const [working, setWorking] = useState<FoodComponent[]>(() => componentsForSlot(planned, override));
  const [picking, setPicking] = useState<"add" | number | null>(null);
  const [pending, setPending] = useState<{ name: string; per100g: Per100g; grams: number; offPlan: string[]; unverified?: boolean } | null>(null);
  const [ui, setUi] = useState({ note: note ?? "", time: time ?? "", wheel: false, lookupFailed: false, saving: false, saveError: null as string | null });
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  // The note that was there when the sheet opened. One that nobody touched here is not sent: the coach can have changed it since.
  const timeId = useId(), markId = useId(), dismissed = useRef(false), [opened] = useState((note ?? "").trim());
  const marks = lineRuleMarks({ components: planned, componentRuleMarks: ruleMarks, eaten: replaced !== undefined }, working);
  const dismiss = () => { dismissed.current = true; onClose(); };

  async function save(components: FoodComponent[] | null, afterSave = onClose) {
    if (ui.saving) return;
    if (time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(ui.time)) { setUi((u) => ({ ...u, saveError: "Choose a valid meal time." })); return; }
    setUi((u) => ({ ...u, saving: true, saveError: null }));
    try { await onSave(components, ui.note.trim() === opened ? undefined : ui.note.trim(), time === undefined ? undefined : ui.time); if (!dismissed.current) afterSave(); }
    catch { setUi((u) => ({ ...u, saveError: "Your changes could not be saved. Try again." })); }
    finally { setUi((u) => ({ ...u, saving: false })); }
  }

  if (!open) return null;
  const total = sumComponents(working), difference = slotDifference(total, target);
  const line = pending && completeComponentFromCatalog(pending.name, pending.per100g, pending.grams);
  const place = (next: FoodComponent, verdict?: Verdict) => {
    if (verdict) setVerdicts((v) => addVerdict(v, next.name, verdict));
    setWorking((w) => (picking === "add" || picking === null ? addComponent(w, next) : replaceComponent(w, picking, next)));
    setPicking(null); setPending(null);
  };
  async function pickFromCatalog(row: CatalogRow) {
    setUi((u) => ({ ...u, lookupFailed: false }));
    if (row.offline) {
      const mine = row.offlineSource === "mine", food = mine ? undefined : dbFood(row.offlineFoodId ?? "");
      if (mine && foods[row.offlineFoodId ?? ""]) place(componentFor(foods[row.offlineFoodId ?? ""], 1), row);
      else if (food) setPending({ name: food.name, per100g: { protein: food.per100g.protein, carbohydrate: food.per100g.carbs, fat_total: food.per100g.fat, energy_kcal: food.per100g.kcal },
        grams: servingOfDbFood(food).defaultPortion?.grams ?? 100, offPlan: row.offPlan, unverified: row.unverified });
      else setUi((u) => ({ ...u, lookupFailed: true }));
      return;
    }
    if (row.catalogFoodId === null) return;
    const stamp = scanRulesStamp();
    const res = await getFoodDetail(row.catalogFoodId, row.revisionId === null ? {} : { revisionId: row.revisionId });
    if (res.kind !== "ok" && res.kind !== "cached") { setUi((u) => ({ ...u, lookupFailed: true })); return; }
    const portions = res.kind === "ok" ? res.detail.portions : res.revision.portions;
    const per100g: Per100g = res.kind === "cached" ? res.revision.per_100g : Object.fromEntries(Object.entries(res.detail.per100g).map(([k, v]) => [k, v.amount]));
    setPending({ name: res.kind === "ok" ? res.detail.description : res.revision.description, per100g, grams: (portions.find((p) => p.isDefault) ?? portions[0])?.gramWeight ?? 100, ...openedVerdict(row, res, stamp) });
  }

  return (
    <Sheet onClose={dismiss} title={label}>
      <fieldset disabled={ui.saving} className="min-w-0"><div className="flex flex-col gap-3">
        {picking !== null && pending !== null ? <>
          <p className={LABEL}>How much {pending.name.toLowerCase()} did you have?</p>
          <div className="flex flex-wrap gap-1.5 empty:hidden"><VerdictTags offPlan={pending.offPlan} unverified={pending.unverified} /></div>
          <div className="flex items-center gap-2">
            <input aria-label="Grams" inputMode="numeric" value={String(pending.grams)} className="well tap h-[52px] w-28 rounded-[12px] bg-transparent px-4 text-body-sm font-normal outline-none"
              onChange={(e) => { const g = Number(e.target.value.replace(/[^0-9.]/g, "")); setPending({ ...pending, grams: Number.isFinite(g) ? g : 0 }); }} />
            <span className={META}>grams</span>{line && <span className={META}>· {Math.round(line.macros.kcal)} kcal</span>}
          </div>
          {line ? <Button variant="primary" size="lg" block onClick={() => place(line, pending)}>That is what I had</Button>
            : <Notice tone="error" title="This food is missing some nutrition numbers. Pick another." />}
          <Button block onClick={() => setPending(null)}>Pick something else</Button>
        </> : picking !== null ? <>
          <p className={LABEL}>{picking === "add" ? "What else did you have?" : "What did you have instead?"}</p>
          {catalogSearchEnabled() && <CatalogSearch mine={foods} autoFocus onPick={(r) => void pickFromCatalog(r)} />}
          {ui.lookupFailed && <Notice tone="error" title="That food could not be read right now. Pick another, or one of yours below." />}
          <p className={LABEL}>Or one of your foods</p>
          <div className="flex flex-col gap-2">
            {Object.values(foods).filter((f) => f.status === "eats").map((f) => (
              <button key={f.id} type="button" aria-label={`Pick ${f.name}`} onClick={() => place(componentFor(f, 1))} className={`tap flex w-full items-center gap-3 px-3.5 py-3 text-left ${ROW}`}>
                <span className="min-w-0 flex-1 truncate text-caption font-normal">{f.name}</span><span className={`shrink-0 ${META}`}>{f.role}</span>
              </button>
            ))}
          </div>
          <Button block onClick={() => setPicking(null)}>Never mind</Button>
        </> : <>
          {time !== undefined && <div className="flex flex-col gap-2">
            <label htmlFor={timeId} className={LABEL}>Meal time</label>
            <div className="flex min-w-0 items-center gap-2">
              <StepBtn ariaLabel="Earlier meal time" onClick={() => setUi((u) => ({ ...u, time: stepQuarter(u.time, -1) }))}>−</StepBtn>
              <input id={timeId} type="text" inputMode="numeric" autoComplete="off" placeholder="HH:MM" value={ui.time}
                onChange={(e) => setUi((u) => ({ ...u, time: e.target.value }))} onBlur={() => setUi((u) => ({ ...u, time: normalizeTime(u.time) ?? u.time }))}
                className="well h-[52px] min-w-0 flex-1 px-4 text-center text-body-sm tabular-nums" />
              <StepBtn ariaLabel="Later meal time" onClick={() => setUi((u) => ({ ...u, time: stepQuarter(u.time, 1) }))}>+</StepBtn>
              <StepBtn ariaLabel="Choose meal time" onClick={() => setUi((u) => ({ ...u, wheel: true }))}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
                </svg>
              </StepBtn>
            </div>
          </div>}
          {ui.wheel && <TimeWheelSheet value={ui.time} onChange={(t) => setUi((u) => ({ ...u, time: t }))} onClose={() => setUi((u) => ({ ...u, wheel: false }))} />}
          <p className={LABEL}>What you actually had</p>
          {!working.length && <Notice tone="neutral" title="Nothing in this slot." />}
          <div className="flex flex-col gap-2">
            {working.map((c, i) => {
              const noted = marks[i] || verdicts[c.name]?.offPlan.length || verdicts[c.name]?.unverified;
              return <div key={`${c.name}-${i}`} className="flex items-center gap-2">
                <StepBtn ariaLabel={c.qty > 1 ? `One less ${c.name}` : `Take ${c.name} off`} onClick={() => setWorking((w) => stepComponent(w, i, -1))}>−</StepBtn>
                <button type="button" aria-label={`Change ${c.name}`} aria-describedby={noted ? `${markId}-${i}` : undefined}
                  onClick={() => setPicking(i)} className={`tap flex min-w-0 flex-1 flex-col gap-0.5 px-3.5 py-2.5 text-left ${ROW}`}>
                  <span className="truncate text-caption font-normal">{c.name}</span>
                  <span className={`truncate tabular-nums ${META}`}>{fmtQty(c.qty)} {c.unit} · {Math.round(c.macros.kcal)} kcal</span>
                  {!!noted && <span id={`${markId}-${i}`} className="flex flex-wrap gap-1.5 pt-1 empty:hidden">
                    <RuleMark mark={marks[i]} />{verdicts[c.name] && <VerdictTags {...verdicts[c.name]} />}
                  </span>}
                </button>
                <StepBtn ariaLabel={`One more ${c.name}`} onClick={() => setWorking((w) => stepComponent(w, i, 1))}>+</StepBtn>
              </div>;
            })}
          </div>
          <Button className="self-start" onClick={() => setPicking("add")}>Add something</Button>
          <div className="flex items-baseline justify-between pt-1">
            <span className={LABEL}><MacroFigure macro="kcal" value={total.kcal} /></span>
            {difference !== null && <span className={META}>{difference.kcal === 0 ? "on target" : `${signed(difference.kcal)} kcal vs target`}</span>}
          </div>
          {working.length > 0 && projection && <ProjectedDayTotals projection={projection} added={total} replaced={replaced} label={replaced ? "Updated day" : "If this meal is eaten"} />}
          <label className={`flex flex-col gap-2 ${LABEL}`}>Note
            <textarea value={ui.note} onChange={(e) => setUi((u) => ({ ...u, note: e.target.value }))}
              rows={3} maxLength={2000} placeholder="How was this meal?" className="well w-full resize-y px-4 py-3 text-body-sm font-normal" />
          </label>
          {ui.saveError && <Notice tone="error" title={ui.saveError} />}
          <Button variant="primary" size="lg" block status={ui.saving ? "pending" : undefined} onClick={() => void save(working)}>Save changes</Button>
          <Button block onClick={() => void save(null)}>Back to the plan</Button>
          {onSwap && <Button block onClick={() => void save(working, onSwap)}>Choose a different meal</Button>}
        </>}
      </div></fieldset>
    </Sheet>
  );
}
