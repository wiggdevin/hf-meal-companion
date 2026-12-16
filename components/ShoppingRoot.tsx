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
import {
  BlankListFeedback, draftFromPeriod, initialDraft, snapshotFingerprint,
} from "@/components/shopping/root-helpers";
import {
  AccountChanged, AccountNotBound, accountHandle, assertCurrent, currentAccountOrNull, onAccountGone,
  onAccountReady, type AccountHandle,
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
  deleteShoppingPeriod, renameShoppingPeriod, setShoppingPeriodBudget, setShoppingPeriodCurrency,
  setShoppingPeriodPriceMode,
} from "@/lib/shopping/list-client";
import { useShoppingExtras } from "@/components/shopping/useShoppingExtras";
import { cycleOrder, listName, stepList } from "@/lib/shopping/saved-lists";
import { currentWindowChecked, localToday } from "@/lib/shopping/labels";

const DELETE_HOLD_MS = 6_000;
const LIST_PAGE = 52;
const DELETE_HOLD_MARGIN_MS = 4_000;
const PENDING_DELETE_MAX_MS = 7 * 86_400_000;

type PendingDelete = { id: string; revision: number; requestId: string; at: number };
function pendingKey(userId: string): string { return `shopping-pending-deletes:${userId}`; }
function readPendingDeletes(userId: string): PendingDelete[] {
  try {
    const rows: unknown = JSON.parse(window.localStorage.getItem(pendingKey(userId)) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((row): row is PendingDelete => typeof row?.id === "string" && Number.isInteger(row?.revision)
      && typeof row?.requestId === "string" && typeof row?.at === "number"
      && Date.now() - row.at < PENDING_DELETE_MAX_MS).slice(-50);
  } catch { return []; }
}
function writePendingDeletes(userId: string, rows: PendingDelete[]): void {
  try {
    if (rows.length) window.localStorage.setItem(pendingKey(userId), JSON.stringify(rows));
    else window.localStorage.removeItem(pendingKey(userId));
  } catch { /* Storage blocked: the delete still waits in memory for its Undo. */ }
}
function rememberPendingDelete(userId: string, entry: PendingDelete): void {
  writePendingDeletes(userId, [...readPendingDeletes(userId).filter((row) => row.id !== entry.id), entry]);
}
function forgetPendingDelete(userId: string, id: string): void {
  writePendingDeletes(userId, readPendingDeletes(userId).filter((row) => row.id !== id));
}

/** Fired by "Have Dash build my list" when it saves a list, so the switcher opens it. */
export const SHOPPING_LIST_SAVED_EVENT = "shopping-list-saved";
function locationKey(userId: string): string { return `shopping-location:${userId}`; }
function storesKey(userId: string): string { return `shopping-stores:${userId}`; }
function savedLocation(userId: string): string | null {
  try { return window.localStorage.getItem(locationKey(userId)); } catch { return null; }
}
function rememberLocation(userId: string, value: string | null): void {
  try {
    if (value) window.localStorage.setItem(locationKey(userId), value);
    else window.localStorage.removeItem(locationKey(userId));
  } catch { /* Storage is optional; an accepted period still retains its location. */ }
}
function savedStores(userId: string): string {
  try { return window.localStorage.getItem(storesKey(userId)) ?? ""; } catch { return ""; }
}
function rememberStores(userId: string, value: string): void {
  try {
    if (value) window.localStorage.setItem(storesKey(userId), value);
    else window.localStorage.removeItem(storesKey(userId));
  } catch { /* Store notes remain optional. */ }
}

export default function ShoppingRoot() {
  const [owner, setOwner] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [snapshot, setSnapshot] = useState<ShoppingSnapshot>({ period: null, lines: [] });
  const [periods, setPeriods] = useState<ShoppingPeriod[]>([]);
  const selectedId = useRef<string | null>(null);
  const hasSelection = useRef(false);
  const blankRequestId = useRef<string | null>(null);
  const createRequest = useRef<{ key: string; id: string } | null>(null);
  const refreshSerial = useRef(0);
  const savedPeriods = useRef(new Map<string, ShoppingPeriod>());
  const selectionGen = useRef(0);
  const newViewSerial = useRef(0);
  const pendingCreate = useRef<Promise<ShoppingPeriod> | null>(null);
  const startedPeriod = useRef<ShoppingPeriod | null>(null);
  const itemRequests = useRef(new Map<string, string>());
  const fingerprint = useRef<string | null>(null);
  const blankSaveSerial = useRef(0);
  const [pantry, setPantry] = useState<PantryItem[]>([]);
  const [draft, setDraft] = useState<ShoppingDraft | null>(null);
  const [storeNotes, setStoreNotes] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [blankBusy, setBlankBusy] = useState(false);
  const [invalidateRevision, setInvalidateRevision] = useState(0);
  const [viewKey, setViewKey] = useState("new");
  const [listsOpen, setListsOpen] = useState(false);
  const held = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>());
  const sending = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const listFeedback = useActionFeedback();
  const extras = useShoppingExtras(owner);

  const newest = useCallback((row: ShoppingPeriod): ShoppingPeriod => {
    const saved = savedPeriods.current.get(row.id);
    return saved && saved.revision > row.revision ? saved : row;
  }, []);

  const refresh = useCallback(async (account: AccountHandle, chooseId?: string | null) => {
    const serial = ++refreshSerial.current;
    try {
      const seed = { ...initialDraft(), locale: savedLocation(account.userId) };
      const [periods, stock] = await Promise.all([listShoppingPeriods(), listPantry()]);
      if (serial !== refreshSerial.current) return;
      const pending = new Set(readPendingDeletes(account.userId).map((row) => row.id));
      let live = periods.filter((row) => !held.current.has(row.id) && !pending.has(row.id));
      if (chooseId === undefined && !hasSelection.current && periods.length >= LIST_PAGE
        && !currentShoppingPeriod(live, seed.startDate)) {
        const covering = await listShoppingPeriods(seed.startDate, seed.startDate).catch(() => []);
        if (serial !== refreshSerial.current) return;
        live = [...live, ...covering.filter((row) => !held.current.has(row.id) && !pending.has(row.id)
          && !live.some((item) => item.id === row.id))];
      }
      const targetId = chooseId === null ? null : (chooseId ?? selectedId.current);
      let period = targetId ? live.find((row) => row.id === targetId) ?? null
        : chooseId === undefined && !hasSelection.current
          ? currentShoppingPeriod(live, seed.startDate) ?? cycleOrder(live)[0] ?? null : null;
      let next: ShoppingSnapshot;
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
        } else {
          if (chooseId) throw new Error("That saved list is no longer available. Refresh and choose another.");
          next = { period: null, lines: [] };
        }
      } else {
        if (chooseId) throw new Error("That saved list is no longer available. Refresh and choose another.");
        next = { period: null, lines: [] };
      }
      if (serial !== refreshSerial.current) return;
      assertCurrent(account);
      live = live.map(newest);
      if (next.period) next = { ...next, period: newest(next.period) };
      const changed = selectedId.current !== (next.period?.id ?? null);
      if (changed) setViewKey(next.period?.id ?? `new:${++newViewSerial.current}`);
      const nextFingerprint = snapshotFingerprint(next, stock);
      if (fingerprint.current !== nextFingerprint) setInvalidateRevision((value) => value + 1);
      fingerprint.current = nextFingerprint;
      selectedId.current = next.period?.id ?? null;
      hasSelection.current = true;
      if (next.period) {
        const listed = new Set(next.lines.map((line) => line.name));
        for (const key of itemRequests.current.keys()) {
          const [periodId, , ...name] = key.split(":");
          if (periodId === next.period.id && listed.has(name.join(":"))) itemRequests.current.delete(key);
        }
      }
      setPeriods(live); setSnapshot(next); setPantry(stock);
      setDraft((current) => changed || !current ? next.period ? draftFromPeriod(next.period) : seed : current);
      setStatus("ready"); setError(null);
    } catch (cause) {
      if (serial === refreshSerial.current) throw cause;
    }
  }, [newest]);

  const sendDelete = useCallback((account: AccountHandle, entry: PendingDelete, name: string) => {
    if (sending.current.has(entry.id)) return;
    sending.current.add(entry.id);
    void deleteShoppingPeriod(entry.id, entry.revision, entry.requestId, account)
      .then(() => forgetPendingDelete(account.userId, entry.id))
      .catch((cause) => {
        if (cause instanceof AccountChanged || cause instanceof AccountNotBound) return;
        const code = cause instanceof ShoppingRequestFailed ? cause.status : null;
        const final = cause instanceof ShoppingStaleRevision
          || (code !== null && code >= 400 && code < 500 && ![401, 408, 429].includes(code));
        if (!final) return;
        forgetPendingDelete(account.userId, entry.id);
        if (code === 404) return;
        if (!mounted.current || currentAccountOrNull()?.epoch !== account.epoch) return;
        void refresh(account).catch(() => undefined).finally(() => {
          if (mounted.current && currentAccountOrNull()?.epoch === account.epoch) {
            setError(`${name} was not deleted. It is back in your lists.`);
          }
        });
      })
      .finally(() => sending.current.delete(entry.id));
  }, [refresh]);

  const flushDeletes = useCallback((account: AccountHandle) => {
    for (const entry of readPendingDeletes(account.userId)) {
      if (held.current.has(entry.id) || Date.now() - entry.at < DELETE_HOLD_MS + DELETE_HOLD_MARGIN_MS) continue;
      sendDelete(account, entry, "A list");
    }
  }, [sendDelete]);

  const sendHeld = useCallback(() => {
    for (const { timer, send } of [...held.current.values()]) { clearTimeout(timer); send(); }
    held.current.clear();
  }, []);

  useEffect(() => {
    const ready = onAccountReady((account) => {
      refreshSerial.current += 1;
      fingerprint.current = null;
      blankSaveSerial.current += 1;
      selectedId.current = null;
      hasSelection.current = false;
      blankRequestId.current = null;
      createRequest.current = null;
      pendingCreate.current = null; startedPeriod.current = null; itemRequests.current = new Map(); savedPeriods.current = new Map();
      selectionGen.current += 1;
      flushDeletes(account);
      setOwner(account); setSnapshot({ period: null, lines: [] }); setPeriods([]); setPantry([]); setViewKey("new");
      setStoreNotes(savedStores(account.userId));
      setDraft(null); setBlankBusy(false); setStatus("loading");
      void refresh(account).catch((cause) => {
        if (!currentAccountOrNull() || currentAccountOrNull()?.epoch !== account.epoch) return;
        setStatus("error"); setError(cause instanceof Error ? cause.message : "Shopping could not load.");
      });
    });
    const gone = onAccountGone(() => {
      for (const { timer } of held.current.values()) clearTimeout(timer);
      held.current.clear();
      refreshSerial.current += 1;
      fingerprint.current = null;
      blankSaveSerial.current += 1;
      selectedId.current = null;
      hasSelection.current = false;
      blankRequestId.current = null;
      createRequest.current = null;
      pendingCreate.current = null; startedPeriod.current = null; itemRequests.current = new Map(); savedPeriods.current = new Map();
      selectionGen.current += 1;
      setOwner(null); setSnapshot({ period: null, lines: [] }); setPeriods([]); setPantry([]); setViewKey("new");
      setDraft(null); setStoreNotes(""); setBlankBusy(false);
      setStatus("loading"); setError(null);
    });
    return () => { ready(); gone(); };
  }, [refresh, flushDeletes]);

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      const account = currentAccountOrNull();
      if (account) flushDeletes(account);
      if (account) void refresh(account).catch((cause) => {
        if (currentAccountOrNull()?.epoch === account.epoch)
          setError(cause instanceof Error ? cause.message : "Shopping could not refresh.");
      });
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => document.removeEventListener("visibilitychange", onReturn);
  }, [refresh, flushDeletes]);

  useEffect(() => {
    window.addEventListener("pagehide", sendHeld);
    return () => { window.removeEventListener("pagehide", sendHeld); sendHeld(); };
  }, [sendHeld]);

  useEffect(() => {
    const onSaved = (event: Event) => {
      const id = (event as CustomEvent<{ periodId?: unknown }>).detail?.periodId;
      const account = currentAccountOrNull();
      if (!account || typeof id !== "string") return;
      void refresh(account, id).catch((cause) => {
        if (currentAccountOrNull()?.epoch === account.epoch)
          setError(cause instanceof Error ? cause.message : "Your new list could not open yet.");
      });
    };
    window.addEventListener(SHOPPING_LIST_SAVED_EVENT, onSaved);
    return () => window.removeEventListener(SHOPPING_LIST_SAVED_EVENT, onSaved);
  }, [refresh]);

  async function update() { await refresh(accountHandle()); }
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

  function createBlankPeriod(account: AccountHandle): Promise<ShoppingPeriod> {
    if (startedPeriod.current && selectedId.current === startedPeriod.current.id) return Promise.resolve(startedPeriod.current);
    if (pendingCreate.current) return pendingCreate.current;
    const requestId = blankRequestId.current ?? crypto.randomUUID();
    blankRequestId.current = requestId;
    const promise: Promise<ShoppingPeriod> = createShoppingPeriod(draft ?? initialDraft(), requestId).then((saved) => {
      assertCurrent(account);
      blankRequestId.current = null;
      startedPeriod.current = saved;
      selectedId.current = saved.id; hasSelection.current = true;
      setPeriods((current) => [saved, ...current.filter((row) => row.id !== saved.id)]);
      setSnapshot({ period: saved, lines: [], readComplete: true });
      return saved;
    }).finally(() => { if (pendingCreate.current === promise) pendingCreate.current = null; });
    pendingCreate.current = promise;
    return promise;
  }

  function startList(account: AccountHandle): Promise<ShoppingPeriod> { return createBlankPeriod(account); }
  async function saveBlankList() {
    if (!draft || snapshot.period || blankBusy) return;
    const account = accountHandle();
    const saveSerial = ++blankSaveSerial.current;
    setError(null);
    setBlankBusy(true);
    try {
      const saved = await createBlankPeriod(account);
      try { await refresh(account, saved.id); }
      catch {
        assertCurrent(account);
        setError("List saved. Its latest contents could not reload yet. Use Retry to refresh.");
      }
    } finally { if (saveSerial === blankSaveSerial.current) setBlankBusy(false); }
  }

  async function openList(account: AccountHandle, id: string | null) {
    selectionGen.current += 1;
    await refresh(account, id).catch((cause) => {
      if (currentAccountOrNull()?.epoch === account.epoch)
        setError(cause instanceof Error ? cause.message : "Could not open this list.");
    });
  }

  async function createList(title: string | null, dates: { startDate: string; endDate: string }) {
    const account = accountHandle();
    const fresh = initialDraft();
    const base = draft ?? fresh;
    const usable = draftProblem({ ...base, ...dates }) === null;
    const carriedMealPeople = usable ? normalizeMealPeople(base.mealPeople) : undefined;
    const { mealPeople: _droppedMealPeople, ...baseRest } = base;
    const next = {
      ...baseRest, ...dates, title, lockMode: "none" as const,
      people: usable ? base.people : fresh.people, mealCoverage: usable ? base.mealCoverage : fresh.mealCoverage,
      ...(carriedMealPeople ? { mealPeople: carriedMealPeople } : {}),
    };
    const key = JSON.stringify([title, dates.startDate, dates.endDate]);
    const requestId = createRequest.current?.key === key ? createRequest.current.id : crypto.randomUUID();
    createRequest.current = { key, id: requestId };
    const saved = await createShoppingPeriod(next, requestId);
    assertCurrent(account);
    createRequest.current = null;
    setPeriods((current) => [saved, ...current.filter((row) => row.id !== saved.id)]);
    await openList(account, saved.id);
  }

  function applyPeriodUpdate(saved: ShoppingPeriod) {
    savedPeriods.current.set(saved.id, saved);
    setPeriods((current) => current.map((item) => item.id === saved.id ? saved : item));
    setSnapshot((current) => current.period?.id === saved.id ? { ...current, period: saved } : current);
    if (selectedId.current === saved.id) {
      setDraft((current) => current ? {
        ...current,
        title: saved.title ?? null,
        currency: saved.currency,
        priceMode: saved.priceMode,
        budgetAmount: saved.budgetAmount,
      } : current);
    }
  }

  async function renameList(id: string, title: string | null) {
    const account = accountHandle();
    const row = periods.find((item) => item.id === id);
    if (!row) throw new Error("That list is gone. Refresh your lists.");
    const saved = await renameShoppingPeriod(id, title, row.revision, crypto.randomUUID())
      .catch((cause) => recoverStaleEdit(account, cause));
    assertCurrent(account);
    applyPeriodUpdate(saved);
  }

  async function setCurrency(currency: string) {
    const account = accountHandle();
    const row = snapshot.period;
    if (!row) throw new Error("Open a list first.");
    const saved = await setShoppingPeriodCurrency(row.id, currency, row.revision, crypto.randomUUID())
      .catch((cause) => recoverStaleEdit(account, cause));
    assertCurrent(account);
    applyPeriodUpdate(saved);
  }

  async function setPriceMode(priceMode: PriceMode) {
    const account = accountHandle();
    const row = snapshot.period;
    if (!row) throw new Error("Open a list first.");
    const saved = await setShoppingPeriodPriceMode(row.id, priceMode, row.revision, crypto.randomUUID())
      .catch((cause) => recoverStaleEdit(account, cause));
    assertCurrent(account);
    applyPeriodUpdate(saved);
  }

  async function setBudget(budgetAmount: number | null) {
    const account = accountHandle();
    const row = snapshot.period;
    if (!row) throw new Error("Open a list first.");
    const saved = await setShoppingPeriodBudget(row.id, budgetAmount, row.revision, crypto.randomUUID())
      .catch((cause) => recoverStaleEdit(account, cause));
    assertCurrent(account);
    applyPeriodUpdate(saved);
  }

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
      hasSelection.current = false;
      startedPeriod.current = null;
      void openList(account, currentShoppingPeriod(rest, initialDraft().startDate)?.id ?? cycleOrder(rest)[0]?.id ?? null);
    }
    listFeedback.notify({
      tone: "success",
      message: `${listName(row)} deleted.`,
      action: {
        label: "Undo",
        action: () => {
          const hold = held.current.get(id);
          if (!hold) { setError(`${listName(row)} was already deleted.`); return; }
          clearTimeout(hold.timer);
          held.current.delete(id);
          forgetPendingDelete(account.userId, id);
          if (currentAccountOrNull()?.epoch !== account.epoch) return;
          if (wasOpen) void openList(account, id);
          else void refresh(account).catch(() => setPeriods((current) => cycleOrder([row, ...current.filter((item) => item.id !== id)])));
        },
      },
    });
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
          if (gen !== selectionGen.current) {
            window.dispatchEvent(new Event("recipe-plan-accepted"));
            void refresh(account).catch(() => undefined);
            return;
          }
          selectedId.current = accepted.period?.id ?? null; hasSelection.current = true;
          setSnapshot(accepted);
          window.dispatchEvent(new Event("recipe-plan-accepted"));
          try { await refresh(account, accepted.period?.id ?? null); }
          catch { assertCurrent(account); setError("Plan accepted. The latest shopping list could not refresh yet."); }
        },
      };
    },
    patchLine: async (line: ShoppingLine, patch: ShoppingLinePatch) => {
      const account = accountHandle();
      const saved = await patchShoppingLine(line, patch).catch((cause) => recoverStaleEdit(account, cause));
      assertCurrent(account);
      setSnapshot((current) => current.period?.id === line.periodId
        ? { ...current, lines: current.lines.map((row) => row.id === saved.id ? saved : row) } : current);
      try { await update(); }
      catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Item saved. The latest shopping list could not refresh yet."); }
      return saved;
    },
    setStoreForLines: async (lines: ShoppingLine[], placeId: string): Promise<ShoppingLine[]> => {
      const account = accountHandle();
      const results = await Promise.allSettled(lines.map((line) => patchShoppingLine(line, { storePlaceId: placeId })));
      assertCurrent(account);
      const savedById = new Map<string, ShoppingLine>();
      const failed: ShoppingLine[] = [];
      lines.forEach((line, index) => {
        const result = results[index];
        if (result.status === "fulfilled") savedById.set(result.value.id, result.value);
        else failed.push(line);
      });
      if (savedById.size) {
        setSnapshot((current) => ({ ...current, lines: current.lines.map((row) => savedById.get(row.id) ?? row) }));
      }
      try { await update(); }
      catch { if (savedById.size && currentAccountOrNull()?.epoch === account.epoch) setError("Store saved. The latest shopping list could not refresh yet."); }
      return failed;
    },
    patchWindow: async (window, patch) => {
      const account = accountHandle();
      const saved = await patchShoppingPurchaseWindow(window, patch).catch((cause) => recoverStaleEdit(account, cause));
      assertCurrent(account);
      setSnapshot((current) => current.period?.id === window.periodId
        ? { ...current, purchaseWindows: (current.purchaseWindows ?? []).map((row) => row.id === saved.id ? saved : row) } : current);
      try { await update(); }
      catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Week item saved. The latest shopping list could not refresh yet."); }
    },
    confirmPantry: async (line: ShoppingLine, grams: number) => {
      const account = accountHandle();
      const saved = await confirmPantryForLine(line, grams).catch((cause) => recoverStaleEdit(account, cause));
      assertCurrent(account);
      setPantry((current) => [...current.filter((row) => row.id !== saved.id), saved]);
      try { await update(); }
      catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Stock saved. The latest shopping list could not refresh yet."); }
    },
    addItems: async (names: string[]) => {
      const account = accountHandle();
      const gen = selectionGen.current;
      const period = snapshot.period ?? await startList(account);
      const seen = new Map<string, number>();
      const keys = names.map((name) => {
        const n = (seen.get(name) ?? 0) + 1;
        seen.set(name, n);
        return `${period.id}:${n}:${name}`;
      });
      const results = await Promise.allSettled(names.map((name, index) => {
        const id = itemRequests.current.get(keys[index]) ?? crypto.randomUUID();
        itemRequests.current.set(keys[index], id);
        return addManualShoppingLine(period.id, name, id);
      }));
      assertCurrent(account);
      results.forEach((result, index) => { if (result.status === "fulfilled") itemRequests.current.delete(keys[index]); });
      const saved = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
      setSnapshot((current) => current.period?.id === period.id ? { ...current, lines: [
        ...current.lines.filter((row) => !saved.some((line) => line.id === row.id)), ...saved] } : current);
      if (gen === selectionGen.current) {
        try { await refresh(account, period.id); }
        catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Items added. The latest shopping list could not refresh yet."); }
      }
      const failed = results.length - saved.length;
      if (failed) throw new Error(failed === results.length ? "Those items did not save. Try again."
        : `${failed} of ${results.length} items did not save. Try again.`);
    },
    removeLine: async (line: ShoppingLine) => {
      const account = accountHandle();
      await deleteShoppingLine(line).catch((cause) => recoverStaleEdit(account, cause));
      assertCurrent(account);
      setSnapshot((current) => ({ ...current, lines: current.lines.filter((row) => row.id !== line.id) }));
      try { await update(); }
      catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Item removed. The latest shopping list could not refresh yet."); }
    },
    removeLines: async (lines: ShoppingLine[]): Promise<ShoppingLine[]> => {
      const account = accountHandle();
      const results = await Promise.allSettled(lines.map((line) => deleteShoppingLine(line)));
      assertCurrent(account);
      const failed = lines.filter((_, index) => results[index].status === "rejected");
      const gone = new Set(lines.filter((_, index) => results[index].status === "fulfilled").map((line) => line.id));
      if (gone.size) setSnapshot((current) => ({ ...current, lines: current.lines.filter((row) => !gone.has(row.id)) }));
      try { await update(); }
      catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Items removed. The latest shopping list could not refresh yet."); }
      return failed;
    },
    removePantry: async (item: PantryItem) => {
      const account = accountHandle();
      await removePantryItem(item).catch((cause) => recoverStaleEdit(account, cause));
      assertCurrent(account);
      setPantry((current) => current.filter((row) => row.id !== item.id));
      try { await update(); }
      catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Removed. The latest shopping list could not refresh yet."); }
    },
    reconfirmPantry: async (item: PantryItem) => {
      const account = accountHandle();
      const saved = await reconfirmPantryItem(item).catch((cause) => recoverStaleEdit(account, cause));
      assertCurrent(account);
      setPantry((current) => current.map((row) => row.id === saved.id ? saved : row));
      setInvalidateRevision((value) => value + 1);
      try { await update(); }
      catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Stock confirmed. The latest shopping list could not refresh yet."); }
    },
    updatePantry: async (item: PantryItem, grams: number | null) => {
      const account = accountHandle();
      const saved = await updatePantryGrams(item, grams)
        .catch((cause) => recoverStaleEdit(account, cause, "Changed on another device. The latest amount loaded; try again."));
      assertCurrent(account);
      setPantry((current) => current.map((row) => row.id === saved.id ? saved : row));
      setInvalidateRevision((value) => value + 1);
      try { await update(); }
      catch { if (currentAccountOrNull()?.epoch === account.epoch) setError("Amount saved. The latest pantry could not refresh yet."); }
    },
    refresh: update,
  };

  const purchaseWindows = snapshot.purchaseWindows ?? [];
  const windowedMonthly = snapshot.period !== null && purchaseWindows.length > 0
    && Date.parse(`${snapshot.period.endDate}T12:00:00Z`) - Date.parse(`${snapshot.period.startDate}T12:00:00Z`) >= 27 * 86_400_000;
  const todayDate = localToday();
  const checkedCount = snapshot.lines.filter((line) => windowedMonthly && line.origin === "plan"
    ? (currentWindowChecked(line.id, purchaseWindows, todayDate) ?? line.checked) : line.checked).length;

  if (!owner || status === "loading") return <p role="status">Loading shopping…</p>;
  if (status === "error") return <Notice tone="error" title={error ?? undefined} action={{ label: "Retry", onClick: () => {
    setStatus("loading"); void refresh(accountHandle()).catch((cause) => {
      setStatus("error"); setError(cause instanceof Error ? cause.message : "Shopping could not load.");
    });
  } }} />;

  return <div className="flex flex-col gap-4">
    <h2 className="sr-only">Shopping</h2>
    {error && <Notice tone="error" title={error} action={{ label: "Retry", onClick: () => {
      void update().catch((cause) => setError(cause instanceof Error ? cause.message : "Shopping could not refresh."));
    } }} />}
    {snapshot.period && snapshot.readComplete === false && <Notice tone="error"
      title="Part of this list didn't load. Ticks still save." action={{ label: "Retry", onClick: () => {
        void update().catch((cause) => setError(cause instanceof Error ? cause.message : "Shopping could not refresh."));
      } }} />}
    <ShoppingView key={`${owner.epoch}:${viewKey}`} heading={false}
      period={snapshot.period} lines={snapshot.lines}
      pantry={pantry} purchaseWindows={snapshot.purchaseWindows ?? []}
      initialDraft={draft ?? initialDraft()} actions={actions}
      extras={{
        prices: extras.prices, overrides: extras.overrides, readComplete: snapshot.readComplete === true,
        retryPrices: extras.retryPrices, moveSection: extras.moveSection, recordQuote: extras.recordQuote,
        removeQuote: extras.removeQuote, setCurrency, setPriceMode, setBudget,
        stores: extras.stores, editStore: extras.editStore,
      }}
      storeNotes={storeNotes} onStoreNotesChange={(value) => {
        setStoreNotes(value); rememberStores(owner.userId, value);
      }}
      onDraftChange={(next) => { setDraft(next); blankRequestId.current = null;
        if (next.locale !== draft?.locale) rememberLocation(owner.userId, next.locale); }}
      invalidateRevision={invalidateRevision}
      onPantryPhoto={(items) => {
        setPantry((current) => [...current.filter((row) => !items.some((item) => item.id === row.id)), ...items]);
        setInvalidateRevision((value) => value + 1);
      }}
      switcher={<SavedListSwitcher period={snapshot.period} count={periods.length}
        itemCount={snapshot.lines.length} checkedCount={checkedCount}
        onOpenLists={() => setListsOpen(true)}
        hasNewer={stepList(periods, snapshot.period?.id ?? null, -1) !== null && snapshot.period !== null}
        hasOlder={stepList(periods, snapshot.period?.id ?? null, 1) !== null}
        onStep={(step) => {
          const next = stepList(periods, snapshot.period?.id ?? null, step);
          if (next) void openList(owner, next.id);
        }} />}
      planNotice={<><RuleReviewCard /><ShoppingFocusToggle /></>}
      emptyList={<div className="flex flex-col items-start gap-2">
        <Notice tone="neutral" title={<>{periods.length === 0 ? "No saved lists yet. " : ""}Add something with the box above,
          or pick from your foods. To plan meals, open the Plan tab.</>} />
        <BlankListFeedback key={owner.epoch} enabled={!snapshot.period} busy={blankBusy}
          problem={draft ? draftProblem(draft, { needMeals: false }) : null}
          disabled={blankBusy || !draft || draftProblem(draft, { needMeals: false }) !== null}
          onSave={saveBlankList} />
      </div>} />
    {listsOpen && <SavedListsSheet periods={periods} currentId={snapshot.period?.id ?? null}
      today={initialDraft().startDate} onClose={() => setListsOpen(false)}
      onOpen={(id) => void openList(owner, id)} onCreate={createList} onRename={renameList}
      onDelete={deleteList} />}
    <ActionFeedbackToast notice={listFeedback.notice} onDismiss={listFeedback.dismiss} />
  </div>;
}
