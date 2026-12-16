"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import PriceModeSelector from "@/components/shopping/PriceModeSelector";
import { BUDGET_PRESETS } from "@/lib/shopping/budget-summary";
import { formatMoney } from "@/lib/shopping/labels";
import { normalizePriceMode, type PriceMode } from "@/lib/shopping/pricing";
import styles from "./build.module.css";

export const CURRENCIES = ["USD", "CAD", "GBP", "EUR", "AUD"] as const;

/** USD only when the account's own stored country is the U.S.; any other country picks its own. */
export function defaultCurrency(countryCode: string | null | undefined): string | null {
  return countryCode === "US" ? "USD" : null;
}

/**
 * Step 1, Budget (Blueprint §3.6): an optional target and its currency. The Budget Overview card
 * on List compares the list's priced total against this target once prices are on file. A blank
 * amount keeps the chosen currency (Phase 20 1a D11), so the list can still be priced.
 */
export default function StepBudget({ amount, currency, countryCode, priceMode, onNext, onSkip }: {
  amount: number | null;
  currency: string | null;
  countryCode: string | null;
  priceMode?: PriceMode;
  onNext: (amount: number | null, currency: string | null, priceMode: PriceMode) => void;
  onSkip: () => void;
}) {
  const [text, setText] = useState(amount === null ? "" : String(amount));
  const [chosen, setChosen] = useState<string | null>(currency ?? defaultCurrency(countryCode));
  const [mode, setMode] = useState<PriceMode>(normalizePriceMode(priceMode));
  const [error, setError] = useState<string | null>(null);

  function next() {
    const trimmed = text.trim();
    // A blank amount keeps the chosen currency: the list is priced in it even with no budget.
    if (!trimmed) { onNext(null, chosen, mode); return; }
    const value = Number(trimmed);
    if (!Number.isFinite(value) || value < 0 || value > 1_000_000) { setError("Enter an amount, like 120."); return; }
    if (!chosen) { setError("Pick a currency."); return; }
    onNext(Math.round(value * 100) / 100, chosen, mode);
  }

  return (
    <div className="flex flex-col gap-3">
      <h3 className="m-0 text-body font-semibold text-charcoal">Budget for this list?</h3>
      <div className="pill-in flex flex-wrap gap-1" role="group" aria-label="Budget presets">
        {BUDGET_PRESETS.map((preset) => (
          <Chip
            key={preset}
            selected={text.trim() === String(preset)}
            onClick={() => {
              setText(String(preset));
              if (!chosen) setChosen(defaultCurrency(countryCode) ?? "USD");
              setError(null);
            }}
          >
            {formatMoney(preset, chosen ?? "USD").replace(/\.00$/, "")}
          </Chip>
        ))}
      </div>
      <Field id="build-budget" label="Amount" inputMode="decimal" placeholder="Optional"
        className={styles.amount} value={text} error={error}
        onChange={(event) => { setText(event.target.value); setError(null); }} />
      <div className="pill-in flex flex-wrap gap-1" role="group" aria-label="Currency">
        {CURRENCIES.map((code) => (
          <Chip key={code} selected={chosen === code} onClick={() => { setChosen(code); setError(null); }}>{code}</Chip>
        ))}
      </div>
      <PriceModeSelector value={mode} onChange={setMode} />
      <p className="m-0 text-caption text-muted">
        Your list total tracks against this target once prices are recorded.
      </p>
      <div className="flex gap-2">
        <Button variant="tertiary" onClick={onSkip}>Skip</Button>
        <Button variant="primary" onClick={next}>Next</Button>
      </div>
    </div>
  );
}
