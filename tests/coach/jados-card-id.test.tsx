// @vitest-environment jsdom
/**
 * JG-012 end to end: the real card's taps through the real dispatcher, receipt, commit path and
 * Undo. Only the server's answers are stand-ins. "Shown again" is a new mount, as after a reload.
 */
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { composedMeal, FIRST, SECOND } from "./fixtures/composed-cards";
import CoachComposedCard from "@/components/CoachComposedCard";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, undoCoachAction } from "@/lib/coach/apply-client";
import { USED_BEFORE } from "@/lib/coach/apply-shared";
import type { LogCommitRequest } from "@/lib/log/contract";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { loadStore, saveStore } from "@/lib/store";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/signals-client", () => ({ foodSignal: vi.fn(), sendFoodSignals: vi.fn(async () => true) }));

const DATE = "2026-10-12";
const NOON = `${DATE}T12:00:00Z`;
const net = { down: false };
const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (!String(input).includes("/api/log/commit")) return new Response("{}", { status: 404 });
  if (net.down) return Response.json({ error: "bad_request" }, { status: 400 });
  const req = JSON.parse(String(init?.body)) as LogCommitRequest;
  return Response.json({ status: "ok", entry_id: req.entry_id, rev: 1,
    items: req.items.map((line) => ({ ...line, entry_id: req.entry_id,
      snapshot: { energy_kcal: 234, protein: 4.9, carbohydrate: 50.4, fat_total: 0.5 } })),
    totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 } });
}) as typeof fetch;

const base = composedMeal("Rice bowl");
const meal = { ...base, items: [{ ...base.items[0], foodRefId: "aaaaaaaa-0000-4000-8000-000000000001" }] };
const logged = () => (loadStore().days[DATE]?.extras ?? []).length;

beforeEach(async () => {
  net.down = false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await resetTestAccount(TEST_USER);
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  localStorage.clear();
  saveStore({ ...loadStore(), days: {} });
  resetLiveCommits();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** One showing of the card; each call is one tap on Log it at `at`, applied. */
function show(messageId: string) {
  cleanup();
  let action: CoachAction | null = null;
  const card = (at: string) => <CoachComposedCard meal={meal} tz="UTC" messageId={messageId} cardIndex={0}
    onAction={(tapped) => { action = tapped; }} now={() => new Date(at)} />;
  const view = render(card(NOON));
  return async (at = NOON) => {
    view.rerender(card(at));
    fireEvent.click(screen.getByRole("button", { name: "Log it" }));
    return { action: action!,
      result: await applyCoachAction(action!, { owner: TEST_USER, rules: STAMP, tz: "UTC", fetchImpl }) };
  };
}

it("logs one meal however often the button is tapped, and Undo takes that meal back", async () => {
  const tap = show(FIRST);
  const first = await tap();
  expect(first.result.status).toBe("applied");
  expect(first.result).not.toHaveProperty("notices");
  // The answer of the first, which the chat's card shows with what it says: nothing new was saved.
  expect((await tap(`${DATE}T12:09:00Z`)).result).toMatchObject({ status: "applied", notices: [USED_BEFORE] });
  const again = await show(FIRST)();
  expect(again.result.status).toBe("applied");
  expect(logged()).toBe(1);

  if (again.result.status !== "applied" || !again.result.token) throw new Error("no Undo token");
  await undoCoachAction(again.action.actionId, again.result.token, { owner: TEST_USER, fetchImpl });
  expect(logged()).toBe(0);
});

it("logs a second meal for a second message with the same card", async () => {
  await show(FIRST)();
  await show(SECOND)();
  expect(logged()).toBe(2);
});

it("retries a failed log from the same card on screen", async () => {
  const tap = show(FIRST);
  net.down = true;
  expect((await tap()).result.status).toBe("failed");
  net.down = false;
  expect((await tap(`${DATE}T12:04:00Z`)).result.status).toBe("applied");
  expect(logged()).toBe(1);
});

// Limits of one id for good. "Log it" carries the minute of the tap, and an id keeps its first content.
it("logs nothing more, and says so, when a card shown again is tapped at another minute", async () => {
  await show(FIRST)();
  expect((await show(FIRST)(`${DATE}T12:09:00Z`)).result).toMatchObject({ status: "failed",
    reason: expect.stringMatching(/Ask for it again/) });
  expect(logged()).toBe(1);
});

it("does not run again after its Undo: that takes a new answer from Dash", async () => {
  const { action, result } = await show(FIRST)();
  if (result.status !== "applied" || !result.token) throw new Error("not applied");
  await undoCoachAction(action.actionId, result.token, { owner: TEST_USER, fetchImpl });
  expect((await show(FIRST)()).result.status).toBe("failed");
  expect(logged()).toBe(0);
});
