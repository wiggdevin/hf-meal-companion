"use client";

import { formatMoney } from "@/lib/shopping/labels";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { ShoppingLine } from "@/lib/shopping/types";
import { lineValue } from "@/lib/shopping/value";

/** B3 on Budget: each open line's cost per 100 g and per 30 g protein, `—` when unknown. */
export default function ValueTable({ lines, quotes, currency, asOf, weekChecked }: {
  lines: readonly ShoppingLine[]; quotes: readonly PriceBookQuote[]; currency: string | null; asOf: string;
  /** The List panel's window-aware tick for a monthly plan item (null: no weeks, use `checked`). */
  weekChecked?: (line: ShoppingLine) => boolean | null;
}) {
  const done = (line: ShoppingLine) =>
    (line.origin === "plan" ? weekChecked?.(line) ?? null : null) ?? line.checked;
  const open = lines.filter((line) => !done(line));
  if (open.length === 0) return null;
  const cell = (amount: number | null) => amount === null ? "—" : formatMoney(amount, currency);
  return <section className="shell" aria-label="Value"><div className="surface flex flex-col gap-3 p-4">
    <h2 className="m-0 text-title font-semibold">Value</h2>
    <p className="ground-muted m-0 text-sm">From each item&apos;s latest price in the last 30 days, at its store when one is set.</p>
    <table className="w-full text-sm">
      <thead><tr className="text-left text-muted">
        <th scope="col" className="py-1 font-medium">Item</th>
        <th scope="col" className="py-1 pl-3 text-right font-medium">Per 100 g</th>
        <th scope="col" className="py-1 pl-3 text-right font-medium">Per 30 g protein</th>
      </tr></thead>
      <tbody>{open.map((line) => {
        const value = lineValue({ line, quotes, currency, asOf });
        return <tr key={line.id}>
          <th scope="row" className="border-t border-hairline py-2 text-left font-normal">{line.name}</th>
          <td className="numeral border-t border-hairline py-2 text-right">{cell(value.per100g)}</td>
          <td className="numeral border-t border-hairline py-2 text-right">{cell(value.per30gProtein)}</td>
        </tr>;
      })}</tbody>
    </table>
  </div></section>;
}
