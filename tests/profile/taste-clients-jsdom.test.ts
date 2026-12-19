// @vitest-environment jsdom
/** JSDOM client tests: taste confirm/undo, dislike remove/undo, onboarding events queue, and W5 UI clients. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unbindAccount, type AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { COUNTRY_CODES, countryFromValue, countryName, countryOptions, countryValue, NO_COUNTRY } from "@/lib/profile/countries";
import { savePlaceSetting } from "@/lib/profile/cuisines-client";
import { PROFILE_PILOT_PATH, readProfilePilot } from "@/lib/profile/profile-pilot-client";
import { loadStore } from "@/lib/store";
import { settingsProfileToRow } from "@/lib/sync/user-settings";
import type { Settings } from "@/lib/types";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { ACTION_ID, jsonFetch, UUID_RE } from "./_helpers";

const { applyServerUserSettings, flushOutboxNow } = vi.hoisted(() => ({
  applyServerUserSettings: vi.fn(async () => true), flushOutboxNow: vi.fn(async () => true),
}));
vi.mock("@/lib/sync/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/sync/client")>()), applyServerUserSettings, flushOutboxNow,
}));
const { confirmTasteChips, newTasteActionId, undoTasteChips } = await import("@/lib/profile/taste-confirm-client");
const { removeTasteDislike, undoRemoveTasteDislike, newTasteDislikeActionId } =
  await import("@/lib/profile/taste-dislike-remove-client");
const { queueOnboardingEvent, flushOnboardingEvents, queuedOnboardingEvents, clearOnboardingEventQueue } =
  await import("@/lib/profile/onboarding-events-client");

const CONFIRM_REQ = { actionId: ACTION_ID, source: "settings" as const, dislikes: ["t:soft" as const], cuisines: [] };
const KEY = "t:soft" as const;
const EMPTY_ROW = { rev: 5, diet_prefs: { taste: { dislikes: [] } } };
const CONFIRM_BODY = { status: "applied", actionId: ACTION_ID, added: { dislikes: [KEY], cuisines: [] },
  present: { dislikes: [], cuisines: [] }, capped: { dislikes: [], cuisines: [] }, undoneAt: null,
  settings: { rev: 5, diet_prefs: { taste: { dislikes: [KEY] } } } };
const synced = vi.fn();
let h: AccountHandle;
const sentCall = (f: ReturnType<typeof vi.fn>, i = 0) => {
  const [url, init] = f.mock.calls[i] as unknown as [string, RequestInit];
  return [url, JSON.parse(String(init.body))] as const;
};
const confirm = (fetchImpl: typeof fetch, online = true) =>
  confirmTasteChips(CONFIRM_REQ, { account: h, fetchImpl, online: () => online });
const remove = (fetchImpl: typeof fetch, online = true, actionId?: string) =>
  removeTasteDislike(KEY, { account: h, fetchImpl, online: () => online, ...(actionId ? { actionId } : {}) });
const undo = <T,>(fn: (id: string, o: { account: AccountHandle; fetchImpl: typeof fetch; online: () => boolean }) => Promise<T>,
  fetchImpl: typeof fetch, online = true) => fn(ACTION_ID, { account: h, fetchImpl, online: () => online });
const qStep = () => queueOnboardingEvent({ kind: "step_entered", step: "facts" });
const flush = (fetchImpl: typeof fetch, account = h) => flushOnboardingEvents({ account, fetchImpl });

async function checkRetryAndRefuse(run: (f: typeof fetch) => Promise<unknown>, checkRetryId = false) {
  applyServerUserSettings.mockClear();
  synced.mockClear();
  for (const status of [502, 503, 429]) {
    const out = await run(vi.fn(jsonFetch(status, { error: "x", message: "Try again." })));
    expect(out).toMatchObject({ ok: false, reason: "retry" });
    if (checkRetryId) expect((out as { actionId: string }).actionId).toMatch(UUID_RE);
  }
  expect(await run(vi.fn(async () => { throw new TypeError("offline"); }))).toMatchObject({ ok: false, reason: "retry" });
  expect(await run(vi.fn(async () => new Response('{"status":"x', { status: 200 })))).toMatchObject({ ok: false, reason: "retry" });
  expect(await run(vi.fn(jsonFetch(409, { error: "action_conflict", message: "used" }))))
    .toMatchObject({ ok: false, reason: "refused", status: 409, code: "action_conflict", message: "used" });
  expect([applyServerUserSettings.mock.calls.length, synced.mock.calls.length]).toEqual([0, 0]);
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  h = await resetTestAccount();
  clearOnboardingEventQueue();
  for (const m of [applyServerUserSettings, flushOutboxNow, synced]) m.mockClear();
  window.removeEventListener(SYNCED_EVENT, synced);
  window.addEventListener(SYNCED_EVENT, synced);
});
afterEach(() => { clearOnboardingEventQueue(); });
describe("taste confirm, dislike remove, onboarding events, and W5 UI clients", () => {
  it("confirmTasteChips flushes queued settings first, tolerates failed/stalled flush, settles, retries, and undoes", async () => {
    let onServer = false;
    const notSynced = jsonFetch(409, { error: "settings_not_synced", message: "not yet" });
    flushOutboxNow.mockImplementationOnce(async () => { onServer = true; return true; });
    const first = vi.fn(async () => onServer ? jsonFetch(200, CONFIRM_BODY)() : notSynced());
    expect([await confirm(first), flushOutboxNow.mock.calls[0], first.mock.calls.length])
      .toEqual([{ ok: true, result: CONFIRM_BODY }, [h], 1]);
    flushOutboxNow.mockResolvedValueOnce(false);
    const failed = vi.fn(notSynced);
    expect([await confirm(failed), failed.mock.calls.length])
      .toEqual([expect.objectContaining({ ok: false, reason: "refused", code: "settings_not_synced" }), 1]);
    vi.useFakeTimers();
    try {
      flushOutboxNow.mockImplementationOnce(() => new Promise<boolean>(() => {}));
      const stalled = vi.fn(notSynced);
      const sent = confirm(stalled);
      await vi.advanceTimersByTimeAsync(6_000);
      vi.useRealTimers();
      expect([await sent, stalled.mock.calls.length])
        .toEqual([expect.objectContaining({ ok: false, reason: "refused", code: "settings_not_synced" }), 1]);
    } finally { vi.useRealTimers(); }
    flushOutboxNow.mockClear();
    synced.mockClear();
    const off = vi.fn();
    expect([await confirm(off, false), flushOutboxNow.mock.calls.length, off.mock.calls.length])
      .toEqual([{ ok: false, reason: "offline" }, 0, 0]);
    const fetchOk = vi.fn(jsonFetch(200, CONFIRM_BODY));
    expect([await confirm(fetchOk), applyServerUserSettings.mock.calls[0], synced.mock.calls.length, sentCall(fetchOk)])
      .toEqual([{ ok: true, result: CONFIRM_BODY }, [h, CONFIRM_BODY.settings], 1, ["/api/profile/taste/confirm", CONFIRM_REQ]]);
    await checkRetryAndRefuse((f) => confirm(f));
    const undoBody = { status: "undone", actionId: ACTION_ID, removed: { dislikes: [KEY], cuisines: [] },
      gone: { dislikes: [], cuisines: [] }, undoneAt: "2026-10-06T00:00:00Z", settings: CONFIRM_BODY.settings };
    const undoFetch = vi.fn(jsonFetch(200, undoBody));
    expect([await undo(undoTasteChips, undoFetch), sentCall(undoFetch), applyServerUserSettings.mock.calls[0]])
      .toEqual([{ ok: true, result: undoBody }, ["/api/profile/taste/undo", { actionId: ACTION_ID }], [h, CONFIRM_BODY.settings]]);
    const a = newTasteActionId();
    expect([UUID_RE.test(a), newTasteActionId() !== a]).toEqual([true, true]);
  });
  it("removeTasteDislike mints uuids, handles offline/200/retry/refused matrix, and undoes", async () => {
    const a = newTasteDislikeActionId();
    const off = vi.fn();
    const offline = await remove(off, false);
    expect([UUID_RE.test(a), newTasteDislikeActionId() !== a, off.mock.calls.length]).toEqual([true, true, 0]);
    expect([offline, UUID_RE.test((offline as { actionId: string }).actionId)])
      .toEqual([expect.objectContaining({ ok: false, reason: "offline" }), true]);
    const body = { status: "removed", actionId: ACTION_ID, key: KEY, settings: EMPTY_ROW };
    const fetchOk = vi.fn(jsonFetch(200, body));
    expect(await remove(fetchOk)).toEqual({ ok: true, result: body });
    const [url, sent] = sentCall(fetchOk);
    expect([applyServerUserSettings.mock.calls[0], synced.mock.calls.length, url,
      (sent as { key: string }).key, UUID_RE.test((sent as { actionId: string }).actionId)])
      .toEqual([[h, EMPTY_ROW], 1, "/api/profile/taste/dislikes/remove", KEY, true]);
    await checkRetryAndRefuse((f) => remove(f), true);
    const retryId = newTasteDislikeActionId();
    expect(await remove(vi.fn(jsonFetch(502, { error: "x", message: "Try again." })), true, retryId))
      .toMatchObject({ ok: false, reason: "retry", actionId: retryId });
    const existing = { status: "existing", actionId: retryId, key: KEY, settings: EMPTY_ROW };
    const retryOk = vi.fn(jsonFetch(200, existing));
    expect([await remove(retryOk, true, retryId), (sentCall(retryOk)[1] as { actionId: string }).actionId])
      .toEqual([{ ok: true, result: existing }, retryId]);
    synced.mockClear();
    const undoBody = { status: "undone", actionId: ACTION_ID, key: KEY, restored: true, capped: false, settings: EMPTY_ROW };
    const undoOk = vi.fn(jsonFetch(200, undoBody));
    const undoRes = await undo(undoRemoveTasteDislike, undoOk);
    expect([undoRes, sentCall(undoOk), synced.mock.calls.length, applyServerUserSettings.mock.calls[0]]).toEqual([
      { ok: true, result: undoBody }, ["/api/profile/taste/dislikes/remove/undo", { actionId: ACTION_ID }], 1, [h, EMPTY_ROW],
    ]);
    applyServerUserSettings.mockClear();
    const offUndo = vi.fn();
    expect([await undo(undoRemoveTasteDislike, vi.fn(jsonFetch(404, { error: "unknown_action", message: "No such action." }))),
      await undo(undoRemoveTasteDislike, offUndo, false), applyServerUserSettings.mock.calls.length, offUndo.mock.calls.length])
      .toEqual([{ ok: false, reason: "refused", actionId: ACTION_ID, status: 404, code: "unknown_action", message: "No such action." },
        { ok: false, reason: "offline", actionId: ACTION_ID }, 0, 0]);
  });
  it("onboarding events queue chains/batches <= 20, drops failures, and enforces account binding", async () => {
    const OTHER = "22222222-2222-4222-8222-222222222222";
    const eventCount = (f: ReturnType<typeof vi.fn>, i = 0) => (sentCall(f, i)[1] as { events: unknown[] }).events.length;
    const emptyFetch = vi.fn();
    await flush(emptyFetch);
    expect(emptyFetch).not.toHaveBeenCalled();
    qStep();
    qStep();
    const [a, b] = [queuedOnboardingEvents()[0], queuedOnboardingEvents()[1]];
    expect([a, UUID_RE.test(a.clientEventId), a.clientEventId !== b.clientEventId])
      .toEqual([expect.objectContaining({ kind: "step_entered", step: "facts", flowVersion: "onboarding_v2" }), true, true]);
    const flushTwo = vi.fn(jsonFetch(202, { accepted: 2, rejected: 0 }));
    await Promise.all([flush(flushTwo), flush(flushTwo)]);
    expect([flushTwo.mock.calls.length, sentCall(flushTwo)[0], eventCount(flushTwo), queuedOnboardingEvents().length])
      .toEqual([1, "/api/onboarding/events", 2, 0]);
    for (let i = 0; i < 25; i += 1) qStep();
    const batchFetch = vi.fn(jsonFetch(202, { accepted: 20, rejected: 0 }));
    await flush(batchFetch);
    expect(batchFetch.mock.calls.map((_, i) => eventCount(batchFetch, i))).toEqual([20, 5]);
    for (const f of [vi.fn(async () => { throw new TypeError("offline"); }), vi.fn(jsonFetch(500))]) {
      qStep();
      await expect(flush(f)).resolves.toBeUndefined();
      expect(queuedOnboardingEvents()).toHaveLength(0);
    }
    qStep();
    const cross = vi.fn(jsonFetch(202, { accepted: 0, rejected: 0 }));
    await flush(cross, { userId: OTHER, epoch: h.epoch + 1 });
    expect([cross.mock.calls.length, queuedOnboardingEvents().length]).toEqual([0, 0]);
    qStep();
    await resetTestAccount(OTHER);
    const afterSwitch = queuedOnboardingEvents().length;
    unbindAccount();
    qStep();
    expect([afterSwitch, queuedOnboardingEvents().length]).toEqual([0, 0]);
    await resetTestAccount(TEST_USER);
  });
  it("W5 UI clients list 249 countries, fail-close profile pilot probe, and save place settings", async () => {
    const opts = countryOptions();
    const rest = opts.slice(2).map((o) => o.label);
    expect([COUNTRY_CODES.length, new Set(COUNTRY_CODES).size, COUNTRY_CODES.every((c) => /^[A-Z]{2}$/.test(c)), opts.length,
      opts.slice(0, 2), rest, countryName("JP"), countryValue("US"), countryValue(null), countryValue("us"),
      countryFromValue("CA"), countryFromValue(NO_COUNTRY), countryFromValue("ZZ")])
      .toEqual([249, 249, true, 250, [{ value: NO_COUNTRY, label: "Prefer not to say" }, { value: "US", label: "United States" }],
        [...rest].sort((x, y) => x.localeCompare(y, "en")), "Japan", "US", NO_COUNTRY, NO_COUNTRY, "CA", null, null]);
    const ok = vi.fn(jsonFetch(200, { enabled: true }));
    expect([await readProfilePilot({ fetchImpl: ok }), (ok.mock.calls[0] as unknown as [string, RequestInit])[0],
      (ok.mock.calls[0] as unknown as [string, RequestInit])[1].cache]).toEqual([true, PROFILE_PILOT_PATH, "no-store"]);
    for (const f of [vi.fn(jsonFetch(200, { enabled: false })), vi.fn(jsonFetch(200, { enabled: "true" })), vi.fn(jsonFetch(200, {})),
      vi.fn(jsonFetch(404, { enabled: true })), vi.fn(jsonFetch(500, { enabled: true })),
      vi.fn(async () => new Response("<html>", { status: 200 })), vi.fn(async () => { throw new TypeError("offline"); })]) {
      expect(await readProfilePilot({ fetchImpl: f as unknown as typeof fetch })).toBe(false);
    }
    const sync = vi.fn(async () => {});
    await savePlaceSetting({ cuisines: ["italian", "korean"] }, { sync });
    await savePlaceSetting({ countryCode: "US" }, { sync });
    await savePlaceSetting({ countryCode: null }, { sync });
    const calls = sync.mock.calls as unknown as [Settings, unknown, string[]][];
    expect([calls.map(([, , f]) => f), settingsProfileToRow(calls[0][0]).cuisines,
      settingsProfileToRow(calls[1][0]).country_code, settingsProfileToRow(calls[2][0]).country_code,
      loadStore().settings.cuisines, loadStore().settings.countryCode])
      .toEqual([[["cuisines"], ["countryCode"], ["countryCode"]], ["italian", "korean"], "US", null, ["italian", "korean"], null]);
  });
});
