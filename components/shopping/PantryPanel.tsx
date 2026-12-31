"use client";
import { useState, type ReactNode } from "react";
import { Camera, X } from "lucide-react";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import PantryLevelChips from "@/components/shopping/PantryLevelChips";
import RecallReport from "@/components/shopping/RecallReport";
import { errMsg, ShopCard } from "@/components/shopping/shared";
import { currentAccountOrNull } from "@/lib/device/account";
import { ShoppingStaleRevision } from "@/lib/shopping-client";
import { formatLevelSummary, readFullGramsMap, setFullGrams, type PantryLevelKey } from "@/lib/shopping/pantry-levels";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { PantryItem } from "@/lib/shopping/types";

/** Pantry panel ("Have already") with inline remaining-level chips, rule marks, and recall reports. */
export default function PantryPanel({
  pantry, removing, onRemove, onUpdateGrams, onSnapPantry, error, capture, children, recalls, primaryCard = false,
}: {
  pantry: readonly PantryItem[]; removing: ReadonlySet<string>; onRemove?: (item: PantryItem) => void;
  onUpdateGrams?: (item: PantryItem, grams: number | null) => Promise<PantryItem | void>; onSnapPantry?: () => void;
  error: string | null; capture?: ReactNode; children?: ReactNode;
  recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>; primaryCard?: boolean;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [fullVersion, setFullVersion] = useState(0);
  const account = currentAccountOrNull();
  const fullMap = fullVersion >= 0 ? readFullGramsMap(account) : {};

  async function saveAmount(item: PantryItem, nextGrams: number | null, nextFull?: number) {
    if (!onUpdateGrams) return;
    setSavingId(item.id); setEditError(null);
    try {
      // A food that only a list knew has a row, and an id, of its own now.
      const id = (await onUpdateGrams(item, nextGrams))?.id ?? item.id;
      if (account && nextFull && nextFull > 0) { setFullGrams(account, id, nextFull); setFullVersion((v) => v + 1); }
    } catch (c) {
      const stale = c instanceof ShoppingStaleRevision
        || (c instanceof Error && /changed elsewhere|changed on another device/i.test(c.message));
      setEditError(stale ? "Changed on another device. The latest amount loaded; try again."
        : errMsg(c, `${item.name} did not save. Try again.`));
    } finally { setSavingId(null); }
  }

  return <ShopCard label="Have already" card={primaryCard ? "pantry-list" : undefined}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="m-0 text-title font-semibold">Have already</h2>
      {onSnapPantry && <Button variant="secondary" size="sm" leading={<Camera size={16} aria-hidden="true" />}
        onClick={onSnapPantry}>Snap your pantry</Button>}</div>
    {children}
    {!pantry.length ? <p className="ground-muted m-0 text-sm">Nothing here yet.</p>
      : <ul className="shop-divided-list m-0 flex list-none flex-col gap-2 p-0 text-sm">{pantry.map((item) => {
        // More in stock than one pack holds: the kept size is of an older, smaller pack, so ask again.
        const pack = fullMap[item.id] ?? null, stock = item.confirmedGrams ?? 0;
        const fullGrams = pack !== null && (Number.isInteger(pack) ? Math.round(stock) : stock) > pack ? null : pack;
        const summary = item.unsure ? "used up?" : formatLevelSummary(item.confirmedGrams, fullGrams);
        const open = expandedId === item.id; const panelId = `pantry-level-${item.id}`;
        return <li key={item.id} className="flex flex-col"><div className="flex min-h-11 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
            {onUpdateGrams ? <button type="button" aria-expanded={open} aria-controls={panelId}
              aria-label={`${item.name} · ${summary}. Change amount left`}
              onClick={() => { setEditError(null); setExpandedId((c) => c === item.id ? null : item.id); }}
              className="tap flex min-h-11 items-center justify-between gap-2 rounded-xl text-left text-sm text-charcoal">
              <span className="min-w-0 truncate font-medium">{item.name} · {summary}</span></button>
              : <span>{item.name} · {summary}</span>}
            <RuleMark mark={item.ruleMark} className="flex-wrap" />
            <RecallReport name={item.name} alerts={recalls?.get(item.id) ?? []} /></div>
          {onRemove && <button type="button" aria-label={`Remove ${item.name} from Have already`}
            disabled={removing.has(item.id)} aria-busy={removing.has(item.id) || undefined} onClick={() => onRemove(item)}
            className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted">
            <X size={16} aria-hidden="true" /></button>}</div>
          {onUpdateGrams && <DisclosurePanel id={panelId} open={open} keepMounted={false} className="pb-2 pt-1">
            <PantryLevelChips itemName={item.name} grams={item.confirmedGrams} fullGrams={fullGrams} disabled={savingId === item.id} packOnApply
              onSelectLevel={(_l: PantryLevelKey, g, full) => void saveAmount(item, g, full)}
              onCustomGrams={(g) => void saveAmount(item, g)} /></DisclosurePanel>}</li>;
      })}</ul>}
    {editError && <Notice tone="error" title={editError} />}{error && <Notice tone="error" title={error} />}{capture}
  </ShopCard>;
}
