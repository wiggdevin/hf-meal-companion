"use client";

import { ChevronRight } from "lucide-react";
import { formatMoney } from "@/lib/shopping/labels";

export type ListPriceFooterProps = {
  estimatedTotal: number | null;
  pricedLines: number;
  requiredLines: number;
  currency: string | null;
  onCompareStores: () => void;
};

/**
 * Sticky price footer at the bottom of Card 1 on List (Blueprint §3.2, §3.5).
 * Shows "Est. $86.40 · 18 of 22 priced · Compare stores ›" and never fabricates $0 when unpriced.
 */
export default function ListPriceFooter({
  estimatedTotal,
  pricedLines,
  requiredLines,
  currency,
  onCompareStores,
}: ListPriceFooterProps) {
  const summaryText =
    estimatedTotal !== null && pricedLines > 0
      ? `Est. ${formatMoney(estimatedTotal, currency)} · ${pricedLines} of ${requiredLines} priced`
      : requiredLines > 0
        ? `0 of ${requiredLines} priced`
        : "No prices yet";

  return (
    <div className="shop-price-footer" role="region" aria-label="Estimated list total">
      <span className="numeral text-caption font-medium text-charcoal">{summaryText}</span>
      <button type="button" className="shop-price-footer-cta tap" onClick={onCompareStores}>
        <span>Compare stores</span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
