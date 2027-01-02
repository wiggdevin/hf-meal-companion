"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import ShopRoutine from "@/components/health-week/ShopRoutine";
import type { StoreArrival } from "@/components/health-week/StoreAlert";
import RuleReviewCard from "@/components/RuleReviewCard";
import ShoppingView, { type ShoppingViewActions } from "@/components/ShoppingView";
import SimpleRecipeIdeas from "@/components/shopping/SimpleRecipeIdeas";
import { copyOrShare } from "@/components/shopping/share";
import OwnFoodRecalls from "@/components/shopping/OwnFoodRecalls";
import { useRecallAlerts } from "@/components/shopping/useRecallAlerts";
import { useSharedList } from "@/components/shopping/useSharedList";
import { useShoppingExtras } from "@/components/shopping/useShoppingExtras";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Notice from "@/components/ui/Notice";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import { AccountChanged, AccountNotBound, accountHandle, assertCurrent, currentAccountOrNull, onAccountGone, onAccountReady,
  type AccountHandle } from "@/lib/device/account";
import { addManualShoppingLine, addTypedPantry, confirmPantryForLine, createShoppingPeriod, deleteShoppingLine, getShoppingPeriod,
  listPantry, listShoppingPeriods, patchShoppingLine, patchShoppingPurchaseWindow, reconfirmPantryItem,
  removePantryItem, shoppingGone, ShoppingRequestFailed, ShoppingStaleRevision, updatePantryGrams,
  type ShoppingSnapshot } from "@/lib/shopping-client";
import { identityKey } from "@/lib/shopping/aggregate";
import { SHOPPING_CHANGED } from "@/lib/shopping/changed";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { deleteShoppingPeriod, renameShoppingPeriod } from "@/lib/shopping/list-client";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import { keepCopy, keptList, noAnswer } from "@/lib/shopping/offline/kept";
import { forgetTicks, heldTicks, holdTick, sendTick, sendTicks, waitingTicks, withTicks, type Tick } from "@/lib/shopping/offline/ticks";
import { cartUrl, krogerBanner } from "@/lib/shopping/kroger/banners";
import type { CartReturn } from "@/lib/shopping/kroger/cart-result";
import { listAsText } from "@/lib/shopping/quick-add";
import { cycleOrder, listName } from "@/lib/shopping/saved-lists";
import type { ReceiptsMode } from "@/lib/shopping/receipt/read";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { onStoresChange, saveStore } from "@/lib/shopping/stores-client";
import type { PantryItem, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { newShoppingDraft } from "@/lib/shopping/week/draft";
import { usesMetric, type PlannedPart } from "@/lib/shopping/week/foods";
import { boughtByWeek, laterFoods, shopRows, stillToBuy, type ShopRow } from "@/lib/shopping/week/rows";
import { dropInvite } from "@/lib/training/held-invite";
import { saveRunning } from "@/lib/shopping/week/save";
import { loadStore } from "@/lib/store";
import type { WeekStep } from "@/components/shopping/flow/WeekFlow";

type ShopSheets = typeof import("@/components/shopping/sheets");
const fromShopSheet = <K extends keyof ShopSheets>(name: K) =>
  () => import("@/components/shopping/sheets").then((all) => ({ default: all[name] }));
const WeekFlow = lazySheet(() => import("@/components/shopping/flow/WeekFlow"), "This week's foods");
const KitchenSheet = lazySheet(fromShopSheet("KitchenSheet"), "Your kitchen");
const SavedListsSheet = lazySheet(fromShopSheet("SavedListsSheet"), "Your lists");
const ReceiptsSheet = lazySheet(fromShopSheet("ReceiptsSheet"), "Your receipts");
const TogetherSheet = lazySheet(() => import("@/components/shopping/TogetherSheet"), "Shop together");
/** Looks at the meals once the list is there. The page never waits for it. */
const WeekChanges = dynamic(() => import("@/components/shopping/flow/WeekFlow").then((m) => m.WeekChanges), { ssr: false });
const SHEETS = [WeekFlow, KitchenSheet, SavedListsSheet];
/** The sheets the page can open. Only one is ever open. */
export type ShopSheet = "week" | "lists" | "kitchen" | "receipts" | "together";
/** How long a first read may take before the copy on the phone is shown, and how often the page asks again without a signal. */
const SLOW_READ_MS = 1_200, ASK_AGAIN_MS = 30_000;
const DELETE_HOLD_MS = 6_000, LIST_PAGE = 52, DELETE_HOLD_MARGIN_MS = 4_000;
const PENDING_DELETE_MAX_MS = 7 * 86_400_000;
const EMPTY_SNAPSHOT: ShoppingSnapshot = { period: null, lines: [] };
type PendingDelete = { id: string; revision: number; requestId: string; at: number };
type IdRow = { id: string };

const keyOf = (kind: string, uid: string) => `shopping-${kind}:${uid}`;
const readStorage = (k: string) => { try { return window.localStorage.getItem(k); } catch { return null; } };
const writeStorage = (k: string, v: string | null) => {
  try { if (v) window.localStorage.setItem(k, v); else window.localStorage.removeItem(k); } catch { /* Optional. */ }
};
function readPendingDeletes(uid: string): PendingDelete[] {
  try {
    const rows: unknown = JSON.parse(readStorage(keyOf("pending-deletes", uid)) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((r): r is PendingDelete => typeof r?.id === "string" && Number.isInteger(r?.revision)
      && typeof r?.requestId === "string" && typeof r?.at === "number"
      && Date.now() - r.at < PENDING_DELETE_MAX_MS).slice(-50);
  } catch { return []; }
}
const editPendingDeletes = (uid: string, fn: (rows: PendingDelete[]) => PendingDelete[]) => {
  const next = fn(readPendingDeletes(uid));
  writeStorage(keyOf("pending-deletes", uid), next.length ? JSON.stringify(next) : null);
};
const NO_CONNECTION = "No connection. Try again when you’re online.";
const errText = (e: unknown, fallback: string) => (noAnswer(e) ? NO_CONNECTION : e instanceof Error ? e.message : fallback);
const sameEpoch = (a: AccountHandle) => currentAccountOrNull()?.epoch === a.epoch;
const NOT_YET = "Your list did not load yet. Try again.";
const stale = (what: string) => `${what}. The latest shopping list could not refresh yet.`;
const replaceById = <T extends IdRow>(rows: T[], row: T) => rows.map((r) => (r.id === row.id ? row : r));
const upsertById = <T extends IdRow>(rows: T[], row: T) => [row, ...rows.filter((r) => r.id !== row.id)];
const withoutId = <T extends IdRow>(rows: T[], id: string) => rows.filter((r) => r.id !== id);
/** The list to open when the person picked none. Who shops from somebody else's lists picks an own one themselves. */
const firstList = (rows: readonly ShoppingPeriod[], today: string): ShoppingPeriod | null =>
  currentShoppingPeriod(rows, today) ?? cycleOrder(rows.filter((r) => r.shared !== "aside"))[0] ?? null;
/** The one store of the open lines. When they are for two stores there is no such store, and the person picks one.
 * A food that was put on the list without a store goes along. */
function storeOf(lines: readonly ShoppingLine[], stores: readonly SavedStore[]): SavedStore | null {
  const ids = new Set(lines.flatMap((l) => (!l.checked && l.storePlaceId ? [l.storePlaceId] : [])));
  return ids.size === 1 ? stores.find((s) => ids.has(s.placeId)) ?? null : null;
}
const deleteLine = (line: ShoppingLine) => deleteShoppingLine(line).catch((c) => { if (!shoppingGone(c)) throw c; });
/** `/shop#week` asks for the guided shop. It takes the same way as the button, which reads this week's list first. */
function Begin({ onBegin }: { onBegin: (wanted: () => boolean) => void }) {
  const begin = useRef(onBegin);
  useEffect(() => { let wanted = true; begin.current(() => wanted); return () => { wanted = false; }; }, []);
  return null;
}
const freshRefs = () => ({
  /** What the page shows: nothing yet, this phone's copy from before, or what the server said. */
  page: null as "copy" | "read" | null, first: null as Promise<unknown> | null,
  /** The rows whose tick this page is sending. Their row says how it ended, so no read may show the tick before that. */ own: new Set<string>(),
  selectedId: null as string | null, hasSelection: false, /** The list on screen was read only in part. */ partial: false, /** Whose it is. */ shared: undefined as ShoppingPeriod["shared"],
  /** The foods still to buy on it. */ open: new Set<string>(),
  // The list being opened, until it is on screen. A refresh that starts meanwhile must not go back to the old one.
  opening: undefined as string | null | undefined, blankRequestId: null as string | null,
  unread: null as string | null,
  createRequest: null as { key: string; id: string } | null, pendingCreate: null as Promise<ShoppingPeriod> | null,
  startedPeriod: null as ShoppingPeriod | null, itemRequests: new Map<string, string>(),
  savedPeriods: new Map<string, ShoppingPeriod>(),
  /** By line id: the row that the last write of this screen saved, once it is in. */
  lineWrites: new Map<string, Promise<ShoppingLine | null>>(),
});

/** What the person reads when they come back from Kroger. Foods in a cart are not ordered, and the words never say so. */
function CartBack({ back, store, onDone, onRetry }: { back: CartReturn; store: string | null; onDone: () => void; onRetry?: () => void }) {
  const banner = krogerBanner(store), cart = { label: "Open my cart", onClick: () => { window.open(cartUrl(banner), "_blank", "noopener,noreferrer"); } };
  const { result, count } = back, some = count === 0 ? "Your foods are" : count === 1 ? "1 food is" : `${count} foods are`;
  if (result === "added") return <Notice tone="success" title={`${some} in your ${banner?.name ?? "Kroger"} cart.`} action={cart} onDismiss={onDone}>
    Choose pickup or delivery and pay there.</Notice>;
  // `expired` also comes after a cart that did fill: the browser's Back button can bring the old sign-in up again.
  if (result !== "denied") return <Notice tone="error" title={result === "failed" ? "Kroger did not say if your foods were added." : "That sign-in at Kroger has ended."} action={cart} onDismiss={onDone}>
    Look in your cart before you try again.</Notice>;
  return <Notice tone="attention" title="Nothing was added. You did not finish signing in at Kroger."
    action={onRetry && { label: "Try again", onClick: onRetry }} onDismiss={onDone} />;
}
export default function ShoppingRoot({ sheet = null, onSheet, joinCode = null, kroger = false, receipts = "off", back = null, onBackSeen }: {
  sheet?: ShopSheet | null; onSheet?: (sheet: ShopSheet | null) => void;
  /** From a link to the list of somebody else. */ joinCode?: string | null;
  /** This app is connected to Kroger. `back` is how a trip to its sign-in ended. */
  kroger?: boolean; back?: CartReturn | null; onBackSeen?: () => void;
  /** Whether a receipt can be read here, and whether its prices can be shared. */ receipts?: ReceiptsMode;
}) {
  const [owner, setOwner] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [snapshot, setSnapshot] = useState<ShoppingSnapshot>(EMPTY_SNAPSHOT);
  const [periods, setPeriods] = useState<ShoppingPeriod[]>([]);
  const [pantry, setPantry] = useState<PantryItem[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  /** Why the page has to ask again by itself: there is no signal, or the server could not take the waiting ticks just now. */
  const [behind, setBehind] = useState<"signal" | "server" | null>(null);
  /** The list on screen is this phone's copy, and "said" once the person has put the line about it away. */
  const [copy, setCopy] = useState<"shown" | "said" | null>(null);
  /** The ticks that waited on this phone at the last read. They go out next. */
  const [unsent, setUnsent] = useState<readonly string[]>([]), [invited, setInvited] = useState(false);
  const [viewKey, setViewKey] = useState("new");
  const [flow, setFlow] = useState<{ start: WeekStep; savedTo?: string } | null>(null);
  /** The list that foods just went on, until it is read or the person opens another one. The ref is the same, for the reads. */
  const [unread, setUnread] = useState<string | null>(null);
  const [kitchenItem, setKitchenItem] = useState<string | null>(null);
  /** The step whose button was tapped, while its list is read first. */
  const [opening, setOpening] = useState<WeekStep | null>(null);
  /** The step that was asked for while only the copy was there. It begins on the list that was read since. */
  const [next, setNext] = useState<WeekStep | null>(null);
  /** The meals are other ones than the list was made for, and the person is asked about it. */
  const [changed, setChanged] = useState(false);
  /** Local on-device store arrival surfaced at the top of the actionable list until dismissed. */
  const [arrived, setArrived] = useState<StoreArrival | null>(null);
  const [arrivalSignal, setArrivalSignal] = useState(0);
  const [clearedParts, setClearedParts] = useState<readonly PlannedPart[]>([]);
  const s = useRef(freshRefs());
  const serials = useRef({ refresh: 0, selection: 0, newView: 0 });
  const root = useRef<HTMLDivElement>(null), focused = useRef<Element | null>(null);
  const toWeek = () => root.current?.querySelector<HTMLElement>("[data-primary-card=week] button")?.focus({ preventScroll: true });
  // A list that is opened or made draws the page anew, and a sheet cannot give the focus back to a button that went with the old one.
  useLayoutEffect(() => {
    if (!focused.current || focused.current.isConnected || document.activeElement !== document.body) return;
    toWeek();
  }, [viewKey, flow, changed]);
  const held = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>());
  const sending = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  /** The sheet that is open now, and how often one was asked for: a sheet that had to wait for a read opens only when nothing else did. */
  const sheetNow = useRef(sheet), asked = useRef(0);
  useEffect(() => { sheetNow.current = sheet; });
  const listFeedback = useActionFeedback(), { notify } = listFeedback;
  const extras = useShoppingExtras(owner);
  useIdlePreload(SHEETS);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the phone's foods, read again with each account and each refresh
  const foods = useMemo(() => Object.values(loadStore().foods), [owner, snapshot]);
  const newest = useCallback((row: ShoppingPeriod): ShoppingPeriod => {
    const saved = s.current.savedPeriods.get(row.id);
    return saved && saved.revision > row.revision ? saved : row;
  }, []);
  const resetRefs = useCallback(() => {
    serials.current.refresh += 1; serials.current.selection += 1;
    s.current = freshRefs();
  }, []);
  const expectList = useCallback((id: string | null) => { s.current.unread = id; setUnread(id); }, []);
  /** Answers true when what it read is now on the page, and false when a newer read took over. */
  const refresh = useCallback(async (account: AccountHandle, chooseId?: string | null): Promise<boolean> => {
    // Work of the account before must not take over the read of this one.
    assertCurrent(account);
    const serial = ++serials.current.refresh;
    const isFresh = () => serial === serials.current.refresh;
    if (chooseId !== undefined) s.current.opening = chooseId;
    const wanted = s.current.opening === undefined ? s.current.unread ?? undefined : s.current.opening;
    // This read shows the ticks that were sent before it. One that goes out meanwhile is on neither side: the read may be from before it.
    const old = heldTicks(account), before = old.filter((t) => !t.sent), known = new Set(old.flatMap((t) => (t.sent ? [t.at] : [])));
    try {
      const today = newShoppingDraft().startDate;
      const [rows, stock] = await Promise.all([listShoppingPeriods(), listPantry()]);
      if (!isFresh()) return false;
      const pending = new Set(readPendingDeletes(account.userId).map((row) => row.id));
      const keep = (row: ShoppingPeriod) => !held.current.has(row.id) && !pending.has(row.id);
      const refs = s.current;
      let live = rows.filter(keep);
      if (wanted === undefined && !refs.hasSelection && rows.length >= LIST_PAGE
        && !currentShoppingPeriod(live, today)) {
        const covering = await listShoppingPeriods(today, today).catch(() => []);
        if (!isFresh()) return false;
        live = [...live, ...covering.filter((r) => keep(r) && !live.some((item) => item.id === r.id))];
      }
      const onPage = live.find((row) => row.id === refs.selectedId);
      // The other person took them off, or removed the list: back to the one for today. Or this person joined somebody on another device.
      const joined = refs.shared !== "aside" && onPage?.shared === "aside", off = wanted === undefined && (joined || (refs.shared === "theirs" && !onPage));
      const targetId = wanted === null ? null : (wanted ?? (off ? null : refs.selectedId));
      let period = targetId ? live.find((row) => row.id === targetId) ?? null
        : wanted === undefined && (off || !refs.hasSelection)
          ? firstList(live, today) : null;
      let next: ShoppingSnapshot = EMPTY_SNAPSHOT;
      if (period) next = await getShoppingPeriod(period.id);
      else if (targetId && !held.current.has(targetId) && !pending.has(targetId)) {
        const direct = await getShoppingPeriod(targetId).catch((cause) => {
          if (cause instanceof ShoppingRequestFailed && cause.status === 404) return null;
          throw cause;
        });
        if (!isFresh()) return false;
        if (direct?.period) {
          period = direct.period; next = direct;
          if (!live.some((item) => item.id === direct.period!.id)) live = [...live, direct.period];
        }
      }
      if (!next.period && wanted) {
        if (wanted === s.current.unread) expectList(null);
        throw new Error("That saved list is no longer available. Refresh and choose another.");
      }
      if (!isFresh()) return false;
      assertCurrent(account);
      live = live.map(newest);
      if (next.period) next = { ...next, period: newest(next.period) };
      const changed = refs.selectedId !== (next.period?.id ?? null);
      if (changed) setViewKey(next.period?.id ?? `new:${++serials.current.newView}`);
      // Without a list there is nothing to stay on: the first one that is made, here or by the coach, is the one to show.
      refs.selectedId = next.period?.id ?? null; refs.hasSelection = refs.selectedId !== null; refs.page = "read"; refs.partial = next.readComplete === false; refs.shared = next.period?.shared;
      refs.open = new Set(next.lines.flatMap((l) => (l.checked ? [] : [normalizedNameKey(l.name)])));
      refs.opening = undefined;
      if (next.period) {
        const listed = new Set(next.lines.map((line) => line.name));
        for (const key of refs.itemRequests.keys()) {
          const [periodId, , ...name] = key.split(":");
          if (periodId === next.period.id && listed.has(name.join(":"))) refs.itemRequests.delete(key);
        }
      }
      const now = heldTicks(account), open = new Set(now.flatMap((t) => (t.sent ? [] : [t.at]))), waiting = waitingTicks(account);
      const due = [...before.filter((t) => !open.has(t.at)), ...waiting];
      setPeriods(live); setPantry(stock);
      setSnapshot(withTicks(next, [...before, ...now.filter((t) => !known.has(t.at))].filter((t) => !refs.own.has(t.id))));
      if (next.period?.id === refs.unread) expectList(null);
      if (off) notify({ tone: "changed", message: joined ? "You shop from a shared list now." : !next.period ? "The shared list is gone." : next.period.shared === "theirs" ? "That list is gone. This is another one you share."
        : "The shared list is gone. This is your own." });
      setStatus("ready"); setError(null); setCopy(null); setBehind((b) => (b === "server" && waiting.length ? b : null));
      if (next.readComplete !== false) void keepCopy(account, "list", { periods: live, snapshot: next, pantry: stock }).then((kept) => { if (kept && sameEpoch(account)) forgetTicks(account, known); });
      if (due.length) setUnsent(due.map((t) => t.at));
      return true;
    } catch (cause) { if (isFresh()) { s.current.opening = undefined; throw cause; } return false; }
  }, [newest, expectList, notify]);
  /** Puts the copy on this phone on the page while no read has landed. Answers false when nothing is on the page after it. */
  const showKept = useCallback(async (account: AccountHandle): Promise<boolean> => {
    if (s.current.page) return true;
    const kept = await keptList(account);
    if (!mounted.current || !sameEpoch(account) || s.current.page) return true;
    if (!kept) return false;
    const pending = new Set(readPendingDeletes(account.userId).map((row) => row.id)), id = kept.snapshot.period?.id;
    if (id && pending.has(id)) return false;
    setPeriods(kept.periods.filter((row) => !pending.has(row.id))); setPantry(kept.pantry);
    setSnapshot(withTicks(kept.snapshot, heldTicks(account))); setViewKey(id ?? "new"); setStatus("ready");
    s.current.page = "copy"; setCopy("shown");
    return true;
  }, []);
  /** A read that nobody answered is no mistake: the list stays, or this phone's copy takes its place, and the page says once that there is no connection. */
  const notRead = useCallback(async (account: AccountHandle, cause: unknown, text: string) => {
    const before = s.current.page, there = await showKept(account);
    if (!mounted.current || !sameEpoch(account) || (before !== "read" && s.current.page === "read")) return;
    if (!there) { setStatus("error"); setError(text); }
    else if (noAnswer(cause)) setBehind("signal");
    else { setError(text); setBehind((b) => b && "server"); }
  }, [showKept]);
  const sendDelete = useCallback((account: AccountHandle, entry: PendingDelete, name: string) => {
    if (sending.current.has(entry.id)) return;
    sending.current.add(entry.id);
    const forget = () => editPendingDeletes(account.userId, (rows) => withoutId(rows, entry.id));
    void deleteShoppingPeriod(entry.id, entry.revision, entry.requestId, account).then(forget).catch((cause) => {
      if (cause instanceof AccountChanged || cause instanceof AccountNotBound) return;
      const code = cause instanceof ShoppingRequestFailed ? cause.status : null;
      const final = cause instanceof ShoppingStaleRevision
        || (code !== null && code >= 400 && code < 500 && ![401, 408, 429].includes(code));
      if (!final) return;
      forget();
      if (code === 404 || !mounted.current || !sameEpoch(account)) return;
      void refresh(account).catch(() => undefined).finally(() => {
        if (mounted.current && sameEpoch(account)) setError(`${name} was not deleted. It is back in your lists.`);
      });
    }).finally(() => sending.current.delete(entry.id));
  }, [refresh]);
  const flushDeletes = useCallback((account: AccountHandle) => {
    for (const entry of readPendingDeletes(account.userId)) {
      if (!held.current.has(entry.id) && Date.now() - entry.at >= DELETE_HOLD_MS + DELETE_HOLD_MARGIN_MS) {
        sendDelete(account, entry, "A list");
      }
    }
  }, [sendDelete]);
  const sendHeld = useCallback(() => {
    for (const { timer, send } of [...held.current.values()]) { clearTimeout(timer); send(); }
    held.current.clear();
  }, []);
  useEffect(() => {
    const resetView = (nextOwner: AccountHandle | null) => {
      resetRefs();
      setOwner(nextOwner); setSnapshot(EMPTY_SNAPSHOT); setPeriods([]); setPantry([]);
      setViewKey("new"); setFlow(null); setOpening(null); setUnread(null); setStatus("loading"); setBehind(null); setCopy(null); setNext(null); setUnsent([]); setInvited(false);
      setArrived(null); setClearedParts([]);
    };
    const ready = onAccountReady((account) => {
      flushDeletes(account);
      resetView(account);
      const saving = saveRunning(account.userId);
      // A read that another one took over says nothing of how that one goes, so the copy waits for its time and not for the first read.
      setTimeout(() => void showKept(account), navigator.onLine === false ? 0 : SLOW_READ_MS);
      s.current.first = (saving ? saving.then(() => { if (sameEpoch(account)) return refresh(account); }) : refresh(account))
        .catch((cause) => notRead(account, cause, errText(cause, "Shopping could not load.")));
    });
    const gone = onAccountGone(() => {
      for (const { timer } of held.current.values()) clearTimeout(timer);
      held.current.clear(); resetView(null); setError(null);
    });
    return () => { ready(); gone(); };
  }, [refresh, flushDeletes, resetRefs, showKept, notRead]);
  useEffect(() => {
    const account = currentAccountOrNull();
    if (!account || !unsent.length) return;
    void sendTicks(account).then(() => "server" as const, (cause) => (noAnswer(cause) ? "signal" as const : "server" as const)).then((why) => {
      if (!mounted.current || !sameEpoch(account)) return;
      const left = new Set(waitingTicks(account).map((t) => t.at));
      // The rows have moved on with their ticks: the next tap needs the newest ones.
      if (left.size) setBehind(why);
      if (unsent.some((at) => !left.has(at))) return refresh(account);
    }).catch((cause) => notRead(account, cause, errText(cause, "Shopping could not refresh.")));
  }, [unsent, refresh, notRead]);
  useEffect(() => {
    if (!behind) return;
    const again = () => {
      const account = currentAccountOrNull();
      if (!account || document.visibilityState !== "visible" || saveRunning(account.userId)) return;
      void refresh(account).catch((cause) => notRead(account, cause, errText(cause, "Shopping could not refresh.")));
    };
    const timer = setInterval(again, ASK_AGAIN_MS);
    window.addEventListener("online", again);
    return () => { clearInterval(timer); window.removeEventListener("online", again); };
  }, [behind, refresh, notRead]);
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      const account = currentAccountOrNull();
      if (!account) return;
      flushDeletes(account);
      // The end of a save reads the list. A read in the middle of it would show half of the foods.
      if (saveRunning(account.userId)) return;
      void refresh(account).catch((cause) => notRead(account, cause, errText(cause, "Shopping could not refresh.")));
    };
    const onChanged = (event: Event) => {
      const id = (event as CustomEvent<string | null>).detail, saving = saveRunning(currentAccountOrNull()?.userId ?? "");
      if (id) expectList(id);
      if (saving) void saving.then(onReturn); else onReturn();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener(SHOPPING_CHANGED, onChanged);
    window.addEventListener("pagehide", sendHeld);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener(SHOPPING_CHANGED, onChanged);
      window.removeEventListener("pagehide", sendHeld);
      sendHeld();
    };
  }, [refresh, flushDeletes, sendHeld, notRead, expectList]);

  // The server takes a removed store off every food. The page does the same at once, or a food would seem to be at that store still.
  useEffect(() => onStoresChange((change, epoch) => {
    const account = currentAccountOrNull();
    if (change.kind !== "remove" || account?.epoch !== epoch) return;
    setSnapshot((cur) => ({ ...cur, lines: cur.lines.map((l) => (l.storePlaceId === change.placeId ? { ...l, storePlaceId: null } : l)) }));
    if (!saveRunning(account.userId)) void refresh(account).catch(() => undefined);
  }), [refresh]);

  /** The lists of this person are other ones now, so the page starts again at the one for today. */
  const startAgain = (account: AccountHandle) => {
    expectList(null); serials.current.selection += 1;
    Object.assign(s.current, { selectedId: null, hasSelection: false, shared: undefined, opening: undefined, startedPeriod: null });
    return refresh(account).catch((cause) => notRead(account, cause, errText(cause, "Shopping could not refresh.")));
  };
  /** They joined or left. The link was for this once. When the other person has no list for today, the first food makes one for both. */
  function newLists() {
    const account = accountHandle();
    if (joinCode) dropInvite(account, joinCode, "list");
    void startAgain(account);
  }
  useSharedList((invited || snapshot.period?.shared === "mine" || snapshot.period?.shared === "theirs") && !flow && !copy && !behind && !unread ? snapshot.period?.id ?? null : null, snapshot, () => {
    const account = currentAccountOrNull();
    if (account && !saveRunning(account.userId)) void refresh(account).catch(() => undefined);
  });
  const update = () => refresh(accountHandle());
  const setLines = (fn: (cur: ShoppingLine[]) => ShoppingLine[], periodId?: string) =>
    setSnapshot((cur) => (!periodId || cur.period?.id === periodId ? { ...cur, lines: fn(cur.lines) } : cur));
  /** A food that only a list knew gets a row, and an id, of its own with the first change. */
  const updatePantryRow = (before: PantryItem) => (saved: PantryItem) => setPantry((cur) => cur.map((r) => (r.id === before.id ? saved : r)));
  async function recoverStaleEdit(account: AccountHandle, cause: unknown, message?: string): Promise<never> {
    if (!(cause instanceof ShoppingStaleRevision) && !shoppingGone(cause)) throw cause;
    assertCurrent(account);
    try { await refresh(account); } catch {
      assertCurrent(account);
      throw new Error(message ?? "Shopping changed elsewhere. Reload this list and retry the edit.");
    }
    assertCurrent(account);
    throw new Error(message ?? "Shopping changed elsewhere. The latest list loaded; retry the edit.");
  }
  async function runMutation<T>(
    run: () => Promise<T>, apply: (value: T) => void, refreshError: string, staleMessage?: string,
  ): Promise<T> {
    const account = accountHandle();
    const saved = await run().catch((cause) => recoverStaleEdit(account, cause, staleMessage));
    assertCurrent(account); apply(saved);
    try { await update(); } catch (cause) { notRead(account, cause, refreshError); }
    return saved;
  }
  /** Without an answer the tick waits on this phone, and the row stays as the person left it. */
  const tick = <T extends ShoppingLine | ShoppingPurchaseWindow>(row: T, line: Pick<ShoppingLine, "id" | "name">, checked: boolean,
    send: () => Promise<T>, apply: (saved: T) => void, refreshError: string): Promise<T> => {
    const what: Tick = { id: row.id, lineId: line.id, periodId: row.periodId, name: line.name, checked }, { own, page } = s.current;
    return runMutation(async () => {
      own.add(row.id);
      // The rows of an old list have an old revision: such a tick goes out with the newest one, after the next read.
      try { return await sendTick(accountHandle(), what, page !== "read" || behind !== null, send) ?? { ...row, checked }; } finally { own.delete(row.id); }
    }, apply, refreshError);
  };
  async function runLineBatch<T>(
    lines: ShoppingLine[], run: (line: ShoppingLine) => Promise<T>,
    apply: (ok: T[], cur: ShoppingLine[]) => ShoppingLine[], what: string,
  ): Promise<ShoppingLine[]> {
    const account = accountHandle();
    const results = await Promise.allSettled(lines.map(run));
    assertCurrent(account);
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (ok.length) setLines((cur) => apply(ok, cur));
    try { await update(); } catch (cause) { if (ok.length) notRead(account, cause, stale(what)); }
    return lines.filter((_, i) => results[i].status === "rejected");
  }
  function createBlankPeriod(account: AccountHandle): Promise<ShoppingPeriod> {
    const refs = s.current;
    if (refs.startedPeriod && refs.selectedId === refs.startedPeriod.id) return Promise.resolve(refs.startedPeriod);
    if (refs.pendingCreate) return refs.pendingCreate;
    const requestId = refs.blankRequestId ?? crypto.randomUUID();
    refs.blankRequestId = requestId;
    const promise: Promise<ShoppingPeriod> = createShoppingPeriod(newShoppingDraft(), requestId).then((saved) => {
      assertCurrent(account);
      refs.blankRequestId = null; refs.startedPeriod = saved; refs.selectedId = saved.id; refs.hasSelection = true;
      setPeriods((cur) => upsertById(cur, saved));
      setSnapshot({ period: saved, lines: [], readComplete: true });
      return saved;
    }).finally(() => { if (refs.pendingCreate === promise) refs.pendingCreate = null; });
    refs.pendingCreate = promise;
    return promise;
  }
  /** Answers false when the list did not load. */
  async function openList(account: AccountHandle, id: string | null): Promise<boolean> {
    serials.current.selection += 1;
    try { await refresh(account, id); return true; } catch (cause) {
      if (sameEpoch(account)) setError(errText(cause, "Could not open this list."));
      return false;
    }
  }
  /** Reads a list and waits until it is on the page, also when a newer read took over. Answers false when it did not load, or when another list was opened. */
  async function showList(account: AccountHandle, id: string): Promise<boolean> {
    // Each tick on the page reads the list too, so more than one read can take over.
    for (let tries = 0; tries < 5; tries++) {
      const reading = openList(account, id), choice = serials.current.selection;
      if (!await reading || choice !== serials.current.selection) return false;
      if (s.current.selectedId === id) return true;
    }
    return false;
  }
  async function createList(title: string | null, dates: { startDate: string; endDate: string }) {
    const account = accountHandle(), next = { ...newShoppingDraft(), ...dates, title, people: snapshot.period?.people ?? 1 };
    const key = JSON.stringify([title, dates.startDate, dates.endDate]);
    const requestId = s.current.createRequest?.key === key ? s.current.createRequest.id : crypto.randomUUID();
    s.current.createRequest = { key, id: requestId };
    const saved = await createShoppingPeriod(next, requestId);
    assertCurrent(account); s.current.createRequest = null;
    setPeriods((cur) => upsertById(cur, saved));
    if (await openList(account, saved.id)) expectList(null);
  }
  async function renameList(id: string, title: string | null) {
    const account = accountHandle(), row = periods.find((r) => r.id === id);
    if (!row) throw new Error("That list is gone. Refresh your lists.");
    const { shared } = row, renamed = await renameShoppingPeriod(id, title, row.revision, crypto.randomUUID()).catch((cause) => recoverStaleEdit(account, cause));
    const saved = { ...renamed, ...(shared && { shared }) };
    assertCurrent(account); s.current.savedPeriods.set(saved.id, saved);
    setPeriods((cur) => replaceById(cur, saved));
    setSnapshot((cur) => (cur.period?.id === saved.id ? { ...cur, period: saved } : cur));
  }
  function deleteList(id: string) {
    const account = accountHandle(), row = periods.find((item) => item.id === id);
    if (!row) return;
    const entry: PendingDelete = { id, revision: row.revision, requestId: crypto.randomUUID(), at: Date.now() };
    editPendingDeletes(account.userId, (rows) => [...withoutId(rows, id), entry]);
    const send = () => { held.current.delete(id); sendDelete(account, entry, listName(row)); };
    held.current.set(id, { timer: setTimeout(send, DELETE_HOLD_MS), send });
    const rest = withoutId(periods, id);
    setPeriods(rest);
    const wasOpen = snapshot.period?.id === id;
    // Deleted before it was on screen: go back to the list that still is.
    if (!wasOpen && s.current.opening === id) void openList(account, snapshot.period?.id ?? null);
    if (s.current.unread === id) expectList(null);
    if (wasOpen) {
      s.current.hasSelection = false; s.current.startedPeriod = null;
      void openList(account, s.current.unread ?? firstList(rest, newShoppingDraft().startDate)?.id ?? null);
    }
    listFeedback.notify({
      tone: "success", message: `${listName(row)} deleted.`,
      action: {
        label: "Undo",
        action: () => {
          const hold = held.current.get(id);
          if (!hold) { setError(`${listName(row)} was already deleted.`); return; }
          clearTimeout(hold.timer); held.current.delete(id);
          editPendingDeletes(account.userId, (rows) => withoutId(rows, id));
          if (!sameEpoch(account)) return;
          if (wasOpen) void openList(account, id);
          else void refresh(account).catch(() => setPeriods((cur) => cycleOrder(upsertById(cur, row))));
        },
      },
    });
  }

  /** Waits until the page shows what the server says, and throws what to tell the person when it does not. New foods never go on an old copy: this week's list can be another one. */
  async function newestList(account: AccountHandle): Promise<void> {
    await s.current.first;
    try { if (s.current.page === "read" || await refresh(account) || await refresh(account)) return; } catch (cause) { throw new Error(errText(cause, NOT_YET)); }
    throw new Error(NOT_YET);
  }
  /** The list with the marks of the food rules of this moment, and all of it. A newer read that took over is waited for by reading once more. */
  async function recheckList(account: AccountHandle): Promise<boolean> {
    try { return (await refresh(account) || await refresh(account)) && !s.current.partial; } catch { return false; }
  }
  /** Writes to one line go one at a time, and a waiting one takes the row the write before it saved.
   * Only a write of this screen moves the revision on: a change from another device is still refused.
   * A renamed row is not the one the person acted on, so the waiting write keeps the old one and is refused. */
  function inTurn<T extends ShoppingLine | void>(line: ShoppingLine, account: AccountHandle, send: (line: ShoppingLine) => Promise<T>): Promise<T> {
    const writes = s.current.lineWrites, before = writes.get(line.id);
    const sent = before
      ? before.then((own) => { assertCurrent(account); return send(own && own.revision > line.revision && own.name === line.name ? own : line); })
      : send(line);
    writes.set(line.id, sent.then((saved: ShoppingLine | void) => saved ?? null, () => before ?? null));
    return sent;
  }
  const setStoreForLines = (account: AccountHandle, lines: ShoppingLine[], placeId: string) => runLineBatch(
    lines, (line) => inTurn(line, account, (row) => patchShoppingLine(row, { storePlaceId: placeId }, account)),
    (ok, cur) => { const byId = new Map(ok.map((r) => [r.id, r])); return cur.map((r) => byId.get(r.id) ?? r); }, "Store saved");
  const actions: ShoppingViewActions = {
    onQueued: (row: ShopRow, checked) => holdTick(accountHandle(), { id: row.week?.id ?? row.id, lineId: row.id, periodId: row.periodId, name: row.name, checked }),
    patchLine: (line, patch) => {
      const send = () => inTurn(line, accountHandle(), (row) => patchShoppingLine(row, patch));
      const apply = (saved: ShoppingLine) => setLines((cur) => replaceById(cur, saved), line.periodId);
      return typeof patch.checked === "boolean" && Object.keys(patch).length === 1 ? tick(line, line, patch.checked, send, apply, stale("Item saved"))
        : runMutation(send, apply, stale("Item saved"));
    },
    patchWindow: (win, checked) => tick(win, { id: win.lineId, name: snapshot.lines.find((l) => l.id === win.lineId)?.name ?? "" }, checked,
      () => patchShoppingPurchaseWindow(win, { checked }), (saved) => setSnapshot((cur) =>
        cur.period?.id === win.periodId ? { ...cur, purchaseWindows: replaceById(cur.purchaseWindows ?? [], saved) } : cur), stale("Week item saved")),
    confirmPantry: async (line: ShoppingLine, grams: number) => {
      await runMutation(() => confirmPantryForLine(line, grams, pantry),
        (saved) => setPantry((cur) => [...cur.filter((r) => r.id !== saved.id && !(r.bought && identityKey(r.identity) === identityKey(saved.identity))), saved]), stale("Stock saved"),
        "The pantry amount changed elsewhere. Check it and try again.");
    },
    addItems: async (typed: string[]) => {
      const account = accountHandle(), before = s.current.selectedId, saving = copy || snapshot.period ? null : saveRunning(account.userId);
      if (copy) await newestList(account);
      else if (saving) {
        // The coach is making this week's list just now: the foods go on that one, and not on a second one.
        await saving; assertCurrent(account);
        const made = s.current.unread ?? s.current.selectedId; if (made && !await showList(account, made)) throw new Error(NOT_YET);
      }
      else if (!snapshot.period && unread && !await openList(account, unread)) throw new Error(NOT_YET);
      assertCurrent(account);
      const gen = serials.current.selection, shown = s.current.selectedId, fresh = copy || saving, names = fresh ? typed.filter((name) => !s.current.open.has(normalizedNameKey(name))) : typed;
      if (!names.length) return;
      const period = (fresh ? shown && { id: shown } : snapshot.period) || (unread ? { id: unread } : await createBlankPeriod(account));
      const seen = new Map<string, number>();
      const keys = names.map((name) => {
        const n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return `${period.id}:${n}:${name}`;
      });
      const results = await Promise.allSettled(names.map((name, i) => {
        const id = s.current.itemRequests.get(keys[i]) ?? crypto.randomUUID();
        s.current.itemRequests.set(keys[i], id);
        return addManualShoppingLine(period.id, name, id);
      }));
      assertCurrent(account);
      results.forEach((r, i) => { if (r.status === "fulfilled") s.current.itemRequests.delete(keys[i]); });
      const saved = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      setLines((cur) => [...cur.filter((r) => !saved.some((l) => l.id === r.id)), ...saved], period.id);
      if (gen === serials.current.selection) {
        try { await refresh(account, period.id); } catch (cause) { notRead(account, cause, stale("Items added")); }
      }
      const failed = names.filter((_, i) => results[i].status === "rejected");
      if (!failed.length) return;
      // Another list took the place of the one on the page, and the box with the typed words went with it.
      if (fresh && shown !== before) listFeedback.notify({ tone: "error", message: `Not saved: ${failed.join(", ")}. Try again.` });
      throw new Error(failed.length === results.length ? "Those items did not save. Try again." : `${failed.length} of ${results.length} items did not save. Try again.`);
    },
    removeLine: async (line: ShoppingLine) => {
      await runMutation(() => inTurn(line, accountHandle(), deleteLine), () => setLines((cur) => withoutId(cur, line.id)), stale("Item removed"));
    },
    removeLines: (lines: ShoppingLine[]) => runLineBatch(
      lines, (line) => inTurn(line, accountHandle(), deleteLine).then(() => line.id),
      (ok, cur) => { const gone = new Set(ok); return cur.filter((r) => !gone.has(r.id)); }, "Items removed"),
  };
  const putStock = (items: PantryItem[]) => setPantry((cur) => [...cur.filter((r) => !items.some((i) => i.id === r.id)), ...items]);
  const kitchen = {
    onAdd: async (typed: string[]) => {
      const { failed } = await runMutation(() => addTypedPantry(typed), ({ items }) => putStock(items), stale("Kitchen saved"));
      if (failed.length) throw new Error(failed.map((f) => `${f.name}: ${f.message}`).join(" "));
    },
    onRemove: async (item: PantryItem) => {
      await runMutation(() => removePantryItem(item), () => setPantry((cur) => withoutId(cur, item.id)), stale("Removed"));
    },
    onReconfirm: async (item: PantryItem) => {
      await runMutation(() => reconfirmPantryItem(item), updatePantryRow(item), stale("Stock confirmed"));
    },
    onUpdateGrams: (item: PantryItem, grams: number | null) => runMutation(() => updatePantryGrams(item, grams), updatePantryRow(item),
      "Amount saved. The latest pantry could not refresh yet.", "Changed on another device. The latest amount loaded; try again."),
    onPhoto: putStock,
  };
  const retryAction = { label: "Retry", onClick: () => { void update().catch((c) => setError(errText(c, "Shopping could not refresh."))); } };
  const { period } = snapshot, base = newShoppingDraft(), today = base.startDate;
  const lines = useMemo(() => shopRows(snapshot.period, snapshot.lines, snapshot.purchaseWindows ?? [], today), [snapshot, today]);
  const recalls = useRecallAlerts(period?.id ?? null, snapshot.lines, pantry, String(period?.planRevision ?? ""));
  /** The products whose report a row on the page, or the kitchen, shows. A food for a later week has no row yet. */
  const reported = useMemo(() => new Set([...lines.map((l) => recalls.lines.get(l.id) ?? []), ...recalls.pantry.values()].flatMap((alerts) => alerts.map((a) => a.identityKey.split("|")[0]))), [lines, recalls]);
  /** On the list of somebody else the store can be one of theirs. */
  const stores = useMemo(() => [...extras.stores, ...(snapshot.stores ?? []).filter((s) => !extras.stores.some((own) => own.placeId === s.placeId))], [extras.stores, snapshot.stores]);
  if (!owner || status === "loading") return <p role="status">Loading shopping…</p>;
  if (status === "error") {
    return <Notice tone="error" title={error ?? undefined} action={{ label: "Retry", onClick: () => {
      setStatus("loading");
      void refresh(accountHandle()).catch((c) => { setStatus("error"); setError(errText(c, "Shopping could not load.")); });
    } }} />;
  }
  const store = storeOf(lines, extras.stores);
  const openLines = lines.filter(stillToBuy);
  const openCount = openLines.length;
  const arrivedStoreCount = arrived
    ? openLines.filter((l) => !l.storePlaceId || l.storePlaceId === arrived.store.placeId).length
    : openCount;
  // New foods go on the list on screen while it still runs. A finished or a past list is left as it is.
  const covers = period !== null && period.startDate <= today && period.endDate >= today;
  const running = covers && (lines.length === 0 || lines.some((l) => !l.checked)) ? period.id : null;
  /** Opens nothing when the list for these foods could not be read. `wanted` says that no other sheet opened meanwhile. */
  const start = async (step: WeekStep, wanted = () => sheetNow.current === null || sheetNow.current === "week") => {
    const turn = ++asked.current, saving = saveRunning(owner.userId);
    // The coach can still be making the list. Its foods are not offered again after that.
    if (copy || saving) {
      setOpening(step);
      await saving;
      const why = await newestList(owner).then(() => null, (cause: Error) => cause.message);
      if (!mounted.current || turn !== asked.current || !sameEpoch(owner)) return;
      setOpening(null);
      if (why) { if (sheetNow.current === "week") onSheet?.(null); listFeedback.notify({ tone: "error", message: why }); } else if (wanted()) setNext(step);
      return;
    }
    // Foods went on a list that did not load since: read it first, or they are offered, and saved, a second time.
    // Next week's, an old or a finished list is on screen: this week's foods go on this week's list, so show that one first.
    const week = currentShoppingPeriod(periods, today)?.id, part = period && snapshot.readComplete === false ? period.id : null;
    const first = step === "foods" ? unread ?? (running || week === period?.id ? part : week) : !period || unread === period.id ? unread : part;
    // Without that list the foods would go on a second one for the same week.
    setOpening(first ? step : null);
    if (first) {
      const shown = await showList(owner, first);
      if (!mounted.current || turn !== asked.current) return;
      setOpening(null);
      if (!shown) { if (sheetNow.current === "week") onSheet?.(null); return; }
    }
    if (mounted.current && sameEpoch(owner) && turn === asked.current && wanted()) { onBackSeen?.(); setFlow({ start: step }); }
  };
  const press = (step: WeekStep) => { if (!opening) void start(step); };
  const open = flow;
  const closeSheet = () => { setFlow(null); setKitchenItem(null); onSheet?.(null); };
  // A sheet just saved to a list: that list is the one on screen, also when the sheet began without one.
  const target = open?.savedTo ?? (open?.start === "foods" ? unread ?? running : period?.id ?? null), onScreen = target !== null && target === period?.id;
  return (
    <div ref={root} className="flex flex-col gap-4" onFocus={(e) => { focused.current = e.target; }}>
      <h2 className="sr-only">Shopping</h2>
      {next && <Begin onBegin={() => { setNext(null); void start(next); }} />}
      {!flow && sheet === "week" && <Begin onBegin={(wanted) => void start("foods", wanted)} />}
      {error && <Notice tone="error" title={error} action={retryAction} />}
      {behind === "signal" && <Notice tone="attention" title="No connection. This is your list from before.">Your ticks stay on this phone and go out when you’re online again.</Notice>}
      {behind === "server" && waitingTicks(owner).length > 0 && <Notice tone="attention" title="Some ticks are not saved yet. We keep trying." />}
      {back && <CartBack back={back} store={store?.name ?? null} onDone={() => onBackSeen?.()} onRetry={store ? () => void start("ready") : undefined} />}
      {period && snapshot.readComplete === false && (
        <Notice tone="error" title="Part of this list didn't load. Ticks still save." action={retryAction} />
      )}
      <ShoppingView key={`${owner.epoch}:${viewKey}`} period={period} lines={lines} pantry={pantry}
        changed={changed} changes={covers && period && period.shared !== "theirs" && !flow && !copy && !behind && !unread && snapshot.readComplete !== false
          && <WeekChanges key={period.id} account={owner} period={period} lines={lines} today={today} storePlaceId={store?.placeId ?? null}
            onShown={setChanged} onDone={(message) => listFeedback.notify({ tone: "success", message })} />}
        recalls={recalls.lines} foods={foods} storeName={store?.name ?? null}
        title={period ? listName(period) : undefined}
        arrival={arrived && (
          <Notice tone="success" title={`At ${arrived.store.name}`} action={{ label: "Done", onClick: () => setArrived(null) }}>
            {snapshot.readComplete === false
              ? "Part of your list didn’t load yet — check your open items below."
              : openCount === 0
                ? "Everything on your list is in the cart."
                : arrivedStoreCount !== openCount
                  ? `${arrivedStoreCount} ${arrivedStoreCount === 1 ? "item" : "items"} for ${arrived.store.name} · ${openCount} across your whole list.`
                  : `${openCount} ${openCount === 1 ? "item" : "items"} left on your list.`}
            {arrived.supplements.length > 0 && ` Private pickups: ${arrived.supplements.join(", ")}.`}
          </Notice>
        )}
        arrivalSignal={arrivalSignal}
        attention={<>
          <RuleReviewCard />
          {recalls.pantry.size > 0 && <Notice tone="attention" title="A food in your kitchen has a recall report."
            action={{ label: "See it", onClick: () => onSheet?.("kitchen") }} />}
          <OwnFoodRecalls key={owner.epoch} account={owner} shown={reported} onRead={toWeek} />
        </>}
        routine={
          <ShopRoutine
            key={`routine-${owner.epoch}`}
            today={today}
            store={store}
            stores={extras.stores}
            onArrive={(info) => { setArrived(info); setArrivalSignal((n) => n + 1); }}
            onSaveStore={(input) => saveStore(owner, input)}
            onClearedParts={setClearedParts}
          />
        }
        ideas={
          <SimpleRecipeIdeas
            key={`ideas-${owner.epoch}`}
            account={owner}
            today={today}
            listed={lines.map((l) => l.name)}
            fallbackParts={clearedParts}
            onAddItems={actions.addItems}
            onItemsAdded={() => {
              setArrivalSignal((n) => n + 1);
              root.current?.querySelector<HTMLElement>('section[aria-label="Shopping list"] h2')?.focus();
            }}
            onMealPlanned={(name) => {
              listFeedback.notify({ tone: "success", message: `Placed ${name} in your meals. Checking your list…` });
            }}
          />
        }
        metric={usesMetric(loadStore().settings)} overrides={extras.overrides} onMoveSection={extras.moveSection} actions={actions}
        onStart={() => press("foods")} onAddFoods={() => press("foods")} onStore={() => press(store ? "ready" : "store")} opening={opening}
        onReceipt={receipts === "off" ? undefined : () => onSheet?.("receipts")}
        onKitchen={(id) => { setKitchenItem(id); onSheet?.("kitchen"); }}
        onShare={(shown) => void copyOrShare(period ? listName(period) : "Shopping list",
          listAsText(period ? listName(period) : "Shopping list", shown, { stores, includeRuleMarks: false })).then((said) => {
          if (said) listFeedback.notify(said);
        })} />
      {open && <WeekFlow key={`${owner.epoch}`} account={owner} country={loadStore().settings.countryCode ?? null} today={today}
        start={open.start} periodId={target} draft={{ ...base, people: period?.people ?? periods[0]?.people ?? 1 }}
        kroger={kroger} onReceipts={receipts === "off" ? undefined : () => { closeSheet(); onSheet?.("receipts"); }} lines={onScreen ? lines : []} later={onScreen ? laterFoods(lines, snapshot.lines, snapshot.purchaseWindows ?? []) : []}
        loaded={target === null || (onScreen && unread !== target && snapshot.readComplete !== false)} store={store} stores={extras.stores}
        overrides={extras.overrides} onStoreForLines={(moved, placeId) => setStoreForLines(owner, moved, placeId)} onRecheck={() => recheckList(owner)}
        onSaved={(id) => { expectList(id); setFlow({ start: open.start, savedTo: id }); void openList(owner, id); }} onClose={closeSheet} />}
      {!open && sheet === "kitchen" && <KitchenSheet pantry={pantry} today={today} recalls={recalls.pantry} focusId={kitchenItem} {...kitchen} onClose={closeSheet} />}
      {!open && sheet === "lists" && <SavedListsSheet periods={periods} currentId={period?.id ?? null}
        today={today} onClose={closeSheet} onOpen={(id) => void openList(owner, id).then((ok) => { if (ok) expectList(null); })}
        onCreate={createList} onRename={renameList} onDelete={deleteList} />}
      {!open && sheet === "together" && <TogetherSheet key={owner.epoch} account={owner} code={joinCode} month={boughtByWeek(period) && (snapshot.purchaseWindows ?? []).length > 0} onLists={newLists} onInvited={setInvited} onClose={closeSheet} />}
      {!open && receipts !== "off" && sheet === "receipts" && <ReceiptsSheet key={owner.epoch} account={owner} today={today} stores={extras.stores.map((s) => s.name)}
        sharing={receipts === "shared"} onClose={closeSheet} />}
      <ActionFeedbackToast notice={listFeedback.notice ?? (copy === "shown" && !behind && !error ? { tone: "changed", message: "Getting your newest list…" } : null)}
        onDismiss={() => { listFeedback.dismiss(); setCopy((c) => c && "said"); }} />
    </div>
  );
}
