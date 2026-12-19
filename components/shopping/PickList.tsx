"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import CappedList from "@/components/MyFoods.list";
import { useFoodFavorites } from "@/components/MyFoods.favorites";
import PickRow from "@/components/shopping/PickRow";
import { errMsg } from "@/components/shopping/shared";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, isCurrent, onAccountGone, onAccountReady } from "@/lib/device/account";
import { FAVORITES_CHANGED_EVENT } from "@/lib/favorites";
import { listFavorites } from "@/lib/favorites-client";
import { groupByAisle, type Aisle } from "@/lib/foods/aisle";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { currentEligibleView } from "@/lib/foods/rule-marks";
import { loadTaste } from "@/lib/foods/taste-client";
import { byAisle, pickSources, type PickItem, type PickStarRow, type PickTasteRow } from "@/lib/shopping/pick-sources";
import type { ShoppingLine } from "@/lib/shopping/types";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";

/** Favorites and often-eaten foods grouped by aisle for one-tap add/remove on the shopping list. */
export default function PickList({ lines, onAdd, onRemove, overrides }: {
  lines: readonly ShoppingLine[]; overrides?: ReadonlyMap<string, Aisle>;
  onAdd: (names: string[]) => Promise<void>; onRemove: (line: ShoppingLine) => Promise<void>;
}) {
  const stars = useFoodFavorites();
  const [foods, setFoods] = useState(() => loadStore().foods);
  const [verified, setVerified] = useState<ReadonlySet<string> | undefined>(undefined);
  const [taste, setTaste] = useState<PickTasteRow[]>([]);
  const [starRows, setStarRows] = useState<PickStarRow[]>([]);
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [opt, setOpt] = useState<Readonly<Record<string, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const serial = useRef(0);

  useEffect(() => {
    let live = true;
    const read = () => {
      const acct = currentAccountOrNull(); if (!acct) return;
      const mine = ++serial.current;
      const ok = () => live && mine === serial.current && isCurrent(acct);
      const store = loadStore(); setFoods(store.foods);
      void loadEligibleLocalFoodIds(acct, store.foods).then((s) => ok() && setVerified(s), () => ok() && setVerified(undefined));
      void loadTaste({ account: acct }).then((a) => ok() && setTaste(a.status === "ok" ? [...a.items] : []));
      void listFavorites().then((r) => ok() && setStarRows(r.filter((x) => x.kind === "food").map((x) => ({ name: x.name }))),
        () => ok() && setStarRows([]));
    };
    read();
    window.addEventListener(SYNCED_EVENT, read); window.addEventListener(FAVORITES_CHANGED_EVENT, read);
    const ready = onAccountReady(read);
    const gone = onAccountGone(() => { setFoods({}); setVerified(undefined); setTaste([]); setStarRows([]); });
    return () => {
      live = false; window.removeEventListener(SYNCED_EVENT, read);
      window.removeEventListener(FAVORITES_CHANGED_EVENT, read); ready(); gone();
    };
  }, []);
  const view = useMemo(() => currentEligibleView(foods, loadStore().settings, verified), [foods, verified]);
  const groups = useMemo(() => {
    const p = pickSources({ foods, starred: stars.isStarred, starredRows: starRows, taste, view, lines, overrides });
    const g = (items: PickItem[]) => groupByAisle(byAisle(items.map((i) => i.key in opt ? { ...i, onList: opt[i.key] } : i)), (r) => r.aisle);
    return { favorites: g(p.favorites), often: g(p.often) };
  }, [foods, stars.isStarred, starRows, taste, view, lines, overrides, opt]);

  async function toggle(item: PickItem) {
    const removing = item.onList ? item.removable : null;
    if (busyKeys.has(item.key) || (item.onList && !removing)) return;
    setBusyKeys((c) => new Set(c).add(item.key)); setOpt((c) => ({ ...c, [item.key]: !item.onList })); setError(null);
    try { if (removing) await onRemove(removing); else await onAdd([item.name]); }
    catch (c) { setError(errMsg(c, `${item.name} didn't save. Try again.`)); }
    finally { setBusyKeys((c) => { const s = new Set(c); s.delete(item.key); return s; }); setOpt(({ [item.key]: _, ...r }) => r); }
  }
  const section = (title: string, list: ReturnType<typeof groupByAisle<PickItem>>, empty: string) => (
    <section aria-label={title} className="flex flex-col gap-2"><h3 className="m-0 text-base font-semibold">{title}</h3>
      {!list.length ? <p className="m-0 text-tiny text-muted">{empty}</p> : list.map((g) => (
        <div key={g.aisle} className="flex flex-col"><h4 className="m-0 pb-1 text-tiny font-medium uppercase tracking-wide text-muted">
          {g.label}</h4><CappedList items={g.items} keyOf={(r) => r.key} label={`${g.label} ${title}`}
          render={(r, { last }) => <PickRow item={r} last={last} busy={busyKeys.has(r.key)} onToggle={(n) => void toggle(n)} />} /></div>
      ))}</section>
  );
  return <div className="flex flex-col gap-4">
    {error && <Notice tone="error" title={error} />}{stars.error && <Notice tone="error" title={stars.error} />}
    {section("Favorites", groups.favorites, "Star or favorite foods in Foods to see them here.")}
    {section("Often eaten", groups.often, "Foods you log often show up here.")}
  </div>;
}
