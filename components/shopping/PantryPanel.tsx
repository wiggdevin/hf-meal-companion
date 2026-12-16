"use client";

import { useState, type ReactNode } from "react";
import { Camera, X } from "lucide-react";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import PantryLevelChips from "@/components/shopping/PantryLevelChips";
import RecallReport from "@/components/shopping/RecallReport";
import { currentAccountOrNull } from "@/lib/device/account";
import {
  formatLevelSummary,
  readFullGramsMap,
  setFullGrams,
  type PantryLevelKey,
} from "@/lib/shopping/pantry-levels";
import { ShoppingStaleRevision } from "@/lib/shopping-client";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { PantryItem } from "@/lib/shopping/types";

/**
 * Pantry panel ("Have already"): rows with inline remaining-level chips (Blueprint §3.4),
 * optional "Snap your pantry" sheet trigger, recall reports, and rule marks.
 */
export default function PantryPanel({
  pantry,
  removing,
  onRemove,
  onUpdateGrams,
  onSnapPantry,
  error,
  capture,
  children,
  recalls,
  primaryCard = false,
}: {
  pantry: readonly PantryItem[];
  removing: ReadonlySet<string>;
  onRemove?: (item: PantryItem) => void;
  /** Updates a pantry row's confirmed grams via PUT /api/shopping/pantry with expectedRevision. */
  onUpdateGrams?: (item: PantryItem, grams: number | null) => Promise<void>;
  /** Opens the lazy PantryPhotoSheet. */
  onSnapPantry?: () => void;
  error: string | null;
  capture?: ReactNode;
  children?: ReactNode;
  /** S9: FDA recall reports by pantry item id (a report to check, never a verdict). */
  recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>;
  primaryCard?: boolean;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [fullVersion, setFullVersion] = useState(0);

  const account = currentAccountOrNull();
  // Read device pack sizes on each render / version bump.
  const fullMap = fullVersion >= 0 ? readFullGramsMap(account) : {};

  async function saveAmount(item: PantryItem, nextGrams: number | null, nextFullGrams?: number) {
    if (!onUpdateGrams) return;
    setSavingId(item.id);
    setEditError(null);
    try {
      await onUpdateGrams(item, nextGrams);
      if (account && nextFullGrams && nextFullGrams > 0) {
        setFullGrams(account, item.id, nextFullGrams);
        setFullVersion((v) => v + 1);
      }
    } catch (cause) {
      if (cause instanceof ShoppingStaleRevision || (cause instanceof Error && /changed elsewhere|changed on another device/i.test(cause.message))) {
        setEditError("Changed on another device. The latest amount loaded; try again.");
      } else {
        setEditError(cause instanceof Error ? cause.message : `${item.name} did not save. Try again.`);
      }
    } finally {
      setSavingId(null);
    }
  }

  return (
    <section
      className="shell"
      aria-label="Have already"
      data-primary-card={primaryCard ? "pantry-list" : undefined}
    >
      <div className="surface flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-title font-semibold">Have already</h2>
          {onSnapPantry && (
            <Button
              variant="secondary"
              size="sm"
              leading={<Camera size={16} aria-hidden="true" />}
              onClick={onSnapPantry}
            >
              Snap your pantry
            </Button>
          )}
        </div>
        {children}
        {pantry.length === 0 && <p className="ground-muted m-0 text-sm">Nothing in your pantry yet.</p>}
        {pantry.length > 0 && (
          <ul className="shop-divided-list m-0 flex list-none flex-col gap-2 p-0 text-sm">
            {pantry.map((item) => {
              const fullGrams = fullMap[item.id] ?? null;
              const summary = formatLevelSummary(item.confirmedGrams, fullGrams);
              const open = expandedId === item.id;
              const panelId = `pantry-level-${item.id}`;
              return (
                <li key={item.id} className="flex flex-col">
                  <div className="flex min-h-11 items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
                      {onUpdateGrams ? (
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={panelId}
                          aria-label={`${item.name} · ${summary}. Change amount left`}
                          onClick={() => {
                            setEditError(null);
                            setExpandedId((current) => (current === item.id ? null : item.id));
                          }}
                          className="tap flex min-h-11 items-center justify-between gap-2 rounded-xl text-left text-sm text-charcoal"
                        >
                          <span className="min-w-0 truncate font-medium">
                            {item.name} · {summary}
                          </span>
                        </button>
                      ) : (
                        <span>{item.name} · {summary}</span>
                      )}
                      <RuleMark mark={item.ruleMark} className="flex-wrap" />
                      <RecallReport name={item.name} alerts={recalls?.get(item.id) ?? []} />
                    </div>
                    {onRemove && (
                      <button
                        type="button"
                        aria-label={`Remove ${item.name} from Have already`}
                        disabled={removing.has(item.id)}
                        aria-busy={removing.has(item.id) || undefined}
                        onClick={() => onRemove(item)}
                        className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {onUpdateGrams && (
                    <DisclosurePanel id={panelId} open={open} keepMounted={false} className="pb-2 pt-1">
                      <PantryLevelChips
                        itemName={item.name}
                        grams={item.confirmedGrams}
                        fullGrams={fullGrams}
                        disabled={savingId === item.id}
                        onSelectLevel={(_level: PantryLevelKey, nextGrams, nextFull) =>
                          void saveAmount(item, nextGrams, nextFull)}
                        onCustomGrams={(nextGrams) => void saveAmount(item, nextGrams)}
                      />
                    </DisclosurePanel>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {editError && <Notice tone="error" title={editError} />}
        {error && <Notice tone="error" title={error} />}
        {capture}
      </div>
    </section>
  );
}
