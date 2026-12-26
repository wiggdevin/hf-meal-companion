// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Today from "@/app/page";
import CorrectPortion from "@/components/CorrectPortion";
import NoteSheet, { type PortionCorrection } from "@/components/NoteSheet";
import { AccountChanged, currentAccountOrNull } from "@/lib/device/account";
import type { CorrectionOutcome } from "@/lib/log/correct-portion";
import { __resetStoreCache, addExtra, getDay } from "@/lib/store";
import { allOps, putRow } from "@/lib/sync/idb";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import {
  alertEl, btn, CATALOG_REF, click, deferred, ftxt, makePortionCard, makePortionRow,
  PORTION_ID, PORTION_ITEM_ID, portionItem, portionSnapshot, qtxt, todayIsoLocal, txt,
} from "./_fixtures";

const mocks = vi.hoisted(() => ({ read: vi.fn(), post: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }) }) }) }));
vi.mock("@/lib/recipes-client", async (o) => ({ ...(await o<typeof import("@/lib/recipes-client")>()), loadPartialRecipeRefIds: async () => new Set() }));
vi.mock("@/lib/foods/eligible-client", async (o) => ({ ...(await o<typeof import("@/lib/foods/eligible-client")>()), loadEligibleLocalFoodIds: async () => new Set() }));
vi.mock("@/lib/foods/today-starter", () => ({ refreshStarterGate: async () => "ready" }));
vi.mock("@/lib/estimator-client", async (o) => ({ ...(await o<typeof import("@/lib/estimator-client")>()), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (o) => ({ ...(await o<typeof import("@/lib/profile/onboarding-state")>()), readAccountOnboardingRow: async () => undefined }));
vi.mock("@/lib/health/capability-client", () => ({ useBodyCapability: () => "enabled" }));
vi.mock("@/components/TodayDayStrip", () => ({ default: () => null }));
vi.mock("@/lib/media/thumbnail-client", () => ({ useEntryPhoto: () => null, useEntryThumbnail: () => null }));
vi.mock("@/lib/log-commit-client", async (o) => ({
  ...(await o<typeof import("@/lib/log-commit-client")>()),
  logEntryStates: async () => ({ pending: new Set(), stale: new Set(), unsaved: new Set(), lost: new Set() }),
}));

const DATE = todayIsoLocal(), AT = new Date().toISOString(), TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const rowItem = (grams: number) => portionItem(grams, { qty: grams, unit: "g", portion_id: null, was_edited: false });
const row = (rev: number, grams: number) => makePortionRow(rev, grams, DATE, AT, { tz: TZ, slot: "snack", title: "Rye bread", items: [rowItem(grams)] });
const CARD = makePortionCard(DATE, AT, {
  name: "Rye bread", slot: "snack", portionLabel: "100 g", qty: 100,
  items: [{ ...rowItem(100), food_ref_id: CATALOG_REF, foodId: "catalog:7", name: "Rye bread", portionLabel: "100 g",
    macros: { kcal: 200, protein: 10, carbs: 40, fat: 2 } }],
});
const amount = () => screen.findByLabelText("Correct the amount (grams)") as Promise<HTMLInputElement>;
const noteBox = () => screen.getByPlaceholderText(/How it went/) as HTMLTextAreaElement;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const press = (name: string) => act(async () => { click(name); });

beforeEach(async () => {
  await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); localStorage.clear(); __resetStoreCache();
  mocks.read.mockReset(); mocks.post.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("CorrectPortion on Today and in NoteSheet", () => {
  const open = async (card = CARD, stored = row(4, 100)) => {
    addExtra(DATE, card); await putRow(currentAccountOrNull()!, "log_entries", PORTION_ID, stored);
    mocks.read.mockResolvedValue({ data: row(5, 150), error: null });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => url === "/api/log/commit" ? mocks.post(url, init) : new Response("{}", { status: 503 })));
    await act(async () => { render(<Today />); });
    await act(async () => { fireEvent.click((await screen.findAllByText("Rye bread"))[0]); });
    await screen.findByRole("button", { name: "Save note" });
  };
  const setup = (over: Partial<PortionCorrection> = {}, onSave = vi.fn(async (_n: string) => {})) => {
    const correction = { item: CARD.items![0], supported: vi.fn(async () => true),
      correct: vi.fn(async (grams: number): Promise<CorrectionOutcome> => ({ status: "corrected", grams })),
      storedNote: vi.fn(() => "felt fine"), report: vi.fn(), ...over };
    const onSaved = vi.fn(), onClose = vi.fn();
    const view = render(<NoteSheet title="Rye bread" note="felt fine" entry={CARD} correction={correction}
      onSave={onSave} onSaved={onSaved} onRemove={() => {}} onLogAgain={() => {}} onClose={onClose} />);
    return { correction, onSave, onSaved, onClose, view };
  };

  it("replaces grams on Today, settles stale amounts, and hides for local-only entries", async () => {
    mocks.post.mockImplementation(async () => Response.json({ status: "ok", entry_id: PORTION_ID, rev: 5, items: [rowItem(150)],
      totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 } }));
    await open(); type(await amount(), "150"); await press("Correct");
    await waitFor(() => expect(screen.getAllByRole("status").filter((n) => n.textContent === "Corrected")).toHaveLength(1));
    expect([qtxt("Amount corrected to 150 g."), (await amount()).value]).toEqual([null, ""]);
    expect(txt("Logged now: 150 g") && txt("150 g Rye bread")).toBeTruthy();
    expect(JSON.parse(mocks.post.mock.calls[0][1].body)).toMatchObject({ entry_id: PORTION_ID, base_rev: 4, note: "felt fine", title: "Rye bread" });
    expect(getDay(DATE)!.extras![0]).toMatchObject({ id: PORTION_ID, rev: 5, grams: 150, macros: { kcal: 300 } });
    expect(await allOps(currentAccountOrNull()!)).toEqual([]);
    cleanup(); mocks.post.mockReset(); localStorage.clear(); __resetStoreCache();
    await open({ ...CARD, rev: 5, macros: { kcal: 300, protein: 15, carbs: 60, fat: 3 },
      items: [{
        ...CARD.items![0], id: PORTION_ITEM_ID, grams: 150,
        snapshot: portionSnapshot(150), macros: { kcal: 300, protein: 15, carbs: 60, fat: 3 },
      }],
    } as unknown as LoggedFood, row(5, 150));
    await ftxt("Logged now: 150 g"); await ftxt("150 g Rye bread");
    await waitFor(() => expect(getDay(DATE)!.extras![0]).toMatchObject({ rev: 5, grams: 150, qty: 150, portionLabel: "150 g", note: "felt fine" }));
    expect(mocks.post).not.toHaveBeenCalled();
    cleanup(); mocks.post.mockReset(); localStorage.clear(); __resetStoreCache(); vi.stubEnv("NODE_ENV", "production");
    await open({ ...CARD, localOnly: true } as unknown as LoggedFood, row(4, 100));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByLabelText("Correct the amount (grams)")).toBeNull(); expect(txt("100 g Rye bread")).toBeTruthy();
    // Another phone corrected two slices and took it back: the row has its slices again, and this card knows the grams only.
    for (const [portionLabel, line] of [["100 g", "100 g Rye bread"], ["slice", "2 × slice Rye bread"]]) {
      cleanup(); localStorage.clear(); __resetStoreCache(); await open({ ...CARD, localOnly: true, items: [{ ...CARD.items![0], qty: 2, unit: "slice", portionLabel }] } as unknown as LoggedFood, row(4, 100)); expect(txt(line)).toBeTruthy();
    }
  });

  it("coordinates note save, conflict copy, double-press guard, post-close report, and account switch", async () => {
    setup({ supported: async () => false }); await act(async () => {}); expect(screen.queryByLabelText("Correct the amount (grams)")).toBeNull();
    cleanup(); const order: string[] = [];
    setup({ correct: async (g) => { order.push(`amount ${g}`); return { status: "corrected", grams: g }; }, storedNote: () => "draft" },
      vi.fn(async (n) => { order.push(`note ${n}`); }));
    type(await amount(), "150"); type(noteBox(), "draft"); await press("Correct"); expect(order).toEqual(["note draft", "amount 150"]);
    cleanup(); const fail = setup({}, vi.fn(async () => { throw new Error("disk"); }));
    type(await amount(), "150"); type(noteBox(), "draft"); await press("Correct");
    expect(fail.correction.correct).not.toHaveBeenCalled(); expect([noteBox().value, (await amount()).value]).toEqual(["draft", "150"]);
    cleanup(); const g1 = deferred<CorrectionOutcome>();
    setup({ correct: () => g1.promise, storedNote: () => "theirs" });
    type(await amount(), "150"); await press("Correct"); type(noteBox(), "still typing");
    expect(btn("Log again now").disabled && btn("Remove from this day").disabled).toBe(true);
    await act(async () => { g1.resolve({ status: "changed_elsewhere", grams: 80 }); });
    expect([noteBox().value, btn("Log again now").disabled]).toEqual(["still typing", false]);
    cleanup(); const ext = setup({ storedNote: () => "theirs", correct: async () => ({ status: "changed_elsewhere", grams: 80 }) });
    type(await amount(), "150"); await press("Correct"); expect(noteBox().value).toBe("theirs");
    expect((await alertEl()).textContent).toContain("now holds 80 g"); await press("Save note");
    expect([ext.onClose.mock.calls.length, ext.onSave.mock.calls.length, ext.onSaved.mock.calls.length]).toEqual([1, 0, 0]);
    cleanup(); const g2 = deferred<CorrectionOutcome>(), correct = vi.fn(() => g2.promise); setup({ correct });
    const box = await amount(); type(box, "1.25"); await act(async () => { fireEvent.submit(box.form!); });
    expect((await alertEl()).textContent).toContain("at most one decimal");
    type(box, "150"); await act(async () => { fireEvent.submit(box.form!); fireEvent.submit(box.form!); });
    expect(correct).toHaveBeenCalledTimes(1); await act(async () => { g2.resolve({ status: "unconfirmed" }); });
    expect((await alertEl()).textContent).toContain("could not confirm");
    cleanup(); const g3 = deferred<CorrectionOutcome>(), closed = setup({ correct: () => g3.promise });
    type(await amount(), "150"); await press("Correct"); closed.view.unmount();
    await act(async () => { g3.resolve({ status: "corrected", grams: 150 }); });
    expect(closed.correction.report).toHaveBeenCalledWith({ tone: "success", message: "Amount corrected to 150 g." });
    const onReport = vi.fn();
    render(<CorrectPortion item={CARD.items![0]} supported={async () => true} onBusy={() => {}} onReport={onReport}
      onCorrect={async () => { throw new AccountChanged(); }} />);
    type(await amount(), "150"); await press("Correct");
    await waitFor(() => expect(btn("Correct").disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull(); expect(onReport).not.toHaveBeenCalled();
  });
});
