// @vitest-environment jsdom
/** A food logged for the first time without signal waits whole and is sent once, with the edits made meanwhile. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import LogFoodSheet from "@/components/LogFoodSheet";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import { applyMoveEntry, undoMoveEntry } from "@/lib/coach/apply-entries";
import { accountKey, unbindAccount, type AccountHandle } from "@/lib/device/account";
import type { AdoptableFood } from "@/lib/foods/adopt-client";
import type { LogCommitRequest } from "@/lib/log/contract";
import { deferredKey } from "@/lib/log/deferred-store";
import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { accountFoodRowId, type LogPick } from "@/lib/log/picked-commit";
import { drainDeferredPicks, readAllDeferred, retryDeferred } from "@/lib/log/picked-deferred";
import { pendingEntryIds } from "@/lib/log-commit-client";
import { rememberFoodRef, resetFoodRefCache } from "@/lib/log-client";
import { saveExtraNote } from "@/lib/log-note-client";
import { saveExtraTime } from "@/lib/log-time-client";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { putMeta } from "@/lib/sync/idb";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeFood } from "@/tests/today/_fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {} }) }));
vi.mock("@/components/FavoritesStrip", () => ({ default: () => null }));
vi.mock("@/lib/supabase/client", () => {
  const offline = async () => ({ data: null, error: { message: "TypeError: Failed to fetch" } });
  return { browserClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "x" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: offline, order: offline }), order: offline }), upsert: () => ({ select: () => ({ single: offline }) }) }),
    rpc: offline,
  }) };
});

const [TS, OTHER] = ["2026-11-01T00:00:00.000Z", "22222222-2222-4222-8222-222222222222"];
const [CHICKEN_REF, OATS_REF] = ["11111111-1111-4111-8111-111111111111", "33333333-3333-4333-8333-333333333333"];
const AT = new Date(2026, 10, 2, 12, 0), DATE = "2026-11-02";
const CHICKEN = makeFood("own-chicken", "protein", { protein: 7, carbs: 0, fat: 1 }, { name: "Zed chicken", updatedAt: TS });
const OATS = makeFood("own-oats", "carb", { protein: 0.7, carbs: 3.4, fat: 0.4 }, { name: "Zed oats", updatedAt: TS });
const mint = async (food: AdoptableFood) => (food.name === OATS.name ? OATS_REF : CHICKEN_REF);
let h: AccountHandle;
const extras = () => getDay(DATE)?.extras ?? [];
const button = (name: RegExp) => screen.getAllByRole("button").find((b) => name.test(b.textContent ?? ""))!;
const server = (status = 200) => {
  const sent: LogCommitRequest[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body)) as LogCommitRequest;
    sent[sent.length] = req;
    const body = status === 200 ? { status: "ok", entry_id: req.entry_id, rev: 1, items: req.items.map((i) => ({ ...i, snapshot: {} })), totals: {} } : { status: "invalid" };
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { sent, fetchImpl };
};
const CONFIRM = /^(Add|Log it)( to meal)? · /;
const choose = async (name: string) => {
  fireEvent.change(await screen.findByRole("searchbox", { name: "Search foods" }), { target: { value: name } });
  fireEvent.click(button(new RegExp(name)));
  await waitFor(() => expect(button(CONFIRM)).toBeTruthy());
};
const tap = (name: RegExp) => act(async () => { fireEvent.click(button(name)); });
const open = (mode: "food" | "meal") => {
  const onAdd = vi.fn();
  render(<LogFoodSheet mode={mode} mine={{ [CHICKEN.id]: CHICKEN, [OATS.id]: OATS }} slot="meal-1" onAdd={onAdd} at={AT}
    onSomethingElse={() => {}} onClose={() => {}} onCapture={() => {}} />);
  return onAdd;
};
/** Zed chicken was logged on this phone before, Zed oats was not. */
const logMeal = async (): Promise<LoggedFood> => {
  rememberFoodRef(`user-food:${await accountFoodRowId(CHICKEN, h)}`, CHICKEN_REF, h);
  const onAdd = open("meal");
  for (const name of ["Zed chicken", "Zed oats"]) {
    fireEvent.click(await screen.findByRole("button", { name: "Add a food to this meal" }));
    await choose(name); await tap(CONFIRM);
  }
  fireEvent.click(await screen.findByRole("button", { name: /Log this meal/ }));
  await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
  return onAdd.mock.calls[0][0] as LoggedFood;
};

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear(); h = await resetTestAccount(); resetFoodRefCache(); saveStore({ ...loadStore(), days: {} });
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, "locks"); });

describe("a food logged for the first time without signal", () => {
  it("waits from the sheet, shows as pending and is sent once when the signal is back", async () => {
    const onAdd = open("food"), { sent, fetchImpl } = server();
    await choose("Zed oats"); await tap(CONFIRM);
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    const [entry, date, notice] = onAdd.mock.calls[0] as [LoggedFood, string, string?];
    expect([date, notice, entry.localOnly, extras().map((e) => e.id), [...await pendingEntryIds(h)]])
      .toEqual([DATE, undefined, undefined, [entry.id], [entry.id]]);
    for (let i = 0; i < 2; i += 1) await drainDeferredPicks(h, { mint, fetchImpl });
    expect(sent.map((r) => [r.entry_id, r.local_date, r.items[0].food_ref_id])).toEqual([[entry.id, DATE, OATS_REF]]);
    expect([await readAllDeferred(h), extras().length]).toEqual([[], 1]);
  });

  it("waits from a scanned label", async () => {
    const logged = await logLabelFood(OATS, "meal-1", AT);
    expect(logged).toMatchObject({ kind: "committed", date: DATE, message: null });
    expect([(await readAllDeferred(h)).length, extras().length]).toEqual([1, 1]);
  });

  it("keeps a whole meal, with the note and time set while it waited", async () => {
    const meal = await logMeal(), { sent, fetchImpl } = server();
    await saveExtraNote(DATE, meal.id, "after the walk");
    await saveExtraTime(DATE, meal.id, "13:30");
    const later = new Date(2026, 10, 2, 13, 30).toISOString();
    await drainDeferredPicks(h, { mint, fetchImpl });
    expect(sent.map((r) => [r.items.map((i) => i.food_ref_id), r.note, r.eaten_at, r.local_date]))
      .toEqual([[[CHICKEN_REF, OATS_REF], "after the walk", later, DATE]]);
    expect(extras()).toEqual([expect.objectContaining({ id: meal.id, note: "after the walk", at: later })]);
  });

  it("sends the last edit: a cleared note and a time that was put back", async () => {
    const meal = await logMeal(), { sent, fetchImpl } = server();
    await saveExtraNote(DATE, meal.id, "wrong"); await saveExtraNote(DATE, meal.id, "");
    await saveExtraTime(DATE, meal.id, "13:30");
    await undoMoveEntry({ kind: "move_entry", date: DATE, entryId: meal.id, previousAt: meal.at });
    await drainDeferredPicks(h, { mint, fetchImpl });
    expect(sent.map((r) => [r.note, r.eaten_at])).toEqual([[undefined, meal.at]]);
  });

  it("does not lose a note written while the entry is being sent", async () => {
    const meal = await logMeal(), { sent, fetchImpl } = server();
    let writing: Promise<void> | null = null;
    const slow = async (food: AdoptableFood) => { writing ??= saveExtraNote(DATE, meal.id, "just now"); return mint(food); };
    await drainDeferredPicks(h, { mint: slow, fetchImpl });
    await writing;
    expect(sent.map((r) => r.note)).toEqual(["just now"]);
  });

  it("keeps the edits through a refusal and a retry", async () => {
    const meal = await logMeal(), refusing = server(422), { sent, fetchImpl } = server();
    await saveExtraNote(DATE, meal.id, "after the walk");
    await drainDeferredPicks(h, { mint, fetchImpl: refusing.fetchImpl });
    expect(extras()[0]).toMatchObject({ localOnly: true, note: "after the walk" });
    await retryDeferred(h, meal.id);
    expect(extras()[0]).toMatchObject({ id: meal.id, note: "after the walk" });
    await drainDeferredPicks(h, { mint, fetchImpl });
    expect(sent.map((r) => r.note)).toEqual(["after the walk"]);
  });

  it("sends the zone of a move, and the zone of the log once the move is undone", async () => {
    const { sent, fetchImpl } = server();
    await logLabelFood(OATS, "meal-1", AT); await logLabelFood(CHICKEN, "meal-1", AT);
    const [kept, undone] = extras();
    const ctx = { account: h, tz: "Asia/Tokyo" } as Parameters<typeof applyMoveEntry>[1];
    for (const { id } of [kept, undone]) await applyMoveEntry({ kind: "move_entry", entryId: id, at: "20:00" } as Parameters<typeof applyMoveEntry>[0], ctx);
    await undoMoveEntry({ kind: "move_entry", date: DATE, entryId: undone.id, previousAt: undone.at });
    await drainDeferredPicks(h, { mint, fetchImpl });
    expect(Object.fromEntries(sent.map((r) => [r.entry_id, [r.eaten_at, r.tz]]))).toEqual({
      [kept.id]: ["2026-11-02T11:00:00.000Z", "Asia/Tokyo"],
      [undone.id]: [undone.at, Intl.DateTimeFormat().resolvedOptions().timeZone],
    });
  });

  it("does not bring back an entry removed while its retry is running", async () => {
    await logLabelFood(OATS, "meal-1", AT);
    const [record] = await readAllDeferred(h), { id } = extras()[0];
    const picks = [{ source: "catalog", revision: { catalog_food_id: 1, revision_id: 1 }, card: extras()[0] } as unknown as LogPick];
    await putMeta(h, deferredKey(id), { ...record, picks, refused: { status: "stale_revision", reason: "Not saved", at: TS } });
    const currentRevision = async () => { await forgetLoggedEntry(DATE, id, h); return "gone" as const; };
    expect(await retryDeferred(h, id, { currentRevision })).toEqual({ status: "none" });
    expect([await readAllDeferred(h), extras()]).toEqual([[], []]);
  });

  it("still sends the other entries when another tab holds the first one", async () => {
    await logLabelFood(OATS, "meal-1", AT); await logLabelFood(CHICKEN, "meal-1", AT);
    const [first, second] = await readAllDeferred(h), { sent, fetchImpl } = server();
    const held = accountKey(h, `log-entry:${first.entryId}:lock`);
    const request = async (name: string, _opts: unknown, work: () => unknown) => {
      if (name === held) throw new DOMException("The lock request timed out", "AbortError");
      return work();
    };
    Object.defineProperty(navigator, "locks", { value: { request }, configurable: true });
    expect((await drainDeferredPicks(h, { mint, fetchImpl })).waiting).toEqual([first.entryId]);
    expect([sent.map((r) => r.entry_id), (await readAllDeferred(h)).map((r) => r.entryId)]).toEqual([[second.entryId], [first.entryId]]);
  });

  it("never sends one account's waiting food from another account", async () => {
    const meal = await logMeal(), { sent, fetchImpl } = server();
    const other = await resetTestAccount(OTHER);
    await drainDeferredPicks(other, { mint, fetchImpl });
    expect([sent, await readAllDeferred(other)]).toEqual([[], []]);
    h = await resetTestAccount();
    await drainDeferredPicks(h, { mint, fetchImpl });
    expect(sent.map((r) => r.entry_id)).toEqual([meal.id]);
  });

  it("stays on this phone only when nobody is signed in", async () => {
    const onAdd = open("food");
    await choose("Zed oats"); unbindAccount(); await tap(CONFIRM);
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(onAdd.mock.calls[0]).toEqual([expect.objectContaining({ localOnly: true }), undefined, "Saved on this phone only. It could not reach your account."]);
  });
});
