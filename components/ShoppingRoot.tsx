"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import SavedListSwitcher from "@/components/shopping/SavedListSwitcher";
import SavedListsSheet from "@/components/shopping/SavedListsSheet";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Notice from "@/components/ui/Notice";
import ShoppingView, { type ShoppingPreviewInput, type ShoppingViewActions } from "@/components/ShoppingView";
import RuleReviewCard from "@/components/RuleReviewCard";
import ShoppingFocusToggle from "@/components/ShoppingFocusToggle";
import { draftProblem, type ShoppingDraft } from "@/components/ShoppingControls";
import type { ShoppingPreviewData } from "@/components/ShoppingPreview";
import type { ShoppingLinePatch } from "@/components/ShoppingLineCard";
import { BlankListFeedback, draftFromPeriod, initialDraft, rebaseDraft, snapshotFingerprint } from "@/components/shopping/root-helpers";
import { useShoppingExtras } from "@/components/shopping/useShoppingExtras";
import { AccountChanged, AccountNotBound, accountHandle, assertCurrent, currentAccountOrNull, onAccountGone, onAccountReady,
  type AccountHandle } from "@/lib/device/account";
import { acceptShopping, addManualShoppingLine, confirmPantryForLine, createShoppingPeriod, deleteShoppingLine, getShoppingPeriod,
  listPantry, listShoppingPeriods, patchShoppingLine, patchShoppingPurchaseWindow, previewShopping, reconfirmPantryItem,
  removePantryItem, ShoppingRequestFailed, ShoppingStaleRevision, updatePantryGrams,
  type ShoppingSnapshot } from "@/lib/shopping-client";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { normalizeMealPeople } from "@/lib/shopping/diners";
import { currentWindowChecked, localToday } from "@/lib/shopping/labels";
import { deleteShoppingPeriod, renameShoppingPeriod, setShoppingPeriodBudget, setShoppingPeriodCurrency,
  setShoppingPeriodPriceMode } from "@/lib/shopping/list-client";
import { cycleOrder, listName, stepList } from "@/lib/shopping/saved-lists";
import type { PantryItem, PriceMode, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";

const DELETE_HOLD_MS = 6_000, LIST_PAGE = 52, DELETE_HOLD_MARGIN_MS = 4_000;
const PENDING_DELETE_MAX_MS = 7 * 86_400_000;
const EMPTY_SNAPSHOT: ShoppingSnapshot = { period: null, lines: [] };
const SHOPPING_LIST_SAVED_EVENT = "shopping-list-saved";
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
const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const sameEpoch = (a: AccountHandle) => currentAccountOrNull()?.epoch === a.epoch;
const stale = (what: string) => `${what}. The latest shopping list could not refresh yet.`;
const replaceById = <T extends IdRow>(rows: T[], row: T) => rows.map((r) => (r.id === row.id ? row : r));
const upsertById = <T extends IdRow>(rows: T[], row: T) => [row, ...rows.filter((r) => r.id !== row.id)];
const withoutId = <T extends IdRow>(rows: T[], id: string) => rows.filter((r) => r.id !== id);
/** The row is already gone on the server. An account without Shopping also gets a 404, and that is not the same. */
const goneRow = (c: unknown) => c instanceof ShoppingRequestFailed && c.status === 404 && c.message !== SHOPPING_COMING_SOON;
const deleteLine = (line: ShoppingLine) => deleteShoppingLine(line).catch((c) => { if (!goneRow(c)) throw c; });
const freshRefs = () => ({
  selectedId: null as string | null, hasSelection: false,
  // The list being opened, until it is on screen. A refresh that starts meanwhile must not go back to the old one.
  opening: undefined as string | null | undefined, blankRequestId: null as string | null,
  createRequest: null as { key: string; id: string } | null, pendingCreate: null as Promise<ShoppingPeriod> | null,
  startedPeriod: null as ShoppingPeriod | null, itemRequests: new Map<string, string>(),
  savedPeriods: new Map<string, ShoppingPeriod>(), fingerprint: null as string | null,
  loaded: null as ShoppingDraft | null, // The plan settings as the server last gave them.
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
  const serials = useRef({ refresh: 0, selection: 0, newView: 0, blankSave: 0 });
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
    serials.current.refresh += 1; serials.current.blankSave += 1; serials.current.selection += 1;
    s.current = freshRefs();
  }, []);
  const refresh = useCallback(async (account: AccountHandle, chooseId?: string | null) => {
    const serial = ++serials.current.refresh;
    const isFresh = () => serial === serials.current.refresh;
    if (chooseId !== undefined) s.current.opening = chooseId;
    const wanted = s.current.opening;
    try {
      const seed = { ...initialDraft(), locale: readStorage(keyOf("location", account.userId)) };
      const [rows, stock] = await Promise.all([listShoppingPeriods(), listPantry()]);
      if (!isFresh()) return;
      const pending = new Set(readPendingDeletes(account.userId).map((row) => row.id));
      const keep = (row: ShoppingPeriod) => !held.current.has(row.id) && !pending.has(row.id);
      const refs = s.current;
      let live = rows.filter(keep);
      if (wanted === undefined && !refs.hasSelection && rows.length >= LIST_PAGE
        && !currentShoppingPeriod(live, seed.startDate)) {
        const covering = await listShoppingPeriods(seed.startDate, seed.startDate).catch(() => []);
        if (!isFresh()) return;
        live = [...live, ...covering.filter((r) => keep(r) && !live.some((item) => item.id === r.id))];
      }
      const targetId = wanted === null ? null : (wanted ?? refs.selectedId);
      let period = targetId ? live.find((row) => row.id === targetId) ?? null
        : wanted === undefined && !refs.hasSelection
          ? currentShoppingPeriod(live, seed.startDate) ?? cycleOrder(live)[0] ?? null : null;
      let next: ShoppingSnapshot = EMPTY_SNAPSHOT;
      if (period) next = await getShoppingPeriod(period.id);
      else if (targetId && !held.current.has(targetId) && !pending.has(targetId)) {
        const direct = await getShoppingPeriod(targetId).catch((cause) => {
          if (cause instanceof ShoppingRequestFailed && cause.status === 404) return null;
          throw cause;
        });
        if (!isFresh()) return;
        if (direct?.period) {
          period = direct.period; next = direct;
          if (!live.some((item) => item.id === direct.period!.id)) live = [...live, direct.period];
        }
      }
      if (!next.period && wanted) {
        throw new Error("That saved list is no longer available. Refresh and choose another.");
      }
      if (!isFresh()) return;
      assertCurrent(account);
      live = live.map(newest);
      if (next.period) next = { ...next, period: newest(next.period) };
      const changed = refs.selectedId !== (next.period?.id ?? null);
      if (changed) setViewKey(next.period?.id ?? `new:${++serials.current.newView}`);
      const nextFingerprint = snapshotFingerprint(next, stock);
      if (refs.fingerprint !== nextFingerprint) setInvalidateRevision((v) => v + 1);
      refs.fingerprint = nextFingerprint; refs.selectedId = next.period?.id ?? null; refs.hasSelection = true;
      refs.opening = undefined;
      if (next.period) {
        const listed = new Set(next.lines.map((line) => line.name));
        for (const key of refs.itemRequests.keys()) {
          const [periodId, , ...name] = key.split(":");
          if (periodId === next.period.id && listed.has(name.join(":"))) refs.itemRequests.delete(key);
        }
      }
      setPeriods(live); setSnapshot(next); setPantry(stock);
      const read = refs.loaded, incoming = next.period ? draftFromPeriod(next.period) : seed; refs.loaded = incoming;
      setDraft((cur) => (changed || !cur || !read ? incoming : rebaseDraft(cur, read, incoming)));
      setStatus("ready"); setError(null);
    } catch (cause) { if (isFresh()) { s.current.opening = undefined; throw cause; } }
  }, [newest]);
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
    const resetView = (nextOwner: AccountHandle | null, notes: string) => {
      resetRefs();
      setOwner(nextOwner); setSnapshot(EMPTY_SNAPSHOT); setPeriods([]); setPantry([]);
      setViewKey("new"); setStoreNotes(notes); setDraft(null); setBlankBusy(false); setStatus("loading");
    };
    const ready = onAccountReady((account) => {
      flushDeletes(account);
      resetView(account, readStorage(keyOf("stores", account.userId)) ?? "");
      void refresh(account).catch((cause) => {
        if (sameEpoch(account)) { setStatus("error"); setError(errText(cause, "Shopping could not load.")); }
      });
    });
    const gone = onAccountGone(() => {
      for (const { timer } of held.current.values()) clearTimeout(timer);
      held.current.clear(); resetView(null, ""); setError(null);
    });
    return () => { ready(); gone(); };
  }, [refresh, flushDeletes, resetRefs]);
  useEffect(() => {
    const runRefresh = (account: AccountHandle, id: string | undefined, msg: string) =>
      void refresh(account, id).catch((cause) => { if (sameEpoch(account)) setError(errText(cause, msg)); });
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      const account = currentAccountOrNull();
      if (!account) return;
      flushDeletes(account); runRefresh(account, undefined, "Shopping could not refresh.");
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
  const setLines = (fn: (cur: ShoppingLine[]) => ShoppingLine[], periodId?: string) =>
    setSnapshot((cur) => (!periodId || cur.period?.id === periodId ? { ...cur, lines: fn(cur.lines) } : cur));
  const bumpPantry = (fn: (cur: PantryItem[]) => PantryItem[]) => { setPantry(fn); setInvalidateRevision((v) => v + 1); };
  const updatePantryRow = (saved: PantryItem) => bumpPantry((cur) => replaceById(cur, saved));
  async function recoverStaleEdit(account: AccountHandle, cause: unknown, message?: string): Promise<never> {
    if (!(cause instanceof ShoppingStaleRevision) && !goneRow(cause)) throw cause;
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
    try { await update(); } catch { if (sameEpoch(account)) setError(refreshError); }
    return saved;
  }
  async function runLineBatch<T>(
    lines: ShoppingLine[], run: (line: ShoppingLine) => Promise<T>,
    apply: (ok: T[], cur: ShoppingLine[]) => ShoppingLine[], what: string,
  ): Promise<ShoppingLine[]> {
    const account = accountHandle();
    const results = await Promise.allSettled(lines.map(run));
    assertCurrent(account);
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (ok.length) setLines((cur) => apply(ok, cur));
    try { await update(); } catch { if (ok.length && sameEpoch(account)) setError(stale(what)); }
    return lines.filter((_, i) => results[i].status === "rejected");
  }
  function createBlankPeriod(account: AccountHandle): Promise<ShoppingPeriod> {
    const refs = s.current;
    if (refs.startedPeriod && refs.selectedId === refs.startedPeriod.id) return Promise.resolve(refs.startedPeriod);
    if (refs.pendingCreate) return refs.pendingCreate;
    const requestId = refs.blankRequestId ?? crypto.randomUUID();
    refs.blankRequestId = requestId;
    const promise: Promise<ShoppingPeriod> = createShoppingPeriod(draft ?? initialDraft(), requestId).then((saved) => {
      assertCurrent(account);
      refs.blankRequestId = null; refs.startedPeriod = saved; refs.selectedId = saved.id; refs.hasSelection = true; refs.loaded = draftFromPeriod(saved);
      setPeriods((cur) => upsertById(cur, saved));
      setSnapshot({ period: saved, lines: [], readComplete: true });
      return saved;
    }).finally(() => { if (refs.pendingCreate === promise) refs.pendingCreate = null; });
    refs.pendingCreate = promise;
    return promise;
  }
  async function saveBlankList() {
    if (!draft || snapshot.period || blankBusy) return;
    const account = accountHandle(), saveSerial = ++serials.current.blankSave;
    setError(null); setBlankBusy(true);
    try {
      const saved = await createBlankPeriod(account);
      try { await refresh(account, saved.id); }
      catch { assertCurrent(account); setError("List saved. Its latest contents could not reload yet. Use Retry to refresh."); }
    } finally { if (saveSerial === serials.current.blankSave) setBlankBusy(false); }
  }
  async function openList(account: AccountHandle, id: string | null) {
    serials.current.selection += 1;
    await refresh(account, id).catch((cause) => {
      if (sameEpoch(account)) setError(errText(cause, "Could not open this list."));
    });
  }
  async function createList(title: string | null, dates: { startDate: string; endDate: string }) {
    const account = accountHandle(), fresh = initialDraft(), base = draft ?? fresh;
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
    assertCurrent(account); s.current.createRequest = null;
    setPeriods((cur) => upsertById(cur, saved));
    await openList(account, saved.id);
  }
  async function patchPeriod(row: ShoppingPeriod | undefined, missing: string, key: keyof ShoppingDraft, run: (r: ShoppingPeriod) => Promise<ShoppingPeriod>) {
    const account = accountHandle();
    if (!row) throw new Error(missing);
    const saved = await run(row).catch((cause) => recoverStaleEdit(account, cause));
    assertCurrent(account); s.current.savedPeriods.set(saved.id, saved);
    setPeriods((cur) => replaceById(cur, saved));
    setSnapshot((cur) => (cur.period?.id === saved.id ? { ...cur, period: saved } : cur));
    if (s.current.selectedId === saved.id) {
      const read = s.current.loaded, now = draftFromPeriod(saved); s.current.loaded = now;
      // What this save changed, and the saved setting itself also when the list already had that value.
      setDraft((cur) => (cur ? { ...rebaseDraft(now, read ?? cur, cur), [key]: now[key] } : cur));
    }
  }
  const patchCurrent = (key: keyof ShoppingDraft, run: (r: ShoppingPeriod) => Promise<ShoppingPeriod>) =>
    patchPeriod(snapshot.period ?? undefined, "Open a list first.", key, run);
  const renameList = (id: string, title: string | null) =>
    patchPeriod(periods.find((r) => r.id === id), "That list is gone. Refresh your lists.", "title",
      (r) => renameShoppingPeriod(id, title, r.revision, crypto.randomUUID()));
  const setCurrency = (v: string) => patchCurrent("currency", (r) => setShoppingPeriodCurrency(r.id, v, r.revision, crypto.randomUUID()));
  const setPriceMode = (v: PriceMode) => patchCurrent("priceMode", (r) => setShoppingPeriodPriceMode(r.id, v, r.revision, crypto.randomUUID()));
  const setBudget = (v: number | null) => patchCurrent("budgetAmount", (r) => setShoppingPeriodBudget(r.id, v, r.revision, crypto.randomUUID()));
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
    if (wasOpen) {
      s.current.hasSelection = false; s.current.startedPeriod = null;
      void openList(account, currentShoppingPeriod(rest, initialDraft().startDate)?.id ?? cycleOrder(rest)[0]?.id ?? null);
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

  const actions: ShoppingViewActions = {
    preview: async (input: ShoppingPreviewInput): Promise<ShoppingPreviewData> => {
      const account = accountHandle(), proof = await previewShopping(input, snapshot.period);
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
          const gen = serials.current.selection, accepted = await acceptShopping(proof.previewId, requestId);
          assertCurrent(account); window.dispatchEvent(new Event("recipe-plan-accepted"));
          if (gen !== serials.current.selection) { void refresh(account).catch(() => undefined); return; }
          s.current.selectedId = accepted.period?.id ?? null; s.current.hasSelection = true;
          setSnapshot(accepted); if (accepted.period) s.current.loaded = draftFromPeriod(accepted.period);
          try { await refresh(account, accepted.period?.id ?? null); }
          catch { assertCurrent(account); setError(stale("Plan accepted")); }
        },
      };
    },
    patchLine: (line: ShoppingLine, patch: ShoppingLinePatch) => runMutation(
      () => patchShoppingLine(line, patch), (saved) => setLines((cur) => replaceById(cur, saved), line.periodId), stale("Item saved")),
    setStoreForLines: (lines: ShoppingLine[], placeId: string) => runLineBatch(
      lines, (line) => patchShoppingLine(line, { storePlaceId: placeId }),
      (ok, cur) => { const byId = new Map(ok.map((r) => [r.id, r])); return cur.map((r) => byId.get(r.id) ?? r); }, "Store saved"),
    patchWindow: async (win, patch) => {
      await runMutation(() => patchShoppingPurchaseWindow(win, patch), (saved) => setSnapshot((cur) =>
        cur.period?.id === win.periodId ? { ...cur, purchaseWindows: replaceById(cur.purchaseWindows ?? [], saved) } : cur),
      stale("Week item saved"));
    },
    confirmPantry: async (line: ShoppingLine, grams: number) => {
      await runMutation(() => confirmPantryForLine(line, grams, pantry),
        (saved) => setPantry((cur) => [...withoutId(cur, saved.id), saved]), stale("Stock saved"),
        "The pantry amount changed elsewhere. Check it and try again.");
    },
    addItems: async (names: string[]) => {
      const account = accountHandle(), gen = serials.current.selection;
      const period = snapshot.period ?? await createBlankPeriod(account);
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
        try { await refresh(account, period.id); } catch { if (sameEpoch(account)) setError(stale("Items added")); }
      }
      const failed = results.length - saved.length;
      if (failed) throw new Error(failed === results.length ? "Those items did not save. Try again." : `${failed} of ${results.length} items did not save. Try again.`);
    },
    removeLine: async (line: ShoppingLine) => {
      await runMutation(() => deleteLine(line), () => setLines((cur) => withoutId(cur, line.id)), stale("Item removed"));
    },
    removeLines: (lines: ShoppingLine[]) => runLineBatch(
      lines, (line) => deleteLine(line).then(() => line.id),
      (ok, cur) => { const gone = new Set(ok); return cur.filter((r) => !gone.has(r.id)); }, "Items removed"),
    removePantry: async (item: PantryItem) => {
      await runMutation(() => removePantryItem(item), () => setPantry((cur) => withoutId(cur, item.id)), stale("Removed"));
    },
    reconfirmPantry: async (item: PantryItem) => {
      await runMutation(() => reconfirmPantryItem(item), updatePantryRow, stale("Stock confirmed"));
    },
    updatePantry: async (item: PantryItem, grams: number | null) => {
      await runMutation(() => updatePantryGrams(item, grams), updatePantryRow,
        "Amount saved. The latest pantry could not refresh yet.", "Changed on another device. The latest amount loaded; try again.");
    },
    refresh: update,
  };

  const retryAction = { label: "Retry", onClick: () => { void update().catch((c) => setError(errText(c, "Shopping could not refresh."))); } };
  const purchaseWindows = snapshot.purchaseWindows ?? [];
  const windowedMonthly = snapshot.period !== null && purchaseWindows.length > 0
    && Date.parse(`${snapshot.period.endDate}T12:00:00Z`) - Date.parse(`${snapshot.period.startDate}T12:00:00Z`) >= 27 * 86_400_000;
  const todayDate = localToday();
  const checkedCount = snapshot.lines.filter((line) => windowedMonthly && line.origin === "plan"
    ? (currentWindowChecked(line.id, purchaseWindows, todayDate) ?? line.checked) : line.checked).length;
  if (!owner || status === "loading") return <p role="status">Loading shopping…</p>;
  if (status === "error") {
    return <Notice tone="error" title={error ?? undefined} action={{ label: "Retry", onClick: () => {
      setStatus("loading");
      void refresh(accountHandle()).catch((c) => { setStatus("error"); setError(errText(c, "Shopping could not load.")); });
    } }} />;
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
        storeNotes={storeNotes}
        onStoreNotesChange={(v) => { setStoreNotes(v); writeStorage(keyOf("stores", owner.userId), v || null); }}
        onDraftChange={(next) => {
          setDraft(next); s.current.blankRequestId = null;
          if (next.locale !== draft?.locale) writeStorage(keyOf("location", owner.userId), next.locale);
        }}
        invalidateRevision={invalidateRevision}
        onPantryPhoto={(items) => bumpPantry((cur) => [...cur.filter((r) => !items.some((i) => i.id === r.id)), ...items])}
        switcher={<SavedListSwitcher period={snapshot.period} count={periods.length} itemCount={snapshot.lines.length}
          checkedCount={checkedCount} onOpenLists={() => setListsOpen(true)}
          hasNewer={stepList(periods, snapshot.period?.id ?? null, -1) !== null && snapshot.period !== null}
          hasOlder={stepList(periods, snapshot.period?.id ?? null, 1) !== null}
          onStep={(step) => { const n = stepList(periods, snapshot.period?.id ?? null, step); if (n) void openList(owner, n.id); }} />}
        planNotice={<><RuleReviewCard /><ShoppingFocusToggle /></>}
        emptyList={<div className="flex flex-col items-start gap-2">
          <Notice tone="neutral" title={<>{periods.length === 0 ? "No saved lists yet. " : ""}Add something with the box above, or pick from your foods. To plan meals, open the Plan tab.</>} />
          <BlankListFeedback key={owner.epoch} enabled={!snapshot.period} busy={blankBusy}
            problem={draft ? draftProblem(draft, { needMeals: false }) : null}
            disabled={blankBusy || !draft || draftProblem(draft, { needMeals: false }) !== null} onSave={saveBlankList} />
        </div>} />
      {listsOpen && <SavedListsSheet periods={periods} currentId={snapshot.period?.id ?? null}
        today={initialDraft().startDate} onClose={() => setListsOpen(false)} onOpen={(id) => void openList(owner, id)}
        onCreate={createList} onRename={renameList} onDelete={deleteList} />}
      <ActionFeedbackToast notice={listFeedback.notice} onDismiss={listFeedback.dismiss} />
    </div>
  );
}
