"use client";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Heart } from "lucide-react";
import Chip from "@/components/ui/Chip";
import Notice from "@/components/ui/Notice";
import { searchCatalogRecipes, type RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { recipesJudgedNow, useRecipeReader } from "@/lib/recipes/recipe-freshness";
import { BUDGET_PRESETS } from "@/lib/shopping/budget-summary";
import { formatMoney } from "@/lib/shopping/labels";

export const SHOP_CURRENCIES = ["USD", "CAD", "GBP", "EUR", "AUD"] as const;
export const errMsg = (c: unknown, fb: string) => c instanceof Error && c.message ? c.message : fb;

export function useBusyError() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<void>, fb: string) {
    setBusy(true); setError(null);
    try { await work(); } catch (c) { setError(errMsg(c, fb)); } finally { setBusy(false); }
  }
  return { busy, error, setError, run };
}
export const ShopCard = ({ label, card, children }: { label: string; card?: string; children: ReactNode }) => (
  <section className="shell" aria-label={label} data-primary-card={card}>
    <div className="surface flex flex-col gap-3 p-4">{children}</div>
  </section>
);
export const TabActionRow = ({ icon, title, subtitle, onClick }: {
  icon: ReactNode; title: string; subtitle: string; onClick: () => void;
}) => (
  <button type="button" aria-haspopup="dialog" onClick={onClick}
    className="tap flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-hairline px-3 py-2 text-left">
    <span className="flex min-w-0 items-center gap-2.5">{icon}
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-caption font-semibold text-charcoal">{title}</span>
        <span className="truncate text-tiny text-muted">{subtitle}</span>
      </span>
    </span>
    <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-muted" />
  </button>
);
export const ChipGroup = <T extends string | number>({ label, options, selected, disabled, className = "flex-wrap", onPick }: {
  label: string; options: readonly { value: T; label: string; disabled?: boolean }[];
  selected: (v: T) => boolean; disabled?: boolean; className?: string; onPick: (v: T) => void;
}) => (
  <div className={`pill-in flex gap-1 ${className}`} role="group" aria-label={label}>
    {options.map((o) => <Chip key={String(o.value)} selected={selected(o.value)}
      disabled={disabled || o.disabled} onClick={() => onPick(o.value)}>{o.label}</Chip>)}
  </div>
);
export const BudgetPresetChips = ({ selected, currency, disabled, label, onPick }: {
  selected?: number | string | null; currency: string; disabled?: boolean; label: string; onPick: (p: number) => void;
}) => <ChipGroup label={label} disabled={disabled} onPick={onPick} selected={(p) => selected === p || selected === String(p)}
  options={BUDGET_PRESETS.map((p) => ({ value: p, label: formatMoney(p, currency).replace(/\.00$/, "") }))} />;
export const CurrencyChips = ({ value, disabled, label, onPick }: {
  value: string | null; disabled?: boolean; label: string; onPick: (code: string) => void;
}) => <ChipGroup label={label} disabled={disabled} onPick={onPick} selected={(c) => value === c}
  options={SHOP_CURRENCIES.map((c) => ({ value: c, label: c }))} />;
export const HeartBtn = ({ saved, label, busy, size = 18, className = "", onClick }: {
  saved: boolean; label: string; busy?: boolean; size?: number; className?: string; onClick: () => void;
}) => (
  <button type="button" disabled={busy} aria-pressed={saved} aria-label={label} onClick={onClick}
    className={`tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-charcoal ${className}`.trim()}>
    <Heart size={size} aria-hidden="true" fill={saved ? "currentColor" : "none"} />
  </button>
);
export function useHaveRecipes(active: boolean, search: RecipeCatalogReader = searchCatalogRecipes) {
  const [recipes, setRecipes] = useState<RecipeCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null); const [attempt, setAttempt] = useState(0);
  const { reader, stale } = useRecipeReader<RecipeCandidate[]>({
    apply: (v) => { setRecipes(v); setError(null); }, judged: recipesJudgedNow,
  });
  const load = active && recipes === null;
  useEffect(() => {
    if (!load) return;
    void reader.read((sig) => search({ query: "", limit: 64 }, sig).then((b) => b.recipes))
      .then((o) => { if (o.status === "failed") setError(errMsg(o.error, "Recipes could not load.")); });
  }, [load, search, attempt, reader]);
  return { recipes, checking: recipes !== null && (stale || !recipesJudgedNow(recipes)), error, setError,
    retry: () => { setError(null); setAttempt((n) => n + 1); } };
}
export const HaveRecipesNotice = ({ loading, checking, empty, emptyText, error, onRetry }: {
  loading: boolean; checking: boolean; empty: boolean; emptyText: string; error: string | null; onRetry?: () => void;
}) => <>
  {loading && <p role="status" className="ground-muted m-0 text-sm">Loading recipes…</p>}
  {checking && <p role="status" className="ground-muted m-0 text-sm">Checking against your updated food rules…</p>}
  {empty && <p className="ground-muted m-0 text-sm">{emptyText}</p>}
  {error && <Notice tone="error" title={error} action={onRetry ? { label: "Retry", onClick: onRetry } : undefined} />}
</>;
