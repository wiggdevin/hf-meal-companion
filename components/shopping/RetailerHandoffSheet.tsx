"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { createRetailerHandoffClient } from "@/lib/shopping/areas-handoff-client";
import {
  HANDOFF_CHANNELS,
  HANDOFF_NON_ORDER_WARNING,
  RETAILER_CATALOG,
  type HandoffChannel,
  type HandoffRequest,
  type HandoffSessionRecord,
  type RetailerHandoffPayload,
} from "@/lib/shopping/retailer-handoff";
import type { SavedStore } from "@/lib/shopping/saved-stores";

export type RetailerHandoffSheetProps = {
  periodId: string;
  stores: readonly SavedStore[];
  onClose: () => void;
  /** Optional injected port for tests; defaults to POST /api/shopping/handoff. */
  prepareHandoff?: (
    req: HandoffRequest,
  ) => Promise<{ session: HandoffSessionRecord; handoff: RetailerHandoffPayload; isOrderReceipt: false }>;
};

const CHANNEL_LABEL: Record<HandoffChannel, string> = {
  pickup: "Pickup",
  delivery: "Delivery",
  in_store: "In-store",
};

/**
 * Retailer basket handoff sheet (JADOS 04b).
 *
 * Re-checks open lines against current D4 food rules on the server, separates matched from
 * uncovered items, audits a non-receipt handoff session (`is_order_receipt = false`), and
 * explicitly warns that opening a link never places an order.
 */
export default function RetailerHandoffSheet({
  periodId,
  stores,
  onClose,
  prepareHandoff = createRetailerHandoffClient,
}: RetailerHandoffSheetProps) {
  const [retailerKey, setRetailerKey] = useState<string>(RETAILER_CATALOG[0].key);
  const [channel, setChannel] = useState<HandoffChannel>("pickup");
  const [storePlaceId, setStorePlaceId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<{
    session: HandoffSessionRecord;
    handoff: RetailerHandoffPayload;
  } | null>(null);

  async function handlePrepare() {
    setBusy(true);
    setError(null);
    try {
      const response = await prepareHandoff({
        periodId,
        retailerKey,
        channel,
        storePlaceId: storePlaceId || null,
      });
      setPrepared({ session: response.session, handoff: response.handoff });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare retailer handoff. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title="Retailer handoff"
      subtitle="Review matched and uncovered items before opening a retailer."
      onClose={onClose}
      footer={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            size="md"
            className="flex-1"
            disabled={busy}
            onClick={() => void handlePrepare()}
          >
            {busy ? "Checking items…" : prepared ? "Re-check basket" : "Prepare handoff"}
          </Button>
          {prepared?.handoff.handoffUrl && (
            <a
              href={prepared.handoff.handoffUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="tap inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full bg-surface px-4 text-caption font-medium text-charcoal no-underline"
            >
              <span>Open {prepared.handoff.retailerLabel}</span>
              <ExternalLink size={16} aria-hidden="true" />
            </a>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Notice tone="info" title="Not an order or checkout">
          {HANDOFF_NON_ORDER_WARNING}
        </Notice>

        {error && <Notice tone="error" title={error} />}

        <div className="flex flex-col gap-1.5">
          <span className="text-overline uppercase text-muted">Retailer</span>
          <div className="pill-in flex flex-wrap gap-1" role="group" aria-label="Retailer">
            {RETAILER_CATALOG.map((entry) => (
              <Chip
                key={entry.key}
                selected={retailerKey === entry.key}
                onClick={() => {
                  setRetailerKey(entry.key);
                  setPrepared(null);
                }}
              >
                {entry.label}
              </Chip>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-overline uppercase text-muted">Channel</span>
          <div className="pill-in flex flex-wrap gap-1" role="group" aria-label="Fulfillment channel">
            {HANDOFF_CHANNELS.map((ch) => (
              <Chip
                key={ch}
                selected={channel === ch}
                onClick={() => {
                  setChannel(ch);
                  setPrepared(null);
                }}
              >
                {CHANNEL_LABEL[ch]}
              </Chip>
            ))}
          </div>
        </div>

        {stores.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="handoff-store-select" className="text-overline uppercase text-muted">
              Store scope
            </label>
            <select
              id="handoff-store-select"
              value={storePlaceId}
              onChange={(event) => {
                setStorePlaceId(event.target.value);
                setPrepared(null);
              }}
              className="well min-h-11 rounded-2xl px-3 text-caption text-charcoal"
            >
              <option value="">All open items</option>
              {stores.map((store) => (
                <option key={store.placeId} value={store.placeId}>
                  {store.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {prepared && (
          <div className="flex flex-col gap-3 border-t border-hairline pt-2" aria-live="polite">
            <div className="flex flex-wrap items-center gap-2">
              <Tag tone="sage">{prepared.handoff.matchedCount} matched</Tag>
              <Tag tone="neutral">{prepared.handoff.uncoveredCount} uncovered</Tag>
              <Tag tone="neutral">No order placed</Tag>
            </div>

            <p className="m-0 text-tiny text-muted">{prepared.handoff.availabilityNotice}</p>

            {prepared.handoff.matched.length > 0 && (
              <CardFrame as="section" size="sm" level="inset" title="Matched items" titleAs="h3">
                <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0 text-caption text-charcoal">
                  {prepared.handoff.matched.map((item) => (
                    <li key={item.lineId} className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 break-words">{item.name}</span>
                      <span className="numeral shrink-0 text-tiny text-muted">
                        {item.buyGrams} g
                        {item.packs && item.packageGrams ? ` (${item.packs} × ${item.packageGrams} g)` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardFrame>
            )}

            {prepared.handoff.uncovered.length > 0 && (
              <CardFrame as="section" size="sm" tone="recess" title="Uncovered items" titleAs="h3">
                <ul className="m-0 mt-1.5 flex list-none flex-col gap-1.5 p-0 text-caption text-charcoal">
                  {prepared.handoff.uncovered.map((item) => (
                    <li key={item.lineId} className="border-t border-hairline pt-1.5 first:border-none first:pt-0">
                      <p className="m-0 font-medium">{item.name}</p>
                      <p className="m-0 text-tiny text-muted">{item.reason}</p>
                    </li>
                  ))}
                </ul>
              </CardFrame>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}
