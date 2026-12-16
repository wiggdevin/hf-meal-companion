"use client";

import { useState } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import PriceModeSelector from "@/components/shopping/PriceModeSelector";
import ValueTable from "@/components/shopping/ValueTable";
import { compareStores, formatQuoteAge, type StoreComparisonEntry } from "@/lib/shopping/compare-stores";
import { formatMoney } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import { normalizePriceMode, type PriceMode } from "@/lib/shopping/pricing";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

export type StoreCompareSheetProps = {
  openLines: readonly ShoppingLine[];
  windows: readonly ShoppingPurchaseWindow[];
  period: (Pick<ShoppingPeriod, "currency" | "budgetAmount"> & { priceMode?: PriceMode }) | null;
  stores: readonly SavedStore[];
  prices: PriceBookState;
  today: string;
  readComplete: boolean;
  onRetryPrices?: () => void;
  /** Deliberate tap to assign open lines to one store. Absent: view-only. */
  onChooseStore?: (placeId: string) => Promise<void>;
  /** Optional handler to persist price mode changes (`save_money` | `balanced` | `premium`). */
  onChangePriceMode?: (mode: PriceMode) => Promise<void>;
  /** Renders the comparison body inline (Card 2 on the Stores tab, Blueprint §3.2) instead of a modal Sheet. */
  inline?: boolean;
  /** Optional full list lines for the ValueTable shown in inline mode or inside the sheet. */
  valueLines?: readonly ShoppingLine[];
  weekChecked?: (line: ShoppingLine) => boolean | null;
  onClose: () => void;
};

function MissingLinesBlock({ entry }: { entry: StoreComparisonEntry }) {
  if (entry.missingLines.length === 0) return null;
  const list = (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-tiny text-muted">
      {entry.missingLines.map((item) => (
        <li key={item.lineId} className="break-words">
          <span className="font-medium text-graphite">{item.name}</span> — {item.reason}
        </li>
      ))}
    </ul>
  );
  if (entry.missingLines.length > 6) {
    return (
      <div className="border-t border-hairline pt-2">
        <Disclosure variant="row" title="Not priced" count={entry.missingLines.length}>
          {list}
        </Disclosure>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1 border-t border-hairline pt-2">
      <p className="m-0 text-tiny font-medium text-graphite">
        Not priced ({entry.missingLines.length})
      </p>
      {list}
    </div>
  );
}

/**
 * On-demand store comparison sheet (JADOS 04a / JD-007).
 * Prices the same open lines once per saved store with `strictStore: true`.
 * Never alters store assignments until the person deliberately taps a store.
 */
export default function StoreCompareSheet({
  openLines,
  windows,
  period,
  stores,
  prices,
  today,
  readComplete,
  onRetryPrices,
  onChooseStore,
  onChangePriceMode,
  inline = false,
  valueLines,
  weekChecked,
  onClose,
}: StoreCompareSheetProps) {
  const [busyStoreId, setBusyStoreId] = useState<string | null>(null);
  const [modeBusy, setModeBusy] = useState(false);
  const [localMode, setLocalMode] = useState<PriceMode | null>(null);
  const [chooseError, setChooseError] = useState<string | null>(null);
  const activePriceMode = localMode ?? normalizePriceMode(period?.priceMode);

  const comparison =
    prices.status === "ready"
      ? compareStores({
          period,
          openLines,
          windows,
          stores,
          quotes: prices.quotes,
          priceMode: activePriceMode,
          asOf: today,
          readComplete,
        })
      : null;

  async function changeMode(next: PriceMode) {
    setLocalMode(next);
    if (!onChangePriceMode) return;
    setModeBusy(true);
    setChooseError(null);
    try {
      await onChangePriceMode(next);
    } catch (cause) {
      setLocalMode(null);
      setChooseError(cause instanceof Error ? cause.message : "Could not save price mode. Try again.");
    } finally {
      setModeBusy(false);
    }
  }

  async function choose(placeId: string) {
    if (!onChooseStore || busyStoreId !== null) return;
    setBusyStoreId(placeId);
    setChooseError(null);
    try {
      await onChooseStore(placeId);
      if (!inline) onClose?.();
    } catch (cause) {
      setChooseError(
        cause instanceof Error ? cause.message : "Could not update the store on these items. Try again.",
      );
    } finally {
      setBusyStoreId(null);
    }
  }

  const body = (
    <div className="flex flex-col gap-3">
      {chooseError && <Notice tone="error" title={chooseError} />}

        <PriceModeSelector
          value={activePriceMode}
          disabled={modeBusy}
          onChange={(mode) => void changeMode(mode)}
          showDescription={false}
        />
        {comparison && <p className="m-0 text-tiny text-muted">{comparison.modeNote}</p>}

        {prices.status === "off" ? (
          <Notice tone="neutral" title="Store prices are turned off.">
            Store prices aren&apos;t available for this account yet, so stores can&apos;t be compared.
          </Notice>
        ) : prices.status === "loading" ? (
          <p role="status" className="m-0 text-sm text-muted">
            Loading store prices…
          </p>
        ) : prices.status === "failed" ? (
          <Notice
            tone="error"
            title="Store prices could not load."
            action={onRetryPrices ? { label: "Retry", onClick: onRetryPrices } : undefined}
          >
            Your saved prices couldn&apos;t be read right now. Try again to compare stores.
          </Notice>
        ) : stores.length === 0 ? (
          <Notice tone="neutral" title="No saved stores yet.">
            Save stores in Have AI build my list or Shop mode, then record prices to compare them here.
          </Notice>
        ) : !comparison || comparison.totalLines === 0 ? (
          <Notice tone="neutral" title="No open items to compare.">
            Everything on this list is already in the cart or covered by your pantry.
          </Notice>
        ) : (
          <>
            {!comparison.readComplete && (
              <Notice tone="attention" title="Part of this list didn't load.">
                Shown amounts are lower bounds and no whole-list winner is named.
              </Notice>
            )}

            {stores.length === 1 && (
              <Notice tone="info" title="Only one saved store.">
                Save another store to compare baskets side by side. One store is never called cheapest on its own.
              </Notice>
            )}

            {comparison.mixedCurrency && (
              <Notice
                tone="attention"
                title={`Prices are in more than one currency (${comparison.currencies.join(", ")}).`}
              >
                No store is named cheapest across mixed currencies.
              </Notice>
            )}

            {!comparison.hasAnyFreshPrice && !comparison.mixedCurrency && (
              comparison.hasStalePrices ? (
                <Notice tone="attention" title="Only old prices are on file.">
                  Prices older than 30 days are left out. Record fresh prices in Shop mode to compare stores.
                </Notice>
              ) : comparison.currency === null ? (
                <Notice tone="neutral" title="No currency set yet.">
                  Set a currency on this list or record prices in Shop mode to compare stores.
                </Notice>
              ) : (
                <Notice tone="neutral" title="No prices on file for these items yet.">
                  Record prices as you tick items in Shop mode to compare your saved stores.
                </Notice>
              )
            )}

            {comparison.hasStalePrices && comparison.hasAnyFreshPrice && (
              <Notice tone="attention" title="Some saved prices are over 30 days old.">
                Old prices are left out so totals stay accurate.
              </Notice>
            )}

            {stores.length >= 2 && comparison.winner?.kind === "cheapest" && (
              <Notice
                tone="success"
                title={`${comparison.winner.storeName} is cheapest for all ${comparison.totalLines} ${comparison.totalLines === 1 ? "item" : "items"} (${formatMoney(comparison.winner.total, comparison.currency)}).`}
              >
                Every saved store has a fresh price for every open item in {comparison.currency}. Choosing a store below is up to you.
              </Notice>
            )}

            {stores.length >= 2 && comparison.winner?.kind === "tied" && (
              <Notice
                tone="info"
                title={`Tied lowest at ${formatMoney(comparison.winner.total, comparison.currency)} (${comparison.winner.storeNames.join(" and ")}).`}
              >
                Every saved store has a fresh price for all {comparison.totalLines} {comparison.totalLines === 1 ? "item" : "items"} in {comparison.currency}.
              </Notice>
            )}

            {stores.length >= 2 && comparison.winner === null && (comparison.hasAnyFreshPrice || comparison.mixedCurrency) && (
              <CardFrame
                as="section"
                size="sm"
                tone="recess"
                title="No whole-list winner"
                titleAs="h3"
                aria-label="Items priced at all stores"
              >
                <div className="mt-2 flex flex-col gap-2">
                  <p className="m-0 text-caption text-graphite">
                    Not every store has a fresh price for every item in one currency, so no store is named cheapest for the whole list.
                  </p>
                  {comparison.sharedLines.length > 0 && comparison.currency ? (
                    <>
                      <p className="m-0 text-caption font-medium text-charcoal">
                        Compared on the same {comparison.sharedLines.length} of {comparison.totalLines}{" "}
                        {comparison.totalLines === 1 ? "item" : "items"} priced at all {comparison.stores.length} stores:
                      </p>
                      <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Shared items totals">
                        {comparison.sharedRanking.map((row) => (
                          <li
                            key={row.storeId}
                            className="flex min-w-0 items-baseline justify-between gap-2 border-t border-hairline pt-1.5 text-caption"
                          >
                            <span className="min-w-0 break-words text-charcoal">{row.storeName}</span>
                            <span className="numeral shrink-0 font-semibold text-charcoal">
                              {formatMoney(row.subtotal, comparison.currency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="m-0 break-words text-tiny text-muted">
                        Shared items: {comparison.sharedLines.map((l) => l.name).join(", ")}
                      </p>
                    </>
                  ) : (
                    <p className="m-0 text-caption text-muted">
                      0 of {comparison.totalLines} {comparison.totalLines === 1 ? "item has" : "items have"} fresh prices at all {comparison.stores.length} stores.
                    </p>
                  )}
                </div>
              </CardFrame>
            )}

            <ul className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Saved store comparisons">
              {comparison.stores.map((entry) => {
                const assignedCount = openLines.filter(
                  (line) => line.storePlaceId === entry.store.placeId,
                ).length;
                const allAssigned = openLines.length > 0 && assignedCount === openLines.length;
                const setElsewhere = openLines.filter(
                  (line) => line.storePlaceId && line.storePlaceId !== entry.store.placeId,
                ).length;
                const isCheapest =
                  comparison.winner?.kind === "cheapest" &&
                  comparison.winner.storeId === entry.store.placeId;
                const isTied =
                  comparison.winner?.kind === "tied" &&
                  comparison.winner.storeIds.includes(entry.store.placeId);

                return (
                  <CardFrame key={entry.store.placeId} as="li" size="sm" level="inset">
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="m-0 min-w-0 break-words text-body font-semibold text-charcoal">
                          {entry.store.name}
                        </h3>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isCheapest && <Tag tone="sage">Cheapest</Tag>}
                          {isTied && <Tag tone="neutral">Tied lowest</Tag>}
                          {allAssigned ? (
                            <Tag tone="olive">Current store</Tag>
                          ) : assignedCount > 0 ? (
                            <Tag tone="neutral">
                              {assignedCount} of {openLines.length} set here
                            </Tag>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        {entry.complete && entry.completeTotal !== null ? (
                          <p className="m-0 flex flex-wrap items-baseline gap-1.5">
                            <span className="numeral text-numeral-md text-charcoal">
                              {formatMoney(entry.completeTotal, comparison.currency)}
                            </span>
                            <span className="text-tiny text-muted">all items priced</span>
                          </p>
                        ) : entry.knownSubtotal !== null ? (
                          <p className="m-0 text-body font-semibold text-charcoal">
                            <span className="numeral">
                              At least {formatMoney(entry.knownSubtotal, comparison.currency)}
                            </span>
                          </p>
                        ) : (
                          <p className="m-0 text-body font-medium text-muted">No price</p>
                        )}
                        <span className="text-caption text-muted">
                          {entry.pricedLines} of {entry.totalLines} priced
                        </span>
                      </div>

                      <p className="m-0 text-tiny text-muted">{formatQuoteAge(entry.oldestQuoteDays)}</p>

                      <MissingLinesBlock entry={entry} />

                      {onChooseStore && !allAssigned && openLines.length > 0 && (
                        <div className="pt-1">
                          <Button
                            variant="secondary"
                            size="md"
                            block
                            disabled={busyStoreId !== null}
                            status={busyStoreId === entry.store.placeId ? "pending" : undefined}
                            onClick={() => void choose(entry.store.placeId)}
                          >
                            Use {entry.store.name}
                          </Button>
                          {setElsewhere > 0 && (
                            <p className="m-0 pt-1 text-tiny text-muted">
                              Also moves {setElsewhere} {setElsewhere === 1 ? "item" : "items"} you set to another store.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </CardFrame>
                );
              })}
            </ul>

            <p className="m-0 text-tiny text-muted">
              Taxes, fees, and travel are not included. Prices come from your saved price book only.
            </p>
          </>
        )}
        {prices.status === "ready" && valueLines && valueLines.length > 0 && (
          <ValueTable
            lines={valueLines}
            quotes={prices.quotes}
            weekChecked={weekChecked}
            currency={period?.currency ?? null}
            asOf={today}
          />
        )}
      </div>
  );

  if (inline) return body;

  return (
    <Sheet
      title="Compare stores"
      subtitle="Same open items, priced from your saved price book."
      onClose={onClose ?? (() => {})}
    >
      {body}
    </Sheet>
  );
}
