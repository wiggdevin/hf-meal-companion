"use client";

import { useState } from "react";
import PantryPanel from "@/components/shopping/PantryPanel";
import { PantrySavingsLine, StillHaveIt } from "@/components/shopping/PantryExtras";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { PantryItem, ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { pantryNeedsReconfirm, pantrySavings } from "@/lib/shopping/value";

const PantryPhotoSheet = lazySheet(() => import("@/components/shopping/PantryPhotoSheet"), "Snap your pantry");
const PANTRY_SHEETS = [PantryPhotoSheet];

export type PantryTabProps = {
  pantry: readonly PantryItem[];
  removing: ReadonlySet<string>;
  pantryError: string | null;
  recalls: ReadonlyMap<string, readonly RecallReportAlert[]>;
  onRemove?: (item: PantryItem) => void;
  onUpdateGrams?: (item: PantryItem, grams: number | null) => Promise<void>;
  onReconfirm?: (item: PantryItem) => Promise<void>;
  onPantryPhoto?: (items: PantryItem[]) => void;
  lines: readonly ShoppingLine[];
  windows: readonly ShoppingPurchaseWindow[];
  prices?: PriceBookState;
  currency: string | null;
  today: string;
};

/**
 * Pantry tab (Blueprint §3.2, §3.4): strictly <= 2 primary cards:
 *   Card 1 (`data-primary-card="pantry-list"`): PantryPanel ("Have already") with inline level chips
 *     and "Snap your pantry" pill opening lazy PantryPhotoSheet.
 *   Card 2 (`data-primary-card="pantry-reconfirm"`): StillHaveIt reconfirm with PantrySavingsLine footer.
 */
export default function PantryTab({
  pantry,
  removing,
  pantryError,
  recalls,
  onRemove,
  onUpdateGrams,
  onReconfirm,
  onPantryPhoto,
  lines,
  windows,
  prices,
  currency,
  today,
}: PantryTabProps) {
  const [photoOpen, setPhotoOpen] = useState(false);
  useIdlePreload(PANTRY_SHEETS);

  const hasDue = Boolean(onReconfirm && pantry.some((item) => pantryNeedsReconfirm(item, today)));
  const hasSavings = Boolean(
    prices &&
    prices.status === "ready" &&
    pantrySavings({ lines, windows, quotes: prices.quotes, currency, asOf: today }),
  );
  // Keep Card 2 mounted whenever StillHaveIt or PantrySavingsLine has content (or once due rows
  // appeared so a conflict error notice inside StillHaveIt stays visible after a refresh).
  const [reconfirmMounted, setReconfirmMounted] = useState(hasDue);
  if (hasDue && !reconfirmMounted) setReconfirmMounted(true);
  const showCard2 = reconfirmMounted || hasDue || hasSavings;

  return (
    <div className="flex flex-col gap-4">
      <PantryPanel
        primaryCard
        pantry={pantry}
        removing={removing}
        error={pantryError}
        recalls={recalls}
        onRemove={onRemove}
        onUpdateGrams={onUpdateGrams}
        onSnapPantry={onPantryPhoto ? () => setPhotoOpen(true) : undefined}
      />

      {showCard2 && (
        <section className="shell" aria-label="Still have it?" data-primary-card="pantry-reconfirm">
          <div className="surface flex flex-col gap-3 p-4">
            <StillHaveIt pantry={pantry} today={today} onReconfirm={onReconfirm} />
            {prices && (
              <PantrySavingsLine
                lines={lines}
                windows={windows}
                prices={prices}
                currency={currency}
                asOf={today}
              />
            )}
          </div>
        </section>
      )}

      {photoOpen && onPantryPhoto && (
        <PantryPhotoSheet
          onConfirmed={(items) => onPantryPhoto(items)}
          onClose={() => setPhotoOpen(false)}
        />
      )}
    </div>
  );
}
