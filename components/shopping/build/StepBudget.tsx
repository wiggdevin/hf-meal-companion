"use client";
import { useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import PriceModeSelector from "@/components/shopping/PriceModeSelector";
import { BudgetPresetChips, CurrencyChips, SHOP_CURRENCIES } from "@/components/shopping/shared";
import { normalizePriceMode, type PriceMode } from "@/lib/shopping/pricing";
import styles from "./build.module.css";

export const CURRENCIES = SHOP_CURRENCIES;
export const defaultCurrency = (countryCode: string | null | undefined) => countryCode === "US" ? "USD" : null;

/** Build step 1: optional budget target, currency, and price strategy. */
export default function StepBudget({ amount, currency, countryCode, priceMode, onNext, onSkip }: {
  amount: number | null; currency: string | null; countryCode: string | null; priceMode?: PriceMode;
  onNext: (amount: number | null, currency: string | null, priceMode: PriceMode) => void; onSkip: () => void;
}) {
  const [text, setText] = useState(amount === null ? "" : String(amount));
  const [chosen, setChosen] = useState<string | null>(currency ?? defaultCurrency(countryCode));
  const [mode, setMode] = useState<PriceMode>(normalizePriceMode(priceMode));
  const [error, setError] = useState<string | null>(null);

  function next() {
    const trimmed = text.trim();
    if (!trimmed) { onNext(null, chosen, mode); return; }
    const value = Number(trimmed);
    if (!Number.isFinite(value) || value < 0 || value > 1_000_000) { setError("Enter an amount, like 120."); return; }
    if (!chosen) { setError("Pick a currency."); return; }
    onNext(Math.round(value * 100) / 100, chosen, mode);
  }

  return (
    <div className="flex flex-col gap-3">
      <h3 className="m-0 text-body font-semibold text-charcoal">Budget for this list?</h3>
      <BudgetPresetChips selected={text.trim()} currency={chosen ?? "USD"} label="Budget presets"
        onPick={(p) => { setText(String(p)); if (!chosen) setChosen(defaultCurrency(countryCode) ?? "USD"); setError(null); }} />
      <Field id="build-budget" label="Amount" inputMode="decimal" placeholder="Optional"
        className={styles.amount} value={text} error={error}
        onChange={(e) => { setText(e.target.value); setError(null); }} />
      <CurrencyChips value={chosen} label="Currency" onPick={(c) => { setChosen(c); setError(null); }} />
      <PriceModeSelector value={mode} onChange={setMode} />
      <p className="m-0 text-caption text-muted">Your list total tracks against this target once prices are recorded.</p>
      <div className="flex gap-2">
        <Button variant="tertiary" onClick={onSkip}>Skip</Button>
        <Button variant="primary" onClick={next}>Next</Button>
      </div>
    </div>
  );
}
