"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import Button from "@/components/ui/Button";
import DateField from "@/components/ui/DateField";
import Disclosure from "@/components/ui/Disclosure";
import GlassSelect from "@/components/ui/GlassSelect";
import Notice from "@/components/ui/Notice";
import { defaultShoppingDraft, draftProblem, realCalendarDate, type ShoppingDraft } from "@/lib/shopping/contracts";
import { isMealPeopleKey, MAX_DINERS, MIN_DINERS, normalizeMealPeople, pruneMealPeople, type MealPeopleKey } from "@/lib/shopping/diners";

export { defaultShoppingDraft, draftProblem, realCalendarDate, type ShoppingDraft };

const STANDARD_MEALS = [["meal-1", "Breakfast", "breakfast"], ["meal-2", "Lunch", "lunch"], ["meal-3", "Dinner", "dinner"], ["meal-4", "Snack", "snack"]] as const;
const COVERAGE_LABEL: Readonly<Record<MealPeopleKey, string>> = {
  breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack",
  "meal-1": "Meal 1", "meal-2": "Meal 2", "meal-3": "Meal 3", "meal-4": "Meal 4", "meal-5": "Meal 5", "meal-6": "Meal 6",
};
const COVERAGE_ORDER: readonly MealPeopleKey[] = ["breakfast", "lunch", "dinner", "snack", "meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"];
const ALIASES: Record<string, string> = { breakfast: "meal-1", lunch: "meal-2", dinner: "meal-3", snack: "meal-4" };

const utcNoon = (d: string) => { const v = realCalendarDate(d) ? new Date(`${d}T12:00:00Z`) : null; return v && !Number.isNaN(v.getTime()) ? v : null; };
const shiftDate = (d: string, days: number) => { const v = utcNoon(d); if (!v) return ""; v.setUTCDate(v.getUTCDate() + days); return v.toISOString().slice(0, 10); };
function monthEnd(start: string): string {
  const v = utcNoon(start);
  if (!v) return "";
  const next = new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth() + 1, 1, 12));
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(v.getUTCDate(), lastDay) - 1);
  return next.toISOString().slice(0, 10);
}

function coveredMealEntries(mealCoverage: readonly string[]) {
  const seen = new Set<MealPeopleKey>();
  for (const raw of mealCoverage) { const n = raw.trim().toLowerCase(); if (isMealPeopleKey(n)) seen.add(n); }
  return COVERAGE_ORDER.filter((k) => seen.has(k)).map((key) => ({ key, label: COVERAGE_LABEL[key] }));
}

const coverageSlot = (value: string) => { const n = value.trim().toLowerCase(); return /^meal-[1-6]$/.test(n) ? n : (ALIASES[n] ?? null); };

export default function ShoppingControls({ draft, onChange, onPreview, busy = false, storeNotes = "", onStoreNotesChange }: {
  draft: ShoppingDraft; onChange: (next: ShoppingDraft) => void; onPreview: () => void; busy?: boolean;
  storeNotes?: string; onStoreNotesChange?: (value: string) => void;
}) {
  const [custom, setCustom] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [peopleText, setPeopleText] = useState({ base: draft.people, value: String(draft.people) });
  const people = peopleText.base === draft.people ? peopleText.value : String(draft.people);
  const latestDraft = useRef(draft);
  const mounted = useRef(true);
  useEffect(() => { latestDraft.current = draft; }, [draft]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const commit = (next: ShoppingDraft) => { latestDraft.current = next; onChange(next); };
  const set = <K extends keyof ShoppingDraft>(key: K, value: ShoppingDraft[K]) => commit({ ...latestDraft.current, [key]: value });
  const updateCoverage = (nextCoverage: string[]) => {
    const { mealPeople: _old, ...rest } = latestDraft.current;
    const pruned = pruneMealPeople(_old, nextCoverage);
    commit(pruned ? { ...rest, mealCoverage: nextCoverage, mealPeople: pruned } : { ...rest, mealCoverage: nextCoverage });
  };
  const stepMealPeople = (key: MealPeopleKey, nextCount: number) => {
    const { mealPeople: _old, ...rest } = latestDraft.current;
    const cur = { ...(_old ?? {}) };
    const clamped = Math.min(MAX_DINERS, Math.max(MIN_DINERS, nextCount));
    if (clamped === rest.people) delete cur[key]; else cur[key] = clamped;
    const normalized = normalizeMealPeople(cur);
    commit(normalized ? { ...rest, mealPeople: normalized } : rest);
  };

  const coveredMeals = coveredMealEntries(draft.mealCoverage);
  const fallbackPeople = Number.isInteger(draft.people) && draft.people >= MIN_DINERS && draft.people <= MAX_DINERS ? draft.people : MIN_DINERS;
  const overrideCount = coveredMeals.filter(({ key }) => draft.mealPeople?.[key] !== undefined && draft.mealPeople[key] !== fallbackPeople).length;
  const range = draft.startDate && draft.endDate ? Math.round((new Date(`${draft.endDate}T12:00:00Z`).getTime() - new Date(`${draft.startDate}T12:00:00Z`).getTime()) / 86400000) + 1 : 0;
  const period = custom ? "Custom" : range === 7 ? "7 days" : range >= 28 && range <= 31 ? "Month" : "Custom";
  const problem = draftProblem(draft);

  function useLocation() {
    setLocationError(null);
    if (!navigator.geolocation) { setLocationError("This browser cannot share a location. Enter a ZIP or area instead."); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { if (mounted.current) { set("locale", `Near ${pos.coords.latitude.toFixed(2)}, ${pos.coords.longitude.toFixed(2)}`); setLocating(false); } },
      () => { if (mounted.current) { setLocating(false); setLocationError("Location was not shared. Enter a ZIP or area instead."); } },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  }

  const meals = [...STANDARD_MEALS, ...(["meal-5", "meal-6"] as const).filter((s) => draft.mealCoverage.some((v) => coverageSlot(v) === s)).map((s) => [s, `Meal ${s.slice(-1)}`, s] as const)];

  return <section className="shell"><div className="surface flex flex-col gap-4 p-4">
    <h2 className="m-0 text-title font-semibold">Plan this shop</h2>
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Period">
      {(["7 days", "Custom", "Month"] as const).map((value) => <Button key={value} className="min-w-0 px-2" aria-pressed={period === value}
        variant={period === value ? "primary" : "quiet"}
        onClick={() => { setCustom(value === "Custom"); if (value !== "Custom") set("endDate", value === "7 days" ? shiftDate(draft.startDate, 6) : monthEnd(draft.startDate)); }}>
        {value}
      </Button>)}
    </div>
    <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
      <label className="flex flex-col gap-1 text-sm">From<DateField label="From" className="min-h-11 px-3" value={draft.startDate}
        onChange={(next) => {
          const startDate = next ?? "";
          onChange({ ...draft, startDate, endDate: period === "7 days" ? shiftDate(startDate, 6) : period === "Month" ? monthEnd(startDate) : realCalendarDate(startDate) && draft.endDate < startDate ? startDate : draft.endDate });
        }} /></label>
      <label className="flex flex-col gap-1 text-sm">Through<DateField label="Through" className="min-h-11 px-3" min={draft.startDate} value={draft.endDate}
        onChange={(next) => { setCustom(true); set("endDate", next ?? ""); }} /></label>
    </div>
    <fieldset className="m-0 border-0 p-0">
      <legend className="mb-2 text-sm">Meals covered</legend>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Meals covered">
        {meals.map(([slot, label, value]) => {
          const selected = draft.mealCoverage.some((m) => coverageSlot(m) === slot);
          return <Button key={slot} variant={selected ? "primary" : "quiet"} aria-pressed={selected}
            onClick={() => { const rest = draft.mealCoverage.filter((m) => coverageSlot(m) !== slot); updateCoverage(selected ? rest : [...rest, value]); }}>{label}</Button>;
        })}
      </div>
    </fieldset>
    <div className="grid grid-cols-2 gap-3">
      <label className="flex flex-col gap-1 text-sm">People<input className="well min-h-11 px-3" type="number" min="1" max={MAX_DINERS} step="1" inputMode="numeric" value={people}
        onChange={(e) => { const v = e.target.value; const n = v.trim() === "" ? 0 : Number(v); const count = Number.isFinite(n) ? n : 0; setPeopleText({ base: count, value: v }); set("people", count); }} /></label>
      <div className="flex flex-col gap-1 text-sm">Cooking effort<GlassSelect aria-label="Cooking effort" value={draft.effort}
        onChange={(v) => set("effort", v as ShoppingDraft["effort"])}
        options={[{ value: "none", label: "No cooking" }, { value: "minimal", label: "Minimal" }, { value: "standard", label: "Standard" }]} /></div>
      {coveredMeals.length > 0 && <div className="col-span-2">
        <Disclosure variant="row" size="sm" title="Different for some meals" aside={overrideCount > 0 ? `${overrideCount} custom` : undefined} defaultOpen={overrideCount > 0}>
          <div className="flex flex-col gap-2 pt-1">{coveredMeals.map(({ key, label }) => {
            const count = draft.mealPeople?.[key] ?? fallbackPeople;
            const isCustom = draft.mealPeople?.[key] !== undefined && draft.mealPeople[key] !== fallbackPeople;
            return <div key={key} className="flex min-h-11 items-center justify-between gap-2">
              <span className="min-w-0 text-sm text-charcoal">{label}{isCustom && <span className="ml-1.5 text-tiny text-muted">custom</span>}</span>
              <div className="flex shrink-0 items-center gap-2" role="group" aria-label={`Diners for ${label}`}>
                <Button variant="tertiary" shape="circle" size="md" aria-label={`Fewer diners for ${label}`} disabled={count <= MIN_DINERS} onClick={() => stepMealPeople(key, count - 1)}><Minus size={16} aria-hidden="true" /></Button>
                <span className="numeral min-w-8 text-center text-body font-medium text-charcoal" aria-live="polite">{count}</span>
                <Button variant="tertiary" shape="circle" size="md" aria-label={`More diners for ${label}`} disabled={count >= MAX_DINERS} onClick={() => stepMealPeople(key, count + 1)}><Plus size={16} aria-hidden="true" /></Button>
              </div>
            </div>;
          })}</div>
        </Disclosure>
      </div>}
      <div className="flex flex-col gap-1 text-sm">List style<GlassSelect aria-label="List style" value={draft.mode} onChange={(v) => set("mode", v as ShoppingDraft["mode"])}
        options={[{ value: "simple", label: "Keep it simple" }, { value: "balanced", label: "Balanced" }]} /></div>
      <div className="flex flex-col gap-1 text-sm">Variety<GlassSelect aria-label="Variety" value={draft.variety} onChange={(v) => set("variety", v as ShoppingDraft["variety"])}
        options={[{ value: "repeat_friendly", label: "Repeat friendly" }, { value: "balanced", label: "Balanced" }, { value: "high", label: "More variety" }]} /></div>
      <label className="flex flex-col gap-1 text-sm">Max active minutes<input className="well min-h-11 px-3" type="number" min="1" value={draft.maxActiveMinutes ?? ""}
        onChange={(e) => set("maxActiveMinutes", e.target.value ? Number(e.target.value) : null)} /></label>
      <label className="flex flex-col gap-1 text-sm">Budget (optional)<input className="well min-h-11 px-3" type="number" min="0" step="0.01" value={draft.budgetAmount ?? ""}
        onChange={(e) => set("budgetAmount", e.target.value ? Number(e.target.value) : null)} /></label>
    </div>
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm">Shopping area (optional)<input className="well min-h-11 px-3" maxLength={80} placeholder="ZIP, city, or coarse address"
        value={draft.locale ?? ""} onChange={(e) => set("locale", e.target.value || null)} /></label>
      <Button variant="quiet" disabled={locating} onClick={useLocation}>{locating ? "Finding approximate area…" : "Use my location"}</Button>
      <label className="flex flex-col gap-1 text-sm">Preferred stores (optional notes)<input className="well min-h-11 px-3" maxLength={160} value={storeNotes}
        placeholder="Stores you already use" onChange={(e) => onStoreNotesChange?.(e.target.value)} /></label>
      {locationError && <Notice tone="error" title={locationError} />}
      <p className="ground-muted m-0 text-sm">Store notes stay on this device for this account. Nearby store search and local prices are unavailable.</p>
    </div>
    <fieldset className="m-0 border-0 p-0"><legend className="mb-2 text-sm">Which ingredients to use</legend>
      {([["none", "Prefer this list"], ["ingredients", "Use only these ingredients"], ["available_quantities", "Use only what I have"]] as const).map(([value, label]) => (
        <label key={value} className="flex min-h-11 items-center gap-3 text-sm"><input type="radio" name="shopping-lock" checked={draft.lockMode === value} onChange={() => set("lockMode", value)} />{label}</label>
      ))}
    </fieldset>
    {draft.lockMode !== "none" && <p className="ground-muted m-0 text-sm">Meals use only the ingredients you picked below and what you have, seasonings included. The preview lists anything that won&apos;t fit.</p>}
    {problem && <Notice tone="error" title={problem} />}
    <Button variant="primary" disabled={busy || problem !== null} onClick={onPreview}>{busy ? "Preparing preview…" : "Preview changes"}</Button>
  </div></section>;
}
