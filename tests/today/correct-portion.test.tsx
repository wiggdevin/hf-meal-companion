// @vitest-environment jsdom
/** The grams control in the entry sheet (local Craft demo): where it shows, and what it keeps. */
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

const mocks = vi.hoisted(() => ({ read: vi.fn(), post: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({
  select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }),
}) }) }));
vi.mock("@/lib/recipes-client", async (original) => ({
  ...await original<typeof import("@/lib/recipes-client")>(), loadPartialRecipeRefIds: async () => new Set() }));
vi.mock("@/lib/foods/eligible-client", async (original) => ({
  ...await original<typeof import("@/lib/foods/eligible-client")>(), loadEligibleLocalFoodIds: async () => new Set() }));
vi.mock("@/lib/foods/today-starter", () => ({ refreshStarterGate: async () => "ready" }));
vi.mock("@/lib/estimator-client", async (original) => ({
  ...await original<typeof import("@/lib/estimator-client")>(), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (original) => ({
  ...await original<typeof import("@/lib/profile/onboarding-state")>(), readAccountOnboardingRow: async () => undefined }));
vi.mock("@/lib/health/capability-client", () => ({ useBodyCapability: () => "enabled" }));
vi.mock("@/components/TodayDayStrip", () => ({ default: () => null }));
vi.mock("@/lib/media/thumbnail-client", () => ({ useEntryPhoto: () => null, useEntryThumbnail: () => null }));
vi.mock("@/lib/log-commit-client", async (original) => ({
  ...await original<typeof import("@/lib/log-commit-client")>(),
  logEntryStates: async () => ({ pending: new Set(), stale: new Set(), unsaved: new Set(), lost: new Set() }) }));

const ID = "aaaaaaaa-1111-4111-8111-111111111111";
const ITEM = "bbbbbbbb-2222-4222-8222-222222222222";
const REF = "cccccccc-3333-4333-8333-333333333333";
const now = new Date();
const pad = (n: number) => String(n).padStart(2, "0");
const DATE = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const AT = now.toISOString();
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

const value = (amount: number, unit: string) => ({ amount, unit, basis: "per_100g", source: "fdc",
  source_version: "v1", revision_id: 71 });
const snapshot = (grams: number) => ({ energy_kcal: value(2 * grams, "kcal"), protein: value(0.1 * grams, "g"),
  carbohydrate: value(0.4 * grams, "g"), fat_total: value(0.02 * grams, "g") });
const item = (grams: number) => ({ id: ITEM, entry_id: ID, seq: 1, food_ref_id: REF, grams, qty: grams, unit: "g",
  portion_id: null, food_revision_id: 71, was_edited: false, confidence: null, snapshot: snapshot(grams) });
const row = (rev: number, grams: number) => ({ id: ID, rev, deleted_at: null, eaten_at: AT, tz: TZ,
  local_date: DATE, slot: "snack", method: "search", title: "Rye bread", note: "felt fine", media_ref: null,
  items: [item(grams)] });
const CARD = { id: ID, foodId: "catalog:7", name: "Rye bread", slot: "snack", portionLabel: "100 g", qty: 100,
  grams: 100, macros: { kcal: 200, protein: 10, carbs: 40, fat: 2 }, note: "felt fine", rev: 4, at: AT,
  items: [{ ...item(100), foodId: "catalog:7", name: "Rye bread", portionLabel: "100 g",
    macros: { kcal: 200, protein: 10, carbs: 40, fat: 2 } }] } as unknown as LoggedFood;

const amount = () => screen.findByLabelText("Correct the amount (grams)") as Promise<HTMLInputElement>;
const noteBox = () => screen.getByPlaceholderText(/How it went/) as HTMLTextAreaElement;
const type = (box: HTMLElement, text: string) => fireEvent.change(box, { target: { value: text } });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

beforeEach(async () => {
  await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  __resetStoreCache();
  mocks.read.mockReset(); mocks.post.mockReset();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("on Today", () => {
  const open = async (card = CARD, stored = row(4, 100)) => {
    const h = currentAccountOrNull()!;
    addExtra(DATE, card);
    await putRow(h, "log_entries", ID, stored);
    mocks.read.mockResolvedValue({ data: row(5, 150), error: null });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) =>
      url === "/api/log/commit" ? mocks.post(url, init) : new Response("{}", { status: 503 })));
    await act(async () => { render(<Today />); });
    await act(async () => { fireEvent.click((await screen.findAllByText("Rye bread"))[0]); });
    await screen.findByRole("button", { name: "Save note" });
  };

  it("replaces the amount of the same food and shows the account's numbers", async () => {
    mocks.post.mockImplementation(async () => Response.json({ status: "ok", entry_id: ID, rev: 5,
      items: [item(150)], totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 } }));
    await open();
    type(await amount(), "150");
    await press("Correct");
    // The button confirms it, announced once; no toast and no second line.
    await waitFor(() => expect(screen.getAllByRole("status")
      .filter((node) => node.textContent === "Corrected")).toHaveLength(1));
    expect(screen.queryByText("Amount corrected to 150 g.")).toBeNull();
    expect((await amount()).value).toBe("");
    expect(screen.getByText("Logged now: 150 g")).toBeTruthy();
    expect(screen.getByText("150 g Rye bread")).toBeTruthy();
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mocks.post.mock.calls[0][1].body)).toMatchObject({ entry_id: ID, base_rev: 4,
      note: "felt fine", title: "Rye bread", items: [{ id: ITEM, food_ref_id: REF, grams: 150 }] });
    expect(getDay(DATE)!.extras).toHaveLength(1);
    expect(getDay(DATE)!.extras![0]).toMatchObject({ id: ID, rev: 5, grams: 150, macros: { kcal: 300 } });
    expect(await allOps(currentAccountOrNull()!)).toEqual([]);
  });

  it("puts the settled amount on the card when an unclear correction landed later", async () => {
    // What a background read leaves: the item's grams and calories moved, the card's own words did not.
    const held = CARD.items![0];
    const card = { ...CARD, rev: 5, macros: { kcal: 300, protein: 15, carbs: 60, fat: 3 },
      items: [{ ...held, grams: 150, snapshot: snapshot(150), macros: { kcal: 300, protein: 15, carbs: 60, fat: 3 } }],
    } as unknown as LoggedFood;
    await open(card, row(5, 150));
    expect(await screen.findByText("Logged now: 150 g")).toBeTruthy();
    expect(await screen.findByText("150 g Rye bread")).toBeTruthy();
    await waitFor(() => expect(getDay(DATE)!.extras![0]).toMatchObject({ rev: 5, grams: 150, qty: 150,
      portionLabel: "150 g", note: "felt fine", items: [{ grams: 150, portionLabel: "150 g" }] }));
    expect(mocks.post).not.toHaveBeenCalled();
    expect(await allOps(currentAccountOrNull()!)).toEqual([]);
  });

  it.each([["NODE_ENV", "production"], ["NEXT_PUBLIC_CRAFT_DEMO", ""]])(
    "has no control outside the demo (%s=%s)", async (name, setting) => {
      vi.stubEnv(name, setting);
      await open();
      await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
      expect(screen.queryByLabelText("Correct the amount (grams)")).toBeNull();
      expect(screen.getByText("100 × 100 g Rye bread")).toBeTruthy();
      expect(mocks.post).not.toHaveBeenCalled();
    });
});

describe("in the sheet", () => {
  const setup = (over: Partial<PortionCorrection> = {}, onSave = vi.fn(async (_note: string) => {})) => {
    const correction = { item: CARD.items![0], supported: vi.fn(async () => true),
      correct: vi.fn(async (grams: number): Promise<CorrectionOutcome> => ({ status: "corrected", grams })),
      storedNote: vi.fn(() => "felt fine"), report: vi.fn(), ...over };
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const view = render(<NoteSheet title="Rye bread" note="felt fine" entry={CARD} correction={correction}
      onSave={onSave} onSaved={onSaved} onRemove={() => {}} onLogAgain={() => {}} onClose={onClose} />);
    return { correction, onSave, onSaved, onClose, view };
  };

  it("stays away until the stored entry allows it", async () => {
    setup({ supported: async () => false });
    await act(async () => {});
    expect(screen.queryByLabelText("Correct the amount (grams)")).toBeNull();
  });

  it("saves the typed note before the amount", async () => {
    const order: string[] = [];
    setup({ correct: async (grams) => { order.push(`amount ${grams}`); return { status: "corrected", grams }; },
      storedNote: () => "draft" }, vi.fn(async (note: string) => { order.push(`note ${note}`); }));
    type(await amount(), "150");
    type(noteBox(), "draft");
    await press("Correct");
    expect(order).toEqual(["note draft", "amount 150"]);
    expect(noteBox().value).toBe("draft");
  });

  it("sends no amount when the note does not save, and keeps both", async () => {
    const { correction } = setup({}, vi.fn(async () => { throw new Error("disk"); }));
    type(await amount(), "150");
    type(noteBox(), "draft");
    await press("Correct");
    expect(correction.correct).not.toHaveBeenCalled();
    expect(noteBox().value).toBe("draft");
    expect((await amount()).value).toBe("150");
  });

  it("keeps a note typed while the correction runs, over one from elsewhere", async () => {
    let finish!: (outcome: CorrectionOutcome) => void;
    setup({ correct: () => new Promise((done) => { finish = done; }), storedNote: () => "theirs" });
    type(await amount(), "150");
    await press("Correct");
    type(noteBox(), "still typing");
    expect(screen.getByRole("button", { name: "Log again now" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Remove from this day" })).toHaveProperty("disabled", true);
    await act(async () => { finish({ status: "changed_elsewhere", grams: 80 }); });
    expect(noteBox().value).toBe("still typing");
    expect(screen.getByRole("button", { name: "Log again now" })).toHaveProperty("disabled", false);
  });

  it("follows a note from elsewhere when nothing is typed, with no false Undo", async () => {
    const { onSave, onSaved, onClose } = setup({ storedNote: () => "theirs",
      correct: async () => ({ status: "changed_elsewhere", grams: 80 }) });
    type(await amount(), "150");
    await press("Correct");
    expect(noteBox().value).toBe("theirs");
    expect(screen.getByRole("alert").textContent).toContain("now holds 80 g");
    expect((await amount()).value).toBe("150");
    await press("Save note");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("sends one request for a double press, and none for a bad amount", async () => {
    let finish!: (outcome: CorrectionOutcome) => void;
    const correct = vi.fn(() => new Promise<CorrectionOutcome>((done) => { finish = done; }));
    setup({ correct });
    const box = await amount();
    type(box, "1.25");
    await act(async () => { fireEvent.submit(box.form!); });
    expect(screen.getByRole("alert").textContent).toContain("at most one decimal");
    type(box, "150");
    await act(async () => { fireEvent.submit(box.form!); fireEvent.submit(box.form!); });
    expect(correct).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ status: "unconfirmed" }); });
    expect(screen.getByRole("alert").textContent).toContain("could not confirm");
    expect(box.value).toBe("150");
  });

  it("reports on Today when the sheet closed first", async () => {
    let finish!: (outcome: CorrectionOutcome) => void;
    const { correction, view } = setup({ correct: () => new Promise((done) => { finish = done; }) });
    type(await amount(), "150");
    await press("Correct");
    view.unmount();
    await act(async () => { finish({ status: "corrected", grams: 150 }); });
    expect(correction.report).toHaveBeenCalledWith({ tone: "success", message: "Amount corrected to 150 g." });
  });

  it("says nothing after an account switch", async () => {
    const onReport = vi.fn();
    render(<CorrectPortion item={CARD.items![0]} supported={async () => true} onBusy={() => {}}
      onReport={onReport} onCorrect={async () => { throw new AccountChanged(); }} />);
    type(await amount(), "150");
    await press("Correct");
    await waitFor(() => expect(screen.getByRole("button", { name: "Correct" })).toHaveProperty("disabled", false));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onReport).not.toHaveBeenCalled();
  });
});
