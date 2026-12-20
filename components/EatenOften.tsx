"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import CappedList from "@/components/MyFoods.list";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import CardFrame from "@/components/ui/CardFrame";
import Tag from "@/components/ui/Tag";
import { aisleOf, groupByAisle } from "@/lib/foods/aisle";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { FAVOR_COPY, favorTasteKey, type FavorOutcome } from "@/lib/foods/favor-client";
import { noteRulesRevision } from "@/lib/foods/rules-epoch";
import { loadTaste, type TasteRead, type TasteRow } from "@/lib/foods/taste-client";
import { SYNCED_EVENT, syncOnce } from "@/lib/sync/client";

type Note = { key: string; text: string; tone: "ok" | "error" };
const noteFor = (key: string, o: FavorOutcome): Note | null =>
  o.status === "gone" || o.status === "rule_review" ? null : { key, text: FAVOR_COPY[o.status], tone: o.status === "favored" ? "ok" : "error" };

export default function EatenOften() {
  const [read, setRead] = useState<TasteRead | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [note, setNote] = useState<Note | null>(null);
  const latest = useRef(0);
  const reload = useCallback((account: AccountHandle) => {
    const mine = ++latest.current;
    void loadTaste({ account }).then((res) => { if (mine === latest.current && currentAccountOrNull()?.epoch === account.epoch) setRead(res); });
  }, []);
  useEffect(() => {
    const offReady = onAccountReady(reload), offGone = onAccountGone(() => { setRead(null); setNote(null); setPending(new Set()); });
    const onSynced = () => { const a = currentAccountOrNull(); if (a) reload(a); };
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => { offReady(); offGone(); window.removeEventListener(SYNCED_EVENT, onSynced); };
  }, [reload]);

  async function favor(item: TasteRow) {
    const account = currentAccountOrNull(); if (!account || pending.has(item.key)) return;
    setNote(null); setPending((k) => new Set(k).add(item.key));
    let outcome: FavorOutcome | null = null;
    try { outcome = await favorTasteKey(item.key, { account }); } catch {}
    finally { setPending((k) => { const next = new Set(k); next.delete(item.key); return next; }); }
    if (!outcome || currentAccountOrNull()?.epoch !== account.epoch) return;
    setNote(noteFor(item.key, outcome));
    if (outcome.status === "favored") {
      if (outcome.rulesRevision !== null) noteRulesRevision(outcome.rulesRevision, account.userId);
      void syncOnce(account).catch(() => undefined);
    }
    if (outcome.status !== "blocked" && outcome.status !== "busy" && outcome.status !== "failed") reload(account);
  }

  if (!read || read.status === "unavailable" || (read.status === "ok" && !read.items.length)) return null;
  return (
    <section aria-label="Often eaten" className="flex flex-col gap-2">
      {read.status === "rule_review" ? <Notice tone="error" title={read.message} className="px-1.5" /> : (
        <CardFrame size="md" title="Often eaten" meta="From the last 6 months">
          {groupByAisle(read.items, (i) => aisleOf({ name: i.name })).map((g) => (
            <div key={g.aisle} className="flex min-w-0 flex-col" data-aisle={g.aisle}>
              <h3 className="m-0 pt-2 text-overline text-muted">{g.label}</h3>
              <CappedList items={g.items} keyOf={(i) => i.key} divided label={`${g.label} eaten often foods`}
                render={(item, { last }) => (
                  <div className={`flex min-w-0 items-center gap-3 px-1 py-2 ${last ? "" : "border-b border-hairline"}`}>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-body font-medium">{item.name}</span>
                        {item.provenance.estimated && <Tag tone="neutral">Estimated</Tag>}
                      </span>
                      <span className="truncate text-tiny font-normal text-muted">Eaten on {item.days180} {item.days180 === 1 ? "day" : "days"}</span>
                      {note?.key === item.key && <span aria-hidden="true" className={`text-tiny ${note.tone === "error" ? "text-alert" : "text-muted"}`}>{note.text}</span>}
                    </span>
                    {item.favorable && !item.favored && <Button variant="tertiary" size="sm" className="shrink-0" onClick={() => void favor(item)}
                      status={pending.has(item.key) ? "pending" : undefined} aria-label={`Add ${item.name} to Favorites`}>Add</Button>}
                  </div>
                )} />
            </div>
          ))}
        </CardFrame>
      )}
      <p role="status" className="sr-only">{note?.text ?? ""}</p>
    </section>
  );
}
