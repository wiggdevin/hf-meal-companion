"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { listFavorites } from "@/lib/favorites-client";
import { FAVORITES_CHANGED_EVENT, pinnedAndRest, type FavoriteRow } from "@/lib/favorites";
import CappedList from "@/components/MyFoods.list";
import Button from "@/components/ui/Button";

const WRAP = "h-auto max-w-full whitespace-normal py-1.5 text-left";
const sameAccount = (a: AccountHandle | null, b: AccountHandle | null) => a === null ? b === null : b !== null && a.userId === b.userId && a.epoch === b.epoch;
export const favoriteHref = (row: FavoriteRow) => (row.kind === "recipe" ? "/foods#recipes" : row.kind === "food" ? "/foods" : "/");
export async function loadFavoritesForStrip(): Promise<FavoriteRow[] | null> { try { return await listFavorites(); } catch { return null; } }

export default function FavoritesStrip({ initial, onPick, limit, disabled = false }: {
  initial?: FavoriteRow[]; onPick?: (row: FavoriteRow) => void; limit?: number; disabled?: boolean;
}) {
  const [rows, setRows] = useState<FavoriteRow[]>(initial ?? []), [failed, setFailed] = useState(false), [showAll, setShowAll] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    let live = true;
    const reload = () => {
      const account = currentAccountOrNull(), run = ++generation.current;
      void loadFavoritesForStrip().then((next) => {
        if (!live || run !== generation.current || !sameAccount(account, currentAccountOrNull())) return;
        if (next === null) { setFailed(true); return; }
        setFailed(false); setRows(next);
      });
    };
    reload(); window.addEventListener(FAVORITES_CHANGED_EVENT, reload);
    const offGone = onAccountGone(() => { generation.current += 1; setRows([]); setFailed(false); setShowAll(false); }), offReady = onAccountReady(reload);
    return () => { live = false; window.removeEventListener(FAVORITES_CHANGED_EVENT, reload); offGone(); offReady(); };
  }, []);

  if (!rows.length) return failed ? <div className="text-xs text-text-hint" aria-label="Favorites">Couldn&apos;t load favorites.</div> : null;
  const chip = (row: FavoriteRow) => onPick
    ? <Button variant="tertiary" size="sm" className={WRAP} disabled={disabled} onClick={() => onPick(row)}>{row.name}</Button>
    : row.kind === "food" ? <span className="well inline-flex min-h-9 max-w-full items-center break-words rounded-xl px-3 py-1.5 text-caption text-graphite">{row.name}</span>
      : <Link href={favoriteHref(row)} className={`btn btn-tertiary btn-sm ${WRAP}`}>{row.name}</Link>;
  if (limit !== undefined) {
    const ordered = [...rows].sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
    return <div aria-label="Favorites"><CappedList items={ordered} limit={limit} keyOf={(r) => `${r.kind}:${r.id}`} className="flex flex-wrap gap-2 pb-1" label="favorites" render={chip} /></div>;
  }
  const { pinned, rest } = pinnedAndRest(rows);
  return <div className="flex gap-2 overflow-x-auto overscroll-x-contain pb-1" aria-label="Favorites">
    {(showAll ? [...pinned, ...rest] : pinned).map((row) => <Fragment key={`${row.kind}:${row.id}`}>{chip(row)}</Fragment>)}
    {rest.length > 0 && !showAll && <Button variant="tertiary" size="sm" onClick={() => setShowAll(true)}>All ({rows.length})</Button>}
  </div>;
}
