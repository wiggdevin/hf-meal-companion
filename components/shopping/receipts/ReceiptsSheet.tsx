"use client";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Trash2 } from "lucide-react";
import PhotoCapture from "@/components/PhotoCapture";
import Sheet from "@/components/Sheet";
import CheckReceipt from "@/components/shopping/receipts/CheckReceipt";
import { errMsg } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Notice from "@/components/ui/Notice";
import { AccountChanged, type AccountHandle } from "@/lib/device/account";
import { shoppingDate } from "@/lib/shopping/labels";
import { lineOf } from "@/lib/shopping/receipt/check";
import { RECEIPTS, type ReceiptPort } from "@/lib/shopping/receipt/client";
import { askedToStop, dropCheck, editCheck, goHome, HOME, leaveDesk, noteShare, phaseOf, readPhoto, saveCheck, watchDesk, type Saved } from "@/lib/shopping/receipt/desk";
import type { ReceiptKept } from "@/lib/shopping/receipt/read";

export type ReceiptsSheetProps = {
  account: AccountHandle; today: string; /** The names of the person's stores. */ stores: readonly string[];
  /** True when prices can be shared with others. Without it a person can still stop. */ sharing: boolean;
  onClose: () => void; port?: ReceiptPort;
};
/** A receipt is long, and its print is small. */
const PHOTO = { longEdge: 2200, quality: 0.8 };
const TITLE = { home: "Your receipts", reading: "Your receipts", check: "Is this right?", saved: "Receipt saved" } as const;
const foods = (n: number) => `${n} ${n === 1 ? "food" : "foods"}`;

function Share({ on, detail, busy, onTap }: { on: boolean; detail: string; busy?: boolean; onTap: () => void }) {
  const id = useId();
  return <div className="flex items-center justify-between gap-3">
    <div className="flex min-w-0 flex-col"><span id={id} className="text-body font-medium text-charcoal">Share my prices</span>
      <span id={`${id}-detail`} className="text-caption text-muted">{detail}</span></div>
    <Button variant="secondary" size="sm" className="shrink-0" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}-detail`}
      status={busy ? "pending" : "idle"} onClick={onTap}>{on ? "On" : "Off"}</Button>
  </div>;
}
const SHARE = "This helps others find the cheaper store. They never see you or your receipt, only about what at least 3 people paid.";

/** One sheet for receipts: photo, check, done. Its steps take each other's place: nothing ever opens on top of it. */
export default function ReceiptsSheet({ account, today, stores, sharing, onClose, port = RECEIPTS }: ReceiptsSheetProps) {
  const phase = useSyncExternalStore(watchDesk, () => phaseOf(account), () => HOME), working = phase.at === "check" ? phase.busy : null;
  const [kept, setKept] = useState<readonly ReceiptKept[] | null>(null), [unread, setUnread] = useState(false);
  const [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState<"share" | "remove" | null>(null), [removing, setRemoving] = useState<ReceiptKept | null>(null);
  const body = useRef<HTMLDivElement>(null), turn = useRef(0);
  /** Only the newest answer counts: an older one can say what was true before a change. */
  const load = useCallback(() => {
    const mine = ++turn.current;
    return port.list(account).then((rows) => { if (mine === turn.current) { setKept(rows); setUnread(false); } }, () => { if (mine === turn.current) setUnread(true); });
  }, [account, port]);
  const listed = phase.at === "home" || phase.at === "saved" ? phase.at : null;
  useEffect(() => { if (listed) void load(); }, [listed, load]);
  // The pressed button is gone after a step: the keyboard and the screen reader go on at the top of the new one.
  const place = `${phase.at}:${removing === null}`, was = useRef(place);
  useEffect(() => {
    if (was.current === place) return;
    was.current = place;
    body.current?.closest(".sheet-body")?.scrollTo?.({ top: 0 }); body.current?.focus({ preventScroll: true });
  }, [place]);

  /** All shared before: the switch starts on. It stands above the foods, and the button says what it does. */
  const shares = () => sharing && !askedToStop(account) && Boolean(kept?.length && kept.every((r) => r.shared));
  async function change(what: "share" | "remove", work: () => Promise<void>, then: (rows: readonly ReceiptKept[]) => readonly ReceiptKept[], otherwise: string) {
    setBusy(what); setProblem(null);
    try { await work(); setKept((rows) => rows && then(rows)); } catch (e) { if (!(e instanceof AccountChanged)) setProblem(errMsg(e, otherwise)); }
    await load(); setBusy(null);
    if (what === "remove") setRemoving(null);
  }
  const close = () => { leaveDesk(account); onClose(); };

  if (removing) return <ConfirmSheet title={`Remove your ${removing.store} receipt?`} confirmLabel="Remove receipt" destructive busy={busy === "remove"} onCancel={() => setRemoving(null)}
    onConfirm={() => void change("remove", () => port.remove(account, removing.receiptId), (rows) => rows.filter((r) => r.receiptId !== removing.receiptId), "That receipt was not removed. Try again.")}>
    Its {foods(removing.foods)} and prices are deleted{removing.shared ? ", and no longer count for others" : ""}.</ConfirmSheet>;

  const check = phase.at === "check" ? phase.check : null, ready = check?.rows.filter((r) => lineOf(r)).length ?? 0;
  const missing = !check ? null : !check.store.trim() ? "Which store was it?" : !check.date ? "Which day was it?" : null;
  const shared = kept?.filter((r) => r.shared).length ?? 0, error = phase.at === "home" ? problem ?? phase.error : null;
  const footer = phase.at === "check" ? <div className="flex flex-col gap-2">
    {phase.error && <Notice tone="error" title={phase.error} />}
    {missing && <p className="m-0 text-center text-caption text-muted">{missing}</p>}
    <Button variant="primary" block disabled={!ready || missing !== null || working === "drop"} status={working === "save" ? "pending" : "idle"} onClick={() => void saveCheck(account, port, today, sharing)}>
      {sharing && phase.check.share ? "Save and share" : "Save"} {ready} {ready === 1 ? "price" : "prices"}</Button>
    <Button variant="quiet" block disabled={working === "save"} status={working === "drop" ? "pending" : "idle"} onClick={() => void dropCheck(account, port)}>Throw it away</Button>
  </div> : phase.at === "saved" ? <div className="flex flex-col gap-2">
    <Button variant="primary" block onClick={phase.saved.full ? () => goHome(account) : close}>{phase.saved.full ? "Photo of the rest" : "Done"}</Button>
    <Button variant="quiet" block onClick={phase.saved.full ? close : () => goHome(account)}>{phase.saved.full ? "Done" : "Add another receipt"}</Button>
  </div> : undefined;

  return <Sheet title={TITLE[phase.at]} onClose={close} footer={footer}>
    <div ref={body} role="group" aria-label={TITLE[phase.at]} tabIndex={-1} className="flex flex-col gap-5 outline-none">
      {(phase.at === "home" || phase.at === "reading") && <>
        <p role="status" className="m-0 text-body text-graphite">{phase.at === "reading" ? "Reading your receipt. This can take half a minute." : "Take a photo of a grocery receipt, and see which store costs you less."}</p>
        {error && <Notice tone="error" title={error} />}
        <p className="m-0 text-caption text-muted">An AI service reads the photo and may not keep it. We delete it right after, or within 2 days if something goes wrong.
          We keep only the foods, their sizes and prices, the store, its state and the day. Cover your name, card number and medicines first. For stores in the United States.</p>
        {/* It stays while the photo is read, so the same photo can go again when the connection fails. */}
        <PhotoCapture label="Agree and take a photo" resize={PHOTO} busy={phase.at === "reading"} onReady={(photo) => { setProblem(null); void readPhoto(account, port, photo, today, shares()); }} />
      </>}
      {phase.at === "home" && <>
        {unread && <Notice tone="error" title="Your saved receipts did not load." action={{ label: "Try again", onClick: () => void load() }} />}
        {kept && kept.length > 0 && <section aria-label="Saved receipts" className="flex flex-col gap-3">
          {(sharing || shared > 0) && <Share on={shared > 0} busy={busy === "share"} detail={shared > 0 && shared < kept.length ? `${shared} of ${kept.length} receipts are shared. Turn it off to share none.` : SHARE}
            onTap={() => void change("share", () => { noteShare(account, shared === 0); return port.share(account, shared === 0); }, (rows) => rows.map((r) => ({ ...r, shared: shared === 0 })), "That did not change. Try again.")} />}
          <ul className="shop-divided-list m-0 flex list-none flex-col p-0">{kept.map((r) => <li key={r.receiptId} className="flex min-h-14 items-center justify-between gap-2 py-1">
            <span className="flex min-w-0 flex-col"><span className="truncate text-body font-medium text-charcoal">{r.store}</span>
              <span className="text-tiny text-muted">{shoppingDate(r.date)} · {foods(r.foods)}{r.shared && " · Shared"}</span></span>
            <Button variant="quiet" shape="circle" aria-label={`Remove your ${r.store} receipt of ${shoppingDate(r.date)}`} disabled={busy !== null} onClick={() => { setProblem(null); setRemoving(r); }}><Trash2 size={16} aria-hidden="true" /></Button></li>)}</ul>
        </section>}
      </>}
      {check && <div inert={working !== null} className="flex flex-col gap-5">
        {sharing && <Share on={check.share} detail={SHARE} onTap={() => editCheck(account, { share: !check.share })} />}
        <CheckReceipt rows={check.rows} store={check.store} date={check.date} today={today} stores={stores} onRows={(rows) => editCheck(account, { rows })}
          onStore={(store) => editCheck(account, { store })} onDate={(date) => editCheck(account, { date })} />
      </div>}
      {phase.at === "saved" && <Result {...phase.saved} />}
    </div>
  </Sheet>;
}

/** What the receipt says about the store. Fewer than three foods say nothing about it. */
function Result({ store, saved, level, removed, shared, full }: Saved) {
  const off = Math.abs(level?.percent ?? 0);
  return <div className="week-done">
    <p className="m-0 text-title font-semibold text-charcoal">{removed ? "You removed this receipt before." : level === null ? `${saved} ${saved === 1 ? "price" : "prices"} saved.`
      : off < 1 ? `${store} cost you about the US average.` : `${store} cost you about ${off}% ${level.percent < 0 ? "less" : "more"} than the US average.`}</p>
    <p className="m-0 text-caption text-muted">{removed ? "It was not saved again." : <>{level && `From ${foods(level.foods)} with a published average price. `}When you pick a store, we can use {saved === 1 ? "this price" : "these prices"} to compare.
      {shared && ` ${saved === 1 ? "It" : "They"} can count for others too.`}</>}</p>
    {full && <Notice tone="attention" title="That was a long receipt.">There can be more foods on it than one photo can hold.</Notice>}
  </div>;
}
