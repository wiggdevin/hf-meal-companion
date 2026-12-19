"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import SavedListSwitcher from "@/components/shopping/SavedListSwitcher";
import SavedListsSheet from "@/components/shopping/SavedListsSheet";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import ShoppingView, { type ShoppingPreviewInput, type ShoppingViewActions } from "@/components/ShoppingView";
import RuleReviewCard from "@/components/RuleReviewCard";
import ShoppingFocusToggle from "@/components/ShoppingFocusToggle";
import { draftProblem, type ShoppingDraft } from "@/components/ShoppingControls";
import type { ShoppingPreviewData } from "@/components/ShoppingPreview";
import type { ShoppingLinePatch } from "@/components/ShoppingLineCard";
import { BlankListFeedback, draftFromPeriod, initialDraft, snapshotFingerprint } from "@/components/shopping/root-helpers";
import {
  AccountChanged, AccountNotBound, accountHandle, assertCurrent, currentAccountOrNull,
  onAccountGone, onAccountReady, type AccountHandle,
} from "@/lib/device/account";
import {
  acceptShopping, addManualShoppingLine, confirmPantryForLine, createShoppingPeriod, deleteShoppingLine,
  getShoppingPeriod, listPantry, listShoppingPeriods, patchShoppingLine, patchShoppingPurchaseWindow,
  previewShopping, reconfirmPantryItem, removePantryItem, ShoppingRequestFailed, ShoppingStaleRevision,
  updatePantryGrams, type ShoppingSnapshot,
} from "@/lib/shopping-client";
import type { PantryItem, PriceMode, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import Notice from "@/components/ui/Notice";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { normalizeMealPeople } from "@/lib/shopping/diners";
import {
  deleteShoppingPeriod, renameShoppingPeriod, setShoppingPeriodBudget, setShoppingPeriodCurrency, setShoppingPeriodPriceMode,
} from "@/lib/shopping/list-client";
import { useShoppingExtras } from "@/components/shopping/useShoppingExtras";
import { cycleOrder, listName, stepList } from "@/lib/shopping/saved-lists";
import { currentWindowChecked, localToday } from "@/lib/shopping/labels";

const DELETE_HOLD_MS = 6_000;
const LIST_PAGE = 52;
const DELETE_HOLD_MARGIN_MS = 4_000;
const PENDING_DELETE_MAX_MS = 7 * 86_400_000;
const EMPTY_SNAPSHOT: ShoppingSnapshot = { period: null, lines: [] };

type PendingDelete = { id: string; revision: number; requestId: string; at: number };
export const SHOPPING_LIST_SAVED_EVENT = "shopping-list-saved";

const pendingKey = (uid: string) => `shopping-pending-deletes:${uid}`;
const locationKey = (uid: string) => `shopping-location:${uid}`;
const storesKey = (uid: string) => `shopping-stores:${uid}`;
const readStorage = (key: string) => { try { return window.localStorage.getItem(key); } catch { return null; } };
const writeStorage = (key: string, value: string | null) => {
  try { if (value) window.localStorage.setItem(key, value); else window.localStorage.removeItem(key); } catch { /* Optional storage. */ }
};

function readPendingDeletes(userId: string): PendingDelete[] {
  try {
    const rows: unknown = JSON.parse(readStorage(pendingKey(userId)) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((row): row is PendingDelete =>
      typeof row?.id === "string" && Number.isInteger(row?.revision) && typeof row?.requestId === "string"
      && typeof row?.at === "number" && Date.now() - row.at < PENDING_DELETE_MAX_MS).slice(-50);
  } catch { return []; }
}
const writePendingDeletes = (userId: string, rows: PendingDelete[]) =>
  writeStorage(pendingKey(userId), rows.length ? JSON.stringify(rows) : null);
const rememberPendingDelete = (userId: string, entry: PendingDelete) =>
  writePendingDeletes(userId, [...readPendingDeletes(userId).filter((r) => r.id !== entry.id), entry]);
const forgetPendingDelete = (userId: string, id: string) =>
  writePendingDeletes(userId, readPendingDeletes(userId).filter((r) => r.id !== id));
const errText = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);
const freshRefs = () => ({
  selectedId: null as string | null,
  hasSelection: false,
  blankRequestId: null as string | null,
  createRequest: null as { key: string; id: string } | null,
  pendingCreate: null as Promise<ShoppingPeriod> | null,
  startedPeriod: null as ShoppingPeriod | null,
  itemRequests: new Map<string, string>(),
  savedPeriods: new Map<string, ShoppingPeriod>(),
  fingerprint: null as string | null,
});

export default function ShoppingRoot() {
  const [owner, setOwner] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [snapshot, setSnapshot] = useState<ShoppingSnapshot>(EMPTY_SNAPSHOT);
  const [periods, setPeriods] = useState<ShoppingPeriod[]>([]);
  const [pantry, setPantry] = useState<PantryItem[]>([]);
  const [draft, setDraft] = useState<ShoppingDraft | null>(null);
  const [storeNotes, setStoreNotes] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [blankBusy, setBlankBusy] = useState(false);
  const [invalidateRevision, setInvalidateRevision] = useState(0);
  const [viewKey, setViewKey] = useState("new");
  const [listsOpen, setListsOpen] = useState(false);

  const s = useRef(freshRefs());
  const refreshSerial = useRef(0);
  const selectionGen = useRef(0);
  const newViewSerial = useRef(0);
  const blankSaveSerial = useRef(0);
  const held = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>());
  const sending = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const listFeedback = useActionFeedback();
  const extras = useShoppingExtras(owner);

  const newest = useCallback((row: ShoppingPeriod): ShoppingPeriod => {
    const saved = s.current.savedPeriods.get(row.id);
    return saved && saved.revision > row.revision ? saved : row;
  }, []);

  const resetRefs = useCallback(() => {
    refreshSerial.current += 1;
    blankSaveSerial.current += 1;
    selectionGen.current += 1;
    s.current = freshRefs();
  }, []);

  const refresh = useCallback(async (account: AccountHandle, chooseId?: string | null) => {
    const serial = ++refreshSerial.current;
    try {
      const seed = { ...initialDraft(), locale: readStorage(locationKey(account.userId)) };
      const [rows, stock] = await Promise.all([listShoppingPeriods(), listPantry()]);
      if (serial !== refreshSerial.current) return;
      const pending = new Set(readPendingDeletes(account.userId).map((row) => row.id));
      const keep = (row: ShoppingPeriod) => !held.current.has(row.id) && !pending.has(row.id);
      const refs = s.current;
      let live = rows.filter(keep);
      if (chooseId === undefined && !refs.hasSelection && rows.length >= LIST_PAGE && !currentShoppingPeriod(live, seed.startDate)) {
        const covering = await listShoppingPeriods(seed.startDate, seed.startDate).catch(() => []);
        if (serial !== refreshSerial.current) return;
        live = [...live, ...covering.filter((row) => keep(row) && !live.some((item) => item.id === row.id))];
      }
      const targetId = chooseId === null ? null : (chooseId ?? refs.selectedId);
      let period = targetId ? live.find((row) => row.id === targetId) ?? null
        : chooseId === undefined && !refs.hasSelection
          ? currentShoppingPeriod(live, seed.startDate) ?? cycleOrder(live)[0] ?? null : null;
      let next: ShoppingSnapshot = EMPTY_SNAPSHOT;
      if (period) {
        next = await getShoppingPeriod(period.id);
      } else if (targetId && !held.current.has(targetId) && !pending.has(targetId)) {
        const direct = await getShoppingPeriod(targetId).catch((cause) => {
          if (cause instanceof ShoppingRequestFailed && cause.status === 404) return null;
          throw cause;
        });
        if (serial !== refreshSerial.current) return;
        if (direct?.period) {
          period = direct.period;
          next = direct;
          if (!live.some((item) => item.id === direct.period!.id)) live = [...live, direct.period];
        }
      }
      if (!next.period && chooseId) throw new Error("That saved list is no longer available. Refresh and choose another.");
      if (serial !== refreshSerial.current) return;
      assertCurrent(account);
      live = live.map(newest);
      if (next.period) next = { ...next, period: newest(next.period) };
      const changed = refs.selectedId !== (next.period?.id ?? null);
      if (changed) setViewKey(next.period?.id ?? `new:${++newViewSerial.current}`);
      const nextFingerprint = snapshotFingerprint(next, stock);
      if (refs.fingerprint !== nextFingerprint) setInvalidateRevision((v) => v + 1);
      refs.fingerprint = nextFingerprint;
      refs.selectedId = next.period?.id ?? null;
      refs.hasSelection = true;
      if (next.period) {
        const listed = new Set(next.lines.map((line) => line.name));
        for (const key of refs.itemRequests.keys()) {
          const [periodId, , ...name] = key.split(":");
          if (periodId === next.period.id && listed.has(name.join(":"))) refs.itemRequests.delete(key);
        }
      }
      setPeriods(live); setSnapshot(next); setPantry(stock);
      setDraft((cur) => (changed || !cur ? (next.period ? draftFromPeriod(next.period) : seed) : cur));
      setStatus("ready"); setError(null);
    } catch (cause) { if (serial === refreshSerial.current) throw cause; }
  }, [newest]);

  const sendDelete = useCallback((account: AccountHandle, entry: PendingDelete, name: string) => {
    if (sending.current.has(entry.id)) return;
    sending.current.add(entry.id);
    void deleteShoppingPeriod(entry.id, entry.revision, entry.requestId, account)
      .then(() => forgetPendingDelete(account.userId, entry.id))
      .catch((cause) => {
        if (cause instanceof AccountChanged || cause instanceof AccountNotBound) return;
        const code = cause instanceof ShoppingRequestFailed ? cause.status : null;
        const final = cause instanceof ShoppingStaleRevision || (code !== null && code >= 400 && code < 500 && ![401, 408, 429].includes(code));
        if (!final) return;
        forgetPendingDelete(account.userId, entry.id);
        if (code === 404 || !mounted.current || currentAccountOrNull()?.epoch !== account.epoch) return;
        void refresh(account).catch(() => undefined).finally(() => {
          if (mounted.current && currentAccountOrNull()?.epoch === account.epoch) setError(`${name} was not deleted. It is back in your lists.`);
        });
      })
      .finally(() => sending.current.delete(entry.id));
  }, [refresh]);

  const flushDeletes = useCallback((account: AccountHandle) => {
    for (const entry of readPendingDeletes(account.userId)) {
      if (!held.current.has(entry.id) && Date.now() - entry.at >= DELETE_HOLD_MS + DELETE_HOLD_MARGIN_MS) sendDelete(account, entry, "A list");
    }
  }, [sendDelete]);

  const sendHeld = useCallback(() => {
    for (const { timer, send } of [...held.current.values()]) { clearTimeout(timer); send(); }
    held.current.clear();
  }, []);

  useEffect(() => {
    const resetView = (nextOwner: AccountHandle | null, notes: string) => {
      resetRefs();
      setOwner(nextOwner); setSnapshot(EMPTY_SNAPSHOT); setPeriods([]); setPantry([]); setViewKey("new");
      setStoreNotes(notes); setDraft(null); setBlankBusy(false); setStatus("loading");
    };
    const ready = onAccountReady((account) => {
      flushDeletes(account);
      resetView(account, readStorage(storesKey(account.userId)) ?? "");
      void refresh(account).catch((cause) => {
        if (currentAccountOrNull()?.epoch !== account.epoch) return;
        setStatus("error"); setError(errText(cause, "Shopping could not load."));
      });
    });
    const gone = onAccountGone(() => {
      for (const { timer } of held.current.values()) clearTimeout(timer);
      held.current.clear();
      resetView(null, ""); setError(null);
    });
    return () => { ready(); gone(); };
  }, [refresh, flushDeletes, resetRefs]);

  useEffect(() => {
    const runRefresh = (account: AccountHandle, id: string | undefined, msg: string) =>
      void refresh(account, id).catch((cause) => {
        if (currentAccountOrNull()?.epoch === account.epoch) setError(errText(cause, msg));
      });
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      const account = currentAccountOrNull();
      if (!account) return;
      flushDeletes(account);
      runRefresh(account, undefined, "Shopping could not refresh.");
    };
    const onSaved = (event: Event) => {
      const id = (event as CustomEvent<{ periodId?: unknown }>).detail?.periodId;
      const account = currentAccountOrNull();
      if (account && typeof id === "string") runRefresh(account, id, "Your new list could not open yet.");
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pagehide", sendHeld);
    window.addEventListener(SHOPPING_LIST_SAVED_EVENT, onSaved);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pagehide", sendHeld);
      window.removeEventListener(SHOPPING_LIST_SAVED_EVENT, onSaved);
      sendHeld();
    };
  }, [refresh, flushDeletes, sendHeld]);

  const update = () => refresh(accountHandle());

  async function recoverStaleEdit(account: AccountHandle, cause: unknown, message?: string): Promise<never> {
    if (!(cause instanceof ShoppingStaleRevision)) throw cause;
    assertCurrent(account);
    try { await refresh(account); }
    catch {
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
    assertCurrent(account);
    apply(saved);
    try { await update(); }
    catch { if (currentAccountOrNull()?.epoch === account.epoch) setError(refreshError); }
    return saved;
  }

  function createBlankPeriod(account: AccountHandle): Promise<ShoppingPeriod> {
    const refs = s.current;
    if (refs.startedPeriod && refs.selectedId === refs.startedPeriod.id) return Promise.resolve(refs.startedPeriod);
    if (refs.pendingCreate) return refs.pendingCreate;
    const requestId = refs.blankRequestId ?? crypto.randomUUID();
    refs.blankRequestId = requestId;
    const promise: Promise<ShoppingPeriod> = createShoppingPeriod(draft ?? initialDraft(), requestId).then((saved) => {
      assertCurrent(account);
      refs.blankRequestId = null; refs.startedPeriod = saved; refs.selectedId = saved.id; refs.hasSelection = true;
      setPeriods((cur) => [saved, ...cur.filter((row) => row.id !== saved.id)]);
      setSnapshot({ period: saved, lines: [], readComplete: true });
      return saved;
    }).finally(() => { if (refs.pendingCreate === promise) refs.pendingCreate = null; });
    refs.pendingCreate = promise;
    return promise;
  }

  async function saveBlankList() {
    if (!draft || snapshot.period || blankBusy) return;
    const account = accountHandle();
    const saveSerial = ++blankSaveSerial.current;
    setError(null); setBlankBusy(true);
    try {
      const saved = await createBlankPeriod(account);
      try { await refresh(account, saved.id); }
      catch { assertCurrent(account); setError("List saved. Its latest contents could not reload yet. Use Retry to refresh."); }
    } finally { if (saveSerial === blankSaveSerial.current) setBlankBusy(false); }
  }

  async function openList(account: AccountHandle, id: string | null) {
    selectionGen.current += 1;
    await refresh(account, id).catch((cause) => {
      if (currentAccountOrNull()?.epoch === account.epoch) setError(errText(cause, "Could not open this list."));
    });
  }

  async function createList(title: string | null, dates: { startDate: string; endDate: string }) {
    const account = accountHandle();
    const fresh = initialDraft();
    const base = draft ?? fresh;
    const usable = draftProblem({ ...base, ...dates }) === null;
    const carriedMealPeople = usable ? normalizeMealPeople(base.mealPeople) : undefined;
    const { mealPeople: _dropped, ...baseRest } = base;
    const next = {
      ...baseRest, ...dates, title, lockMode: "none" as const,
      people: usable ? base.people : fresh.people, mealCoverage: usable ? base.mealCoverage : fresh.mealCoverage,
      ...(carriedMealPeople ? { mealPeople: carriedMealPeople } : {}),
    };
    const key = JSON.stringify([title, dates.startDate, dates.endDate]);
    const requestId = s.current.createRequest?.key === key ? s.current.createRequest.id : crypto.randomUUID();
    s.current.createRequest = { key, id: requestId };
    const saved = await createShoppingPeriod(next, requestId);
    assertCurrent(account);
    s.current.createRequest = null;
    setPeriods((cur) => [saved, ...cur.filter((row) => row.id !== saved.id)]);
    await openList(account, saved.id);
  }

  function applyPeriodUpdate(saved: ShoppingPeriod) {
    s.current.savedPeriods.set(saved.id, saved);
    setPeriods((cur) => cur.map((item) => (item.id === saved.id ? saved : item)));
    setSnapshot((cur) => (cur.period?.id === saved.id ? { ...cur, period: saved } : cur));
    if (s.current.selectedId === saved.id) {
      setDraft((cur) => cur ? { ...cur, title: saved.title ?? null, currency: saved.currency, priceMode: saved.priceMode, budgetAmount: saved.budgetAmount } : cur);
    }
  }

  async function patchCurrentPeriod(run: (row: ShoppingPeriod) => Promise<ShoppingPeriod>) {
    const account = accountHandle();
    const row = snapshot.period;
    if (!row) throw new Error("Open a list first.");
    const saved = await run(row).catch((cause) => recoverStaleEdit(account, cause));
    assertCurrent(account);
    applyPeriodUpdate(saved);
  }

  async function renameList(id: string, title: string | null) {
    const account = accountHandle();
    const row = periods.find((item) => item.id === id);
    if (!row) throw new Error("That list is gone. Refresh your lists.");
    const saved = await renameShoppingPeriod(id, title, row.revision, crypto.randomUUID()).catch((cause) => recoverStaleEdit(account, cause));
    assertCurrent(account);
    applyPeriodUpdate(saved);
  }

  const setCurrency = (currency: string) => patchCurrentPeriod((r) => setShoppingPeriodCurrency(r.id, currency, r.revision, crypto.randomUUID()));
  const setPriceMode = (priceMode: PriceMode) => patchCurrentPeriod((r) => setShoppingPeriodPriceMode(r.id, priceMode, r.revision, crypto.randomUUID()));
  const setBudget = (budgetAmount: number | null) => patchCurrentPeriod((r) => setShoppingPeriodBudget(r.id, budgetAmount, r.revision, crypto.randomUUID()));

  function deleteList(id: string) {
    const account = accountHandle();
    const row = periods.find((item) => item.id === id);
    if (!row) return;
    const entry: PendingDelete = { id, revision: row.revision, requestId: crypto.randomUUID(), at: Date.now() };
    rememberPendingDelete(account.userId, entry);
    const send = () => { held.current.delete(id); sendDelete(account, entry, listName(row)); };
    held.current.set(id, { timer: setTimeout(send, DELETE_HOLD_MS), send });
    const rest = periods.filter((item) => item.id !== id);
    setPeriods(rest);
    const wasOpen = snapshot.period?.id === id;
    if (wasOpen) {
      s.current.hasSelection = false;
      s.current.startedPeriod = null;
      void openList(account, currentShoppingPeriod(rest, initialDraft().startDate)?.id ?? cycleOrder(rest)[0]?.id ?? null);
    }
    listFeedback.notify({
      tone: "success", message: `${listName(row)} deleted.`,
      action: {
        label: "Undo",
        action: () => {
          const hold = held.current.get(id);
          if (!hold) { setError(`${listName(row)} was already deleted.`); return; }
          clearTimeout(hold.timer); held.current.delete(id); forgetPendingDelete(account.userId, id);
          if (currentAccountOrNull()?.epoch !== account.epoch) return;
          if (wasOpen) void openList(account, id);
          else void refresh(account).catch(() => setPeriods((cur) => cycleOrder([row, ...cur.filter((item) => item.id !== id)])));
        },
      },
    });
  }

  const updatePantryRow = (saved: PantryItem) => {
    setPantry((cur) => cur.map((r) => (r.id === saved.id ? saved : r)));
    setInvalidateRevision((v) => v + 1);
  };
  async function runLineBatch<T>(
    lines: ShoppingLine[], run: (line: ShoppingLine) => Promise<T>,
    apply: (ok: T[], cur: ShoppingLine[]) => ShoppingLine[], refreshError: string,
  ): Promise<ShoppingLine[]> {
    const account = accountHandle();
    const results = await Promise.allSettled(lines.map(run));
    assertCurrent(account);
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const failed = lines.filter((_, i) => results[i].status === "rejected");
    if (ok.length) setSnapshot((cur) => ({ ...cur, lines: apply(ok, cur.lines) }));
    try { await update(); }
    catch { if (ok.length && currentAccountOrNull()?.epoch === account.epoch) setError(refreshError); }
    return failed;
  }

  const actions: ShoppingViewActions = {
    preview: async (input: ShoppingPreviewInput): Promise<ShoppingPreviewData> => {
      const account = accountHandle();
      const proof = await previewShopping(input, snapshot.period);
      assertCurrent(account);
      const requestId = crypto.randomUUID();
      return {
        period: proof.period, lines: proof.lines, choices: proof.choices,
        issues: proof.informationalIssues, blockingIssues: proof.blockingIssues,
        unmetPins: proof.unmetPins, windows: proof.windows, replenishment: proof.replenishment,
        unfilledSlots: proof.unfilledSlots, proposedAdditions: proof.proposedAdditions,
        compromise: proof.compromise, price: proof.price,
        ...(proof.priceSummary ? { priceSummary: proof.priceSummary } : {}),
        accept: async () => {
          assertCurrent(account);
          const gen = selectionGen.current;
          const accepted = await acceptShopping(proof.previewId, requestId);
          assertCurrent(account);
          window.dispatchEvent(new Event("recipe-plan-accepted"));
          if (gen !== selectionGen.current) { void refresh(account).catch(() => undefined); return; }
          s.current.selectedId = accepted.period?.id ?? null; s.current.hasSelection = true;
          setSnapshot(accepted);
          try { await refresh(account, accepted.period?.id ?? null); }
          catch { assertCurrent(account); setError("Plan accepted. The latest shopping list could not refresh yet."); }
        },
      };
    },
    patchLine: (line: ShoppingLine, patch: ShoppingLinePatch) => runMutation(
      () => patchShoppingLine(line, patch),
      (saved) => setSnapshot((cur) => (cur.period?.id === line.periodId ? { ...cur, lines: cur.lines.map((r) => (r.id === saved.id ? saved : r)) } : cur)),
      "Item saved. The latest shopping list could not refresh yet.",
    ),
    setStoreForLines: (lines: ShoppingLine[], placeId: string) => runLineBatch(
      lines, (line) => patchShoppingLine(line, { storePlaceId: placeId }),
      (ok, cur) => { const byId = new Map(ok.map((r) => [r.id, r])); return cur.map((r) => byId.get(r.id) ?? r); },
      "Store saved. The latest shopping list could not refresh yet.",
    ),
    patchWindow: async (win, patch) => {
      await runMutation(
        () => patchShoppingPurchaseWindow(win, patch),
        (saved) => setSnapshot((cur) => (cur.period?.id === win.periodId ? { ...cur, purchaseWindows: (cur.purchaseWindows ?? []).map((r) => (r.id === saved.id ? saved : r)) } : cur)),
        "Week item saved. The latest shopping list could not refresh yet.",
      );
    },
    confirmPantry: async (line: ShoppingLine, grams: number) => {
      await runMutation(
        () => confirmPantryForLine(line, grams),
        (saved) => setPantry((cur) => [...cur.filter((r) => r.id !== saved.id), saved]),
        "Stock saved. The latest shopping list could not refresh yet.",
      );
    },
    addItems: async (names: string[]) => {
      const account = accountHandle();
      const gen = selectionGen.current;
      const period = snapshot.period ?? await createBlankPeriod(account);
      const seen = new Map<string, number>();
      const keys = names.map((name) => { const n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return `${period.id}:${n}:${name}`; });
      const results = await Promise.allSettled(names.map((name, i) => {
        const id = s.current.itemRequests.get(keys[i]) ?? crypto.randomUUID();
        s.current.itemRequests.set(keys[i], id);
        return addManualShoppingLine(period.id, name, id);
      }));
      assertCurrent(account);
      results.forEach((r, i) => { if (r.status === "fulfilled") s.current.itemRequests.delete(keys[i]); });
      const saved = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      setSnapshot((cur) => (cur.period?.id === period.id ? { ...cur, lines: [...cur.lines.filter((r) => !saved.some((l) => l.id === r.id)), ...saved] } : cur));
      if (gen === selectionGen.current) {
        try { await refresh(account, period.id); }
        catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Items added. The latest shopping list could not refresh yet."); }
      }
      const failed = results.length - saved.length;
      if (failed) throw new Error(failed === results.length ? "Those items did not save. Try again." : `${failed} of ${results.length} items did not save. Try again.`);
    },
    removeLine: async (line: ShoppingLine) => {
      await runMutation(() => deleteShoppingLine(line), () => setSnapshot((cur) => ({ ...cur, lines: cur.lines.filter((r) => r.id !== line.id) })),
        "Item removed. The latest shopping list could not refresh yet.");
    },
    removeLines: (lines: ShoppingLine[]) => runLineBatch(
      lines, (line) => deleteShoppingLine(line).then(() => line.id),
      (ok, cur) => { const gone = new Set(ok); return cur.filter((r) => !gone.has(r.id)); },
      "Items removed. The latest shopping list could not refresh yet.",
    ),
    removePantry: async (item: PantryItem) => {
      await runMutation(() => removePantryItem(item), () => setPantry((cur) => cur.filter((r) => r.id !== item.id)),
        "Removed. The latest shopping list could not refresh yet.");
    },
    reconfirmPantry: async (item: PantryItem) => {
      await runMutation(() => reconfirmPantryItem(item), updatePantryRow, "Stock confirmed. The latest shopping list could not refresh yet.");
    },
    updatePantry: async (item: PantryItem, grams: number | null) => {
      await runMutation(() => updatePantryGrams(item, grams), updatePantryRow, "Amount saved. The latest pantry could not refresh yet.",
        "Changed on another device. The latest amount loaded; try again.");
    },
    refresh: update,
  };

  const retryAction = {
    label: "Retry",
    onClick: () => { void update().catch((cause) => setError(errText(cause, "Shopping could not refresh."))); },
  };
  const purchaseWindows = snapshot.purchaseWindows ?? [];
  const windowedMonthly = snapshot.period !== null && purchaseWindows.length > 0
    && Date.parse(`${snapshot.period.endDate}T12:00:00Z`) - Date.parse(`${snapshot.period.startDate}T12:00:00Z`) >= 27 * 86_400_000;
  const todayDate = localToday();
  const checkedCount = snapshot.lines.filter((line) => windowedMonthly && line.origin === "plan"
    ? (currentWindowChecked(line.id, purchaseWindows, todayDate) ?? line.checked) : line.checked).length;

  if (!owner || status === "loading") return <p role="status">Loading shopping…</p>;
  if (status === "error") {
    return <Notice tone="error" title={error ?? undefined} action={{
      label: "Retry",
      onClick: () => {
        setStatus("loading");
        void refresh(accountHandle()).catch((cause) => { setStatus("error"); setError(errText(cause, "Shopping could not load.")); });
      },
    }} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="sr-only">Shopping</h2>
      {error && <Notice tone="error" title={error} action={retryAction} />}
      {snapshot.period && snapshot.readComplete === false && (
        <Notice tone="error" title="Part of this list didn't load. Ticks still save." action={retryAction} />
      )}
      <ShoppingView key={`${owner.epoch}:${viewKey}`} heading={false} period={snapshot.period} lines={snapshot.lines}
        pantry={pantry} purchaseWindows={purchaseWindows} initialDraft={draft ?? initialDraft()} actions={actions}
        extras={{
          prices: extras.prices, overrides: extras.overrides, readComplete: snapshot.readComplete === true,
          retryPrices: extras.retryPrices, moveSection: extras.moveSection, recordQuote: extras.recordQuote,
          removeQuote: extras.removeQuote, setCurrency, setPriceMode, setBudget, stores: extras.stores, editStore: extras.editStore,
        }}
        storeNotes={storeNotes} onStoreNotesChange={(value) => { setStoreNotes(value); writeStorage(storesKey(owner.userId), value || null); }}
        onDraftChange={(next) => { setDraft(next); s.current.blankRequestId = null; if (next.locale !== draft?.locale) writeStorage(locationKey(owner.userId), next.locale); }}
        invalidateRevision={invalidateRevision}
        onPantryPhoto={(items) => { setPantry((cur) => [...cur.filter((r) => !items.some((i) => i.id === r.id)), ...items]); setInvalidateRevision((v) => v + 1); }}
        switcher={<SavedListSwitcher period={snapshot.period} count={periods.length} itemCount={snapshot.lines.length} checkedCount={checkedCount}
          onOpenLists={() => setListsOpen(true)}
          hasNewer={stepList(periods, snapshot.period?.id ?? null, -1) !== null && snapshot.period !== null}
          hasOlder={stepList(periods, snapshot.period?.id ?? null, 1) !== null}
          onStep={(step) => { const next = stepList(periods, snapshot.period?.id ?? null, step); if (next) void openList(owner, next.id); }} />}
        planNotice={<><RuleReviewCard /><ShoppingFocusToggle /></>}
        emptyList={<div className="flex flex-col items-start gap-2">
          <Notice tone="neutral" title={<>{periods.length === 0 ? "No saved lists yet. " : ""}Add something with the box above, or pick from your foods. To plan meals, open the Plan tab.</>} />
          <BlankListFeedback key={owner.epoch} enabled={!snapshot.period} busy={blankBusy}
            problem={draft ? draftProblem(draft, { needMeals: false }) : null}
            disabled={blankBusy || !draft || draftProblem(draft, { needMeals: false }) !== null} onSave={saveBlankList} />
        </div>} />
      {listsOpen && <SavedListsSheet periods={periods} currentId={snapshot.period?.id ?? null} today={initialDraft().startDate}
        onClose={() => setListsOpen(false)} onOpen={(id) => void openList(owner, id)}
        onCreate={createList} onRename={renameList} onDelete={deleteList} />}
      <ActionFeedbackToast notice={listFeedback.notice} onDismiss={listFeedback.dismiss} />
    </div>
  );
}
