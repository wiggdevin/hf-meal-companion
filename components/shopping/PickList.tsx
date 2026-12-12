"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import CappedList from "@/components/MyFoods.list";
import { useFoodFavorites } from "@/components/MyFoods.favorites";
import PickRow from "@/components/shopping/PickRow";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, isCurrent, onAccountGone, onAccountReady } from "@/lib/device/account";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { currentEligibleView } from "@/lib/foods/rule-marks";
import { loadTaste } from "@/lib/foods/taste-client";
import { groupByAisle, type Aisle } from "@/lib/foods/aisle";
import { byAisle, pickSources, type PickItem, type PickStarRow, type PickTasteRow } from "@/lib/shopping/pick-sources";
import { FAVORITES_CHANGED_EVENT } from "@/lib/favorites";
import { listFavorites } from "@/lib/favorites-client";
import type { ShoppingLine } from "@/lib/shopping/types";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";

/**
 * "Pick from your foods" (UI makeover W7 §7.1 item 4), replacing the old Favorites pills:
 * Favorites (Favored foods, starred first) and Often eaten, each grouped by aisle in lists of six.
 * (The "Add something else" box moved to the top of the list: QuickAddBar.) "+" adds a manual line;
 * ✓ takes off only a manual unchecked line. Each tap shows at once and busies only its own row, so
 * several Favorites can be tapped in a row; a failed save rolls its row back.
 * Avoid foods are never offered; a food off the rules shows its mark and cannot be added.
 */
export default function PickList({ lines, onAdd, onRemove, overrides }: {
  lines: readonly ShoppingLine[];
  /** The account's own sections by item name (S2). */
  overrides?: ReadonlyMap<string, Aisle>;
  onAdd: (names: string[]) => Promise<void>;
  onRemove: (line: ShoppingLine) => Promise<void>;
}) {
  const stars = useFoodFavorites();
  const [foods, setFoods] = useState(() => loadStore().foods);
  const [verified, setVerified] = useState<ReadonlySet<string> | undefined>(undefined);
  const [taste, setTaste] = useState<PickTasteRow[]>([]);
  const [starRows, setStarRows] = useState<PickStarRow[]>([]);
  /** Rows with a save out: only these are held, so another row can be tapped meanwhile. */
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(() => new Set());
  /** What a tapped row shows until its save answers (true: on the list). */
  const [optimistic, setOptimistic] = useState<Readonly<Record<string, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const readSerial = useRef(0);

  useEffect(() => {
    let live = true;
    const read = () => {
      const account = currentAccountOrNull();
      if (!account) return;
      // A later read supersedes an earlier one still in flight: its answer is dropped.
      const serial = ++readSerial.current;
      const fresh = () => live && serial === readSerial.current && isCurrent(account);
      const store = loadStore();
      setFoods(store.foods);
      void loadEligibleLocalFoodIds(account, store.foods)
        .then((set) => { if (fresh()) setVerified(set); })
        .catch(() => { if (fresh()) setVerified(undefined); });
      void loadTaste({ account }).then((answer) => {
        if (fresh()) setTaste(answer.status === "ok" ? [...answer.items] : []);
      });
      void listFavorites().then((rows) => {
        if (fresh()) setStarRows(rows.filter((row) => row.kind === "food").map((row) => ({ name: row.name })));
      }).catch(() => { if (fresh()) setStarRows([]); });
    };
    read();
    window.addEventListener(SYNCED_EVENT, read);
    window.addEventListener(FAVORITES_CHANGED_EVENT, read);
    const ready = onAccountReady(read);
    const gone = onAccountGone(() => { setFoods({}); setVerified(undefined); setTaste([]); setStarRows([]); });
    return () => {
      live = false;
      window.removeEventListener(SYNCED_EVENT, read); window.removeEventListener(FAVORITES_CHANGED_EVENT, read);
      ready(); gone();
    };
  }, []);

  const view = useMemo(() => currentEligibleView(foods, loadStore().settings, verified), [foods, verified]);
  const { favorites, often } = useMemo(() => {
    const picked = pickSources({ foods, starred: stars.isStarred, starredRows: starRows, taste, view, lines, overrides });
    const show = (items: PickItem[]) => items.map((item) => item.key in optimistic
      ? { ...item, onList: optimistic[item.key] } : item);
    return { favorites: groupByAisle(byAisle(show(picked.favorites)), (row) => row.aisle),
      often: groupByAisle(byAisle(show(picked.often)), (row) => row.aisle) };
  }, [foods, stars.isStarred, starRows, taste, view, lines, overrides, optimistic]);

  async function toggle(item: PickItem) {
    const removing = item.onList ? item.removable : null;
    // Listed but not removable here (a plan line or a bought item) is inert; a row with a save out waits.
    if (busyKeys.has(item.key) || (item.onList && !removing)) return;
    const release = () => {
      setBusyKeys((current) => { const next = new Set(current); next.delete(item.key); return next; });
      setOptimistic(({ [item.key]: _done, ...rest }) => rest);
    };
    setBusyKeys((current) => new Set(current).add(item.key));
    setOptimistic((current) => ({ ...current, [item.key]: !item.onList }));
    setError(null);
    try {
      if (removing) await onRemove(removing);
      else await onAdd([item.name]);
    } catch (cause) {
      // The row goes back to what the list says; the error names the item.
      setError(cause instanceof Error ? cause.message : `${item.name} didn't save. Try again.`);
    } finally { release(); }
  }
  const section = (title: string, groups: ReturnType<typeof groupByAisle<PickItem>>, empty: string) =>
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="m-0 text-base font-semibold">{title}</h3>
      {groups.length === 0 ? <p className="m-0 text-tiny text-muted">{empty}</p>
        : groups.map((group) => <div key={group.aisle} className="flex flex-col">
          <h4 className="m-0 pb-1 text-tiny font-medium uppercase tracking-wide text-muted">{group.label}</h4>
          <CappedList items={group.items} keyOf={(row) => row.key} label={`${group.label} ${title}`}
            render={(row, { last }) => <PickRow item={row} last={last} busy={busyKeys.has(row.key)}
              onToggle={(next) => void toggle(next)} />} />
        </div>)}
    </section>;

  // The section landmark itself belongs to the caller (ShoppingView): one "Pick from your foods".
  return (
    <div className="flex flex-col gap-4">
      {error && <Notice tone="error" title={error} />}
      {stars.error && <Notice tone="error" title={stars.error} />}
      {section("Favorites", favorites, "Star or favorite foods on the Foods tab to see them here.")}
      {section("Often eaten", often, "Foods you log often show up here.")}
    </div>
  );
}
