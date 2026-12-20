// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";
import { captureProposal } from "@/tests/coach/editors/fixtures";
import { DOCUMENT_ACCEPT, UNSUPPORTED_FILE } from "@/lib/plan/document-files";
import { resetTimings } from "@/lib/timing";
import type { DocumentPlanResult } from "@/lib/plan/document-types";
import type { InspireResult } from "@/lib/plan/inspire-types";
import { LABELS_HIDDEN_MESSAGE, NO_MEAL_FIT_MESSAGE } from "@/lib/coach/suggest-messages";
import type { ResolvedSlot } from "@/lib/types";
import {
  alertEl, box, btn, click, coachReply, deferred, dlg, fbtn, fclick, fireFile, ftxt, list,
  makeComposedMeal, PLAN_SLOT, PLAN_TARGET, qbtn, qtxt, txt, typeAndClick,
} from "./_fixtures";

const mocks = vi.hoisted(() => ({
  postTurn: vi.fn(), applyCoachAction: vi.fn(), uploadPlanPhoto: vi.fn(), readPlanPhoto: vi.fn(),
  proposePlate: vi.fn(), proposeDescribed: vi.fn(), commitPanelDraft: vi.fn(), readPlanDocument: vi.fn(),
  foodSignal: vi.fn(), sendFoodSignals: vi.fn(),
}));
vi.mock("@/lib/plan/ideas-client", async (o) => ({
  ...(await o<typeof import("@/lib/plan/ideas-client")>()),
  requestPlanIdeas: async (...a: [unknown, { chip: string }]) => (await import("@/tests/helpers/plan-ideas")).ideasFromTurn(mocks.postTurn)(...a),
}));
vi.mock("@/lib/coach-client", async (o) => ({ ...(await o<typeof import("@/lib/coach-client")>()), postTurn: mocks.postTurn }));
vi.mock("@/lib/coach/apply-client", async (o) => ({ ...(await o<typeof import("@/lib/coach/apply-client")>()), applyCoachAction: mocks.applyCoachAction }));
vi.mock("@/lib/recipe-access-client", async (o) => ({
  ...(await o<typeof import("@/lib/recipe-access-client")>()),
  useRecipeAccess: () => ({ enabled: false, loading: false, unavailable: false, retry: vi.fn() }),
}));
vi.mock("@/lib/plan/inspire-client", async (o) => ({
  ...(await o<typeof import("@/lib/plan/inspire-client")>()), uploadPlanPhoto: mocks.uploadPlanPhoto, readPlanPhoto: mocks.readPlanPhoto,
}));
vi.mock("@/lib/plan/photo-log", async (o) => ({
  ...(await o<typeof import("@/lib/plan/photo-log")>()),
  proposePlate: mocks.proposePlate, proposeDescribed: mocks.proposeDescribed, commitPanelDraft: mocks.commitPanelDraft,
}));
vi.mock("@/components/coach/editors/useCaptureRevisions", () => ({
  useCaptureRevisions: () => ({ portions: {}, revisions: {}, alternativeRevisions: {} }),
}));
vi.mock("@/lib/plan/document-client", async (o) => ({ ...(await o<typeof import("@/lib/plan/document-client")>()), readPlanDocument: mocks.readPlanDocument }));
vi.mock("@/lib/foods/signals-client", () => ({
  foodSignal: (input: unknown, now?: Date) => mocks.foodSignal(input, now),
  sendFoodSignals: (events: unknown) => mocks.sendFoodSignals(events),
}));

import PlanSheet from "@/components/PlanSheet";
import PlanSheetHeader, { mealTitle, slotMealType } from "@/components/plan/PlanSheetHeader";
import { MealCardFooter } from "@/components/SlotCardDetail";

const IMAGE = new Blob(["x"], { type: "image/jpeg" }), KEY_A = "food:11111111-1111-4111-8111-111111111111";
const PLATE: InspireResult = {
  kind: "plate", title: "Chicken rice bowl", ingredients: ["chicken breast"],
  plate: { title: "Chicken rice bowl", kcal: 600, protein: 40, carbs: 60, fat: 20,
    items: [{ name: "chicken breast", grams: 150 }, { name: "white rice", grams: 200 }] },
};
const MENU: InspireResult = {
  kind: "menu", title: null, ingredients: [],
  menu: [
    { name: "Grilled salmon", kcal: 580, protein: 42, carbs: 30, fat: 28, tip: "Dressing on the side", check: "Ask about peanut" },
    { name: "Chicken wrap", kcal: 640, protein: 38, carbs: 60, fat: 22, tip: null, check: null },
  ],
};
const pending = (method: "photo" | "text") => ({
  draft: { ...captureProposal, method, items: captureProposal.items.map((i) => ({ ...i, policy: { verdict: "allowed" as const } })) },
  slot: "meal-2", at: { localDate: "2026-09-26", tz: "UTC", eatenAt: new Date("2026-09-26T12:30:00") },
});
const docItem = (name: string, grams: number) => ({
  name, grams, foodRefId: `${name}-ref`, catalogFoodRevisionId: 3, kcalPer100g: 100, proteinPer100g: 20, carbsPer100g: 0, fatPer100g: 2, verdict: "allowed" as const,
});
const docPlan = (days: number): DocumentPlanResult => ({
  kind: "meal_plan", title: "Coach plan",
  days: Array.from({ length: days }, (_, i) => ({
    label: i === 0 ? "Monday" : `Day ${i + 1}`,
    meals: [{ name: "Breakfast", time: "07:30", foods: [{ name: "oats", amount: "40 g" }] },
      { name: "Lunch", time: "12:30", foods: [{ name: "chicken breast", amount: "150 g" }] }],
  })),
  match: { day: 0, meal: 1, title: "Lunch", items: [docItem("chicken breast", 150), docItem("rice", 158)],
    left: [{ name: "unicorn steak", amount: "100 g", reason: "Not found in the food list" }],
    totals: { kcal: 466, protein: 62, carbs: 0, fat: 6 } },
});
const slotAt = (time: string): ResolvedSlot => ({ ...PLAN_SLOT, slot: "meal-1", label: "Meal 1", time });
const open = (mode: "plan" | "log" = "plan", date = "2026-09-26", slot = PLAN_SLOT, target = PLAN_TARGET) => {
  const onClose = vi.fn(), onPlaced = vi.fn(), onLogged = vi.fn();
  const { container } = render(<PlanSheet date={date} slot={slot} mode={mode} target={target} onClose={onClose} onPlaced={onPlaced} onLogged={onLogged} />);
  return { onClose, onPlaced, onLogged, container };
};
const snap = () => fireFile('input[type="file"]', new File(["x"], "plate.jpg", { type: "image/jpeg" }));
const uploadDoc = (file: File) => fireFile('input[data-photo-input="document"]', file);
const openPick = (name: string, root = list("Menu picks")) => {
  fireEvent.click(within(root).getAllByRole("button", { expanded: false }).find((b) => b.closest("[data-recipe-card]")?.textContent?.includes(name))!);
  expect(within(root).getByRole("group", { name })).toBeTruthy();
};
const confirmReview = async () => {
  const review = await screen.findByRole("region", { name: "Check before logging to Meal 2" });
  expect(mocks.commitPanelDraft).not.toHaveBeenCalled(); expect(review.textContent).toContain("Roast chicken");
  click("Log it", review); await waitFor(() => expect(mocks.commitPanelDraft).toHaveBeenCalledTimes(1));
  return review;
};

let realRead: typeof import("@/lib/plan/document-client").readPlanDocument;
beforeEach(async () => {
  await resetTestAccount();
  realRead = (await vi.importActual<typeof import("@/lib/plan/document-client")>("@/lib/plan/document-client")).readPlanDocument;
  mocks.postTurn.mockReset().mockResolvedValue(coachReply([], "", "t"));
  mocks.applyCoachAction.mockReset().mockResolvedValue({ status: "applied", token: {} });
  mocks.uploadPlanPhoto.mockReset().mockResolvedValue({ image: IMAGE, mediaPath: "media/a/b.jpg" });
  mocks.readPlanPhoto.mockReset(); mocks.readPlanDocument.mockReset();
  mocks.proposePlate.mockReset().mockResolvedValue({ ok: true, pending: pending("photo") });
  mocks.proposeDescribed.mockReset().mockResolvedValue({ ok: true, pending: pending("text") });
  mocks.commitPanelDraft.mockReset().mockResolvedValue({ ok: true, date: "2026-09-26" });
  mocks.foodSignal.mockReset().mockImplementation((input) => ({ ...input, clientEventId: "evt", at: "2026-10-06T18:00:00Z" }));
  mocks.sendFoodSignals.mockReset().mockResolvedValue(true);
});
afterEach(() => { resetTimings(); cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("Plan sheet photos", () => {
  it("logs plate with portion adjuster, handles menu picks/dismiss/failures, and switches ingredients to plate", async () => {
    mocks.readPlanPhoto.mockResolvedValueOnce(PLATE);
    const p = open(); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(1)); snap();
    expect(await screen.findByRole("heading", { name: "Log this as Meal 2?" })).toBeTruthy();
    expect(mocks.readPlanPhoto.mock.calls[0][3]).toMatchObject({ targetKcal: 620 });
    const about = () => screen.getByText((_, el) => el?.tagName === "P" && (el.textContent ?? "").startsWith("About")).textContent!;
    expect(about()).toMatch(/600.*40g.*PRO.*60g.*CAR.*20g.*FAT/); click("½×"); expect(about()).toMatch(/300.*20g.*30g.*10g/);
    click("Check and log"); await waitFor(() => expect(mocks.proposePlate).toHaveBeenCalledTimes(1));
    expect(mocks.proposePlate.mock.calls[0].slice(1)).toEqual([IMAGE, "meal-2", 0.5, { date: "2026-09-26", time: "12:30" }]);
    const review = await confirmReview();
    expect(mocks.commitPanelDraft.mock.calls[0][1]).toMatchObject({ slot: "meal-2" });
    expect(await within(review).findByRole("status", {}, { timeout: 2000 })).toBeTruthy();
    await waitFor(() => expect(p.onLogged).toHaveBeenCalledWith("2026-09-26"), { timeout: 5000 });
    expect(p.onClose).toHaveBeenCalled(); expect(mocks.postTurn).toHaveBeenCalledTimes(1);
    cleanup();
    mocks.commitPanelDraft.mockClear();
    mocks.readPlanPhoto.mockResolvedValueOnce(MENU);
    const m = open(); snap();
    expect(await screen.findByRole("heading", { name: "Best picks for the 620 kcal left" })).toBeTruthy();
    expect(list("Menu picks").className).toMatch(/\boverscroll-x-contain\b/);
    expect(within(list("Menu picks")).getAllByRole("button", { expanded: false })).toHaveLength(2);
    expect(txt("Tip: Dressing on the side")).toBeTruthy(); expect(qbtn("Log Grilled salmon")).toBeNull();
    openPick("Grilled salmon"); expect(txt("Ask about peanut")).toBeTruthy();
    await fclick("Log Grilled salmon"); await waitFor(() => expect(mocks.proposeDescribed).toHaveBeenCalledTimes(1));
    expect(mocks.proposeDescribed.mock.calls[0].slice(1)).toEqual(["Grilled salmon", "meal-2", { date: "2026-09-26", time: "12:30" }]);
    await confirmReview(); await waitFor(() => expect(m.onLogged).toHaveBeenCalledTimes(1), { timeout: 5000 });
    cleanup();
    mocks.commitPanelDraft.mockClear(); mocks.readPlanPhoto.mockResolvedValueOnce(MENU);
    const d = open(); snap(); openPick("Grilled salmon", await screen.findByRole("list", { name: "Menu picks" }));
    await fclick("Log Grilled salmon");
    click("Dismiss", await screen.findByRole("region", { name: "Check before logging to Meal 2" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Check before logging to Meal 2" })).toBeNull());
    expect(mocks.commitPanelDraft).not.toHaveBeenCalled(); expect(d.onLogged).not.toHaveBeenCalled();
    cleanup();
    mocks.commitPanelDraft.mockClear();
    mocks.readPlanPhoto.mockResolvedValueOnce(MENU);
    mocks.commitPanelDraft.mockResolvedValueOnce({ ok: false, message: "Not logged: peanuts is off your rules." });
    const f = open(); snap(); openPick("Chicken wrap", await screen.findByRole("list", { name: "Menu picks" }));
    await fclick("Log Chicken wrap"); await confirmReview();
    await ftxt(/Not logged: peanuts/); expect(f.onClose).not.toHaveBeenCalled();
    cleanup();
    mocks.commitPanelDraft.mockClear(); mocks.readPlanPhoto.mockResolvedValueOnce(MENU);
    mocks.proposeDescribed.mockResolvedValueOnce({ ok: false, message: "I couldn’t match that to foods." });
    open(); snap(); openPick("Chicken wrap", await screen.findByRole("list", { name: "Menu picks" }));
    await fclick("Log Chicken wrap"); expect((await alertEl()).textContent).toContain("I couldn’t match that");
    expect(mocks.commitPanelDraft).not.toHaveBeenCalled();
    cleanup();
    mocks.postTurn.mockClear(); mocks.uploadPlanPhoto.mockClear(); mocks.readPlanPhoto.mockClear();
    mocks.readPlanPhoto.mockResolvedValueOnce({ kind: "ingredients", title: null, ingredients: ["eggs", "spinach"] }).mockResolvedValueOnce(PLATE);
    open(); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(1)); snap();
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
    expect(mocks.postTurn.mock.calls[1][0].planSource).toEqual({ title: null, ingredients: ["eggs", "spinach"] });
    await ftxt(/From your photo/); expect(btn("Cook from it instead").disabled).toBe(true);
    click("Log it instead"); expect(await screen.findByRole("heading", { name: "Log this as Meal 2?" })).toBeTruthy();
    expect(mocks.uploadPlanPhoto).toHaveBeenCalledTimes(1);
    expect([mocks.readPlanPhoto.mock.calls[1][1], mocks.readPlanPhoto.mock.calls[1][3]]).toEqual(["media/a/b.jpg", expect.objectContaining({ as: "plate" })]);
  });

  it("opens log mode camera-first, guards double taps, and toggles Ate something else", async () => {
    const { onLogged } = open("log");
    expect(dlg("Log Meal 2 · 12:30 pm")).toBeTruthy(); expect(btn(/Snap what you ate/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Quick picks" })).toBeNull();
    typeAndClick("What you had", "a turkey sandwich", "Send");
    await waitFor(() => expect(mocks.proposeDescribed).toHaveBeenCalledTimes(1));
    expect(mocks.proposeDescribed.mock.calls[0].slice(1)).toEqual(["a turkey sandwich", "meal-2", { date: "2026-09-26", time: "12:30" }]);
    await confirmReview(); await waitFor(() => expect(onLogged).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(mocks.postTurn).not.toHaveBeenCalled();
    cleanup();
    const hold = () => new Promise(() => {});
    mocks.proposeDescribed.mockReset().mockImplementation(hold);
    open("log"); fireEvent.change(box("What you had"), { target: { value: "a turkey sandwich" } });
    fireEvent.click(btn("Send")); fireEvent.click(btn("Send"));
    await waitFor(() => expect(mocks.proposeDescribed).toHaveBeenCalledTimes(1));
    cleanup();
    mocks.proposePlate.mockReset().mockImplementation(hold); mocks.readPlanPhoto.mockResolvedValueOnce(PLATE);
    open("log"); snap();
    const logIt = await fbtn("Check and log");
    expect(mocks.readPlanPhoto.mock.calls[0][3]).toMatchObject({ as: "plate" });
    fireEvent.click(logIt); fireEvent.click(logIt); await waitFor(() => expect(mocks.proposePlate).toHaveBeenCalledTimes(1));
    cleanup();
    mocks.proposeDescribed.mockClear(); mocks.commitPanelDraft.mockClear(); mocks.readPlanPhoto.mockResolvedValueOnce(MENU);
    open(); snap(); openPick("Grilled salmon", await screen.findByRole("list", { name: "Menu picks" }));
    const pick = await fbtn("Log Grilled salmon"); fireEvent.click(pick); fireEvent.click(pick);
    await waitFor(() => expect(mocks.proposeDescribed).toHaveBeenCalledTimes(1));
    expect(mocks.commitPanelDraft).not.toHaveBeenCalled();
    cleanup();
    const onAteElse = vi.fn();
    render(<MealCardFooter label="Meal 2" expanded controls="c" onToggle={vi.fn()} onAsk={vi.fn()} inlineSearch onAteElse={onAteElse} />);
    click("Ate something else for Meal 2"); expect(onAteElse).toHaveBeenCalledTimes(1);
    cleanup();
    render(<MealCardFooter label="Meal 2" expanded controls="c" onToggle={vi.fn()} onAsk={vi.fn()} inlineSearch />);
    expect(qbtn(/Ate something else/)).toBeNull();
  });
});

describe("Plan sheet documents (+), signals, and header/notices", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network"); })); });

  it("validates uploads locally, previews/places meal plans, and reads menu/recipe/other docs", async () => {
    open("log"); click("Add a photo or file");
    expect(qbtn("Take a photo")).toBeNull(); expect(btn("Upload a meal plan or document")).toBeTruthy();
    const input = document.querySelector('input[data-photo-input="document"]') as HTMLInputElement;
    expect([input.getAttribute("accept"), input.hasAttribute("capture")]).toEqual([DOCUMENT_ACCEPT, false]);
    expect(DOCUMENT_ACCEPT).toBe("image/*,application/pdf,.pdf,text/plain,.txt,text/csv,.csv");
    mocks.readPlanDocument.mockImplementation((...a: Parameters<typeof realRead>) => realRead(...a));
    uploadDoc(new File(["x"], "plan.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
    expect((await alertEl()).textContent).toContain(UNSUPPORTED_FILE);
    const big = new File(["%PDF-1.4"], "plan.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 3 * 1024 * 1024 + 1 });
    uploadDoc(big); await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("That PDF is over 3 MB"));
    expect(fetch).not.toHaveBeenCalled(); expect(mocks.applyCoachAction).not.toHaveBeenCalled();
    cleanup();
    open("plan", "2026-10-05"); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(1));
    click("Add a photo or file"); expect(btn("Take a photo") && btn("Upload a meal plan or document")).toBeTruthy();
    cleanup();
    mocks.readPlanDocument.mockClear();
    mocks.readPlanDocument.mockResolvedValueOnce(docPlan(2));
    const p = open("log", "2026-10-05"); uploadDoc(new File(["plan"], "plan.pdf", { type: "application/pdf" }));
    expect(await screen.findByRole("region", { name: "Meal plan" })).toBeTruthy();
    expect(mocks.readPlanDocument.mock.calls[0][2]).toEqual({ localDate: "2026-10-05", slot: "meal-2", slotTime: "12:30", targetKcal: 620 });
    expect(list("Plan days").textContent).toContain("Breakfast 07:30 · Lunch 12:30");
    expect(txt("For Meal 2: Lunch (Monday)") && txt("chicken breast 150 g · rice 158 g") &&
      txt("unicorn steak (100 g): Not found in the food list") && txt("Importing a whole plan is coming.")).toBeTruthy();
    expect(mocks.applyCoachAction).not.toHaveBeenCalled();
    click("Use for this meal"); await waitFor(() => expect(mocks.applyCoachAction).toHaveBeenCalledTimes(1));
    expect(mocks.applyCoachAction.mock.calls[0][0]).toMatchObject({ kind: "set_slot_meal", slot: "meal-2", date: "2026-10-05", title: "Lunch", flagged: [] });
    expect(mocks.applyCoachAction.mock.calls[0][0].items.map((i: { name: string; grams: number }) => [i.name, i.grams]))
      .toEqual([["chicken breast", 150], ["rice", 158]]);
    await waitFor(() => expect(p.onPlaced).toHaveBeenCalledTimes(1)); expect(p.onClose).toHaveBeenCalled();
    cleanup();
    const one = docPlan(1);
    mocks.readPlanDocument.mockResolvedValueOnce({ ...one, match: { ...one.match!, items: [], totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 } } });
    open("log", "2026-10-05"); uploadDoc(new File(["plan"], "plan.txt", { type: "text/plain" }));
    await screen.findByRole("region", { name: "Meal plan" });
    expect(qtxt("Importing a whole plan is coming.")).toBeNull(); expect(btn("Use for this meal").disabled).toBe(true);
    cleanup();
    mocks.postTurn.mockClear();
    mocks.readPlanDocument
      .mockResolvedValueOnce({ kind: "menu", title: null, ingredients: [], menu: [{ name: "Salmon plate", kcal: 590, protein: 40, carbs: 40, fat: 20, tip: null, check: null }] })
      .mockResolvedValueOnce({ kind: "recipe", title: "Lemon chicken", ingredients: ["chicken breast", "lemon"] })
      .mockResolvedValueOnce({ kind: "other" });
    open("plan", "2026-10-05"); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(1));
    uploadDoc(new File(["m"], "menu.pdf", { type: "application/pdf" }));
    await screen.findByRole("heading", { name: "Best picks for the 620 kcal left" }); expect(screen.queryByLabelText("Not right?")).toBeNull();
    uploadDoc(new File(["r"], "recipe.txt", { type: "text/plain" })); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
    expect(mocks.postTurn.mock.calls[1][0].planSource).toEqual({ title: "Lemon chicken", ingredients: ["chicken breast", "lemon"] });
    await ftxt(/From “Lemon chicken”/);
    uploadDoc(new File(["x"], "notes.txt", { type: "text/plain" }));
    await ftxt(/couldn’t find a meal plan, recipe or menu/);
  });

  it("emits food signals only for keyed selectable applied/skipped ideas at tap time", async () => {
    mocks.postTurn.mockReset().mockResolvedValue(coachReply([makeComposedMeal("Egg and rice bowl")]));
    open("plan", "2026-10-06"); await fclick("Not this: Egg and rice bowl");
    expect(mocks.sendFoodSignals).not.toHaveBeenCalled();
    cleanup();
    open("plan", "2026-10-06"); await fclick("Put it in Meal 2");
    await waitFor(() => expect(mocks.applyCoachAction).toHaveBeenCalled()); expect(mocks.sendFoodSignals).not.toHaveBeenCalled();
    cleanup();
    mocks.postTurn.mockReset().mockResolvedValue(coachReply([makeComposedMeal("First idea", {}, KEY_A), makeComposedMeal("Second idea", {}, "catalog:42")]));
    mocks.applyCoachAction.mockReset().mockResolvedValueOnce({ status: "failed", reason: "Try again." }).mockResolvedValueOnce({ status: "applied", token: {} });
    open("plan", "2026-10-06");
    const buttons = await screen.findAllByRole("button", { name: /^Put it in Meal 2$/ });
    fireEvent.click(buttons[0]); await waitFor(() => expect(mocks.applyCoachAction).toHaveBeenCalledTimes(1)); expect(mocks.sendFoodSignals).not.toHaveBeenCalled();
    fireEvent.click(buttons[1]); await waitFor(() => expect(mocks.sendFoodSignals).toHaveBeenCalledTimes(1));
    expect(mocks.sendFoodSignals.mock.calls[0][0][0]).toMatchObject({ surface: "plan_sheet", kind: "added", chosenKey: "catalog:42", offeredKeys: [KEY_A, "catalog:42"] });
    cleanup();
    mocks.sendFoodSignals.mockClear();
    mocks.postTurn.mockReset().mockResolvedValue(coachReply([
      makeComposedMeal("A", {}, KEY_A), makeComposedMeal("B", {}, "catalog:42"), makeComposedMeal("C", { flagged: ["egg allergy"] }, "catalog:99"),
    ]));
    open("plan", "2026-10-06"); await fclick("Not this: A"); expect(qtxt("C")).toBeNull(); await fclick("Not this: B");
    const [e1] = mocks.sendFoodSignals.mock.calls[0][0], [e2] = mocks.sendFoodSignals.mock.calls[1][0];
    expect(e1).toMatchObject({ surface: "plan_sheet", kind: "not_this", chosenKey: KEY_A, offeredKeys: [KEY_A, "catalog:42"], occasion: "lunch" });
    expect([e1.slateId, e1.offeredKeys]).toEqual([e2.slateId, e2.offeredKeys]);
    cleanup();
    mocks.sendFoodSignals.mockClear(); mocks.foodSignal.mockClear();
    mocks.postTurn.mockReset().mockResolvedValue(coachReply([makeComposedMeal("Egg and rice bowl", {}, KEY_A)]));
    const gate = deferred<{ status: string; token: Record<string, never> }>();
    mocks.applyCoachAction.mockReset().mockImplementation(() => gate.promise);
    open("plan", "2026-10-06"); const put = await fbtn("Put it in Meal 2");
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-06T23:59:30Z")); fireEvent.click(put);
    vi.setSystemTime(new Date("2026-10-07T00:00:30Z")); gate.resolve({ status: "applied", token: {} });
    await vi.waitFor(() => expect(mocks.sendFoodSignals).toHaveBeenCalledTimes(1));
    expect((mocks.foodSignal.mock.calls[0][1] as Date).toISOString()).toBe("2026-10-06T23:59:30.000Z");
  });

  it("renders PlanSheetHeader chips/modes and converts sheet messages into toned Notices", async () => {
    const t = { kcal: 111.4, protein: 37, carbs: 12.6, fat: 4 };
    expect(["07:30", "12:30", "15:30", "19:00", "23:30"].map((tm) => mealTitle(slotMealType("meal-1", tm))))
      .toEqual(["Breakfast", "Lunch", "Snack", "Dinner", "Late meal"]);
    expect(slotMealType("snack-1", "08:00")).toBe("snack");
    const h = render(<PlanSheetHeader mode="plan" label="Meal 1" slot="meal-1" time="08:00" clock="8:00 am" target={t} />);
    expect(h.container.querySelector(".plan-head")!.getAttribute("data-meal")).toBe("breakfast");
    expect(txt("Plan · Meal 1").className).toMatch(/text-overline.*uppercase.*text-section/);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Breakfast8:00 am");
    expect(screen.getByRole("heading", { level: 2 }).className).toContain("font-display");
    const chips = Array.from(list("Target for this meal").querySelectorAll("li"));
    expect(chips.map((c) => Array.from(c.querySelectorAll('[aria-hidden="true"]'), (p) => p.textContent).join(" ")))
      .toEqual(["111 kcal", "37g PRO", "13g CAR", "4g FAT"]);
    expect(chips.map((c) => c.querySelector(".sr-only")!.textContent)).toEqual(["111 calories", "37 grams protein", "13 grams carbs", "4 grams fat"]);
    expect(chips.map((c) => c.querySelector('[aria-hidden="true"]')!.className.split(" ").at(-1)))
      .toEqual(["kcal", "macro-ink-protein", "macro-ink-carbs", "macro-ink-fat"]);
    expect(h.container.querySelector(".plan-head-glyph svg")!.getAttribute("aria-hidden")).toBe("true");
    cleanup();
    const l = render(<PlanSheetHeader mode="log" label="Meal 3" slot="meal-3" time="19:00" clock="7:00 pm" target={undefined} />);
    expect(l.container.querySelector(".plan-head")!.getAttribute("data-meal")).toBe("dinner");
    expect(txt("Log · Meal 3") && txt("Your targets will appear after your profile is ready")).toBeTruthy();
    cleanup();
    open("plan", "2026-10-04", slotAt("08:00"), t); expect(dlg("Plan Meal 1 · 8:00 am")).toBeTruthy();
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalled());
    cleanup();
    open("log", "2026-10-04", slotAt("12:30"), t); expect(dlg("Log Meal 1 · 12:30 pm")).toBeTruthy();
    cleanup();
    mocks.postTurn.mockResolvedValue(coachReply([], LABELS_HIDDEN_MESSAGE, "t"));
    const n1 = open("plan", "2026-10-04", slotAt("08:00"), t); await ftxt(LABELS_HIDDEN_MESSAGE);
    expect(n1.container.querySelector('.notice[data-tone="attention"]')!.textContent)
      .toBe(`${LABELS_HIDDEN_MESSAGE}Tap another pick or tell me what you’d like.`);
    cleanup();
    mocks.postTurn.mockResolvedValue(coachReply([], NO_MEAL_FIT_MESSAGE, "t"));
    const n2 = open("plan", "2026-10-04", slotAt("08:00"), t); await ftxt(NO_MEAL_FIT_MESSAGE);
    expect(n2.container.querySelector('.notice[data-tone="neutral"]')!.textContent).toContain(NO_MEAL_FIT_MESSAGE);
    cleanup();
    mocks.postTurn.mockResolvedValue(coachReply([], "Here you go.", "t"));
    const n3 = open("plan", "2026-10-04", slotAt("08:00"), t); await ftxt("No ready meal options yet");
    expect(txt("Here you go.").tagName).toBe("P");
    expect(n3.container.querySelector('.notice[data-tone="neutral"]')!.textContent).toBe("No ready meal options yetTap another pick or tell me what you’d like.");
    cleanup();
    mocks.postTurn.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(coachReply([], "Here you go.", "t"));
    const n4 = open("plan", "2026-10-04", slotAt("08:00"), t);
    expect((await alertEl()).getAttribute("data-tone")).toBe("error");
    expect(n4.container.querySelector(".notice .btn-ink")!.textContent).toBe("Try again");
    click("Try again"); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
  });
});
