// @vitest-environment jsdom
/** Foods recipe widget: quick chips, catalog carousel, ask box, photo privacy notice, account changes. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { bindAccount } from "@/lib/device/account";
import { fly, resetFlightsForTests } from "@/components/single-flight";
import { ACCOUNT_2, btn, click, ENABLED, group, has, makeDeferred, makeList, makeRecipe, makeTurnAnswer,
  qBtn, qRegion, re, region, tap } from "./_fixtures";

const m = vi.hoisted(() => ({ postTurn: vi.fn(), search: vi.fn(), logDescribed: vi.fn(),
  proposeDescribed: vi.fn(), commitPanelDraft: vi.fn() }));
vi.mock("@/lib/coach-client", async (orig) => ({ ...(await orig<typeof import("@/lib/coach-client")>()), postTurn: m.postTurn }));
vi.mock("@/lib/recipe-catalog-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/recipe-catalog-client")>()), searchCatalogRecipes: m.search }));
vi.mock("@/lib/plan/photo-log", async (orig) => ({ ...(await orig<typeof import("@/lib/plan/photo-log")>()),
  logDescribed: m.logDescribed, proposeDescribed: m.proposeDescribed, commitPanelDraft: m.commitPanelDraft }));
vi.mock("@/lib/resolve", async (orig) => ({ ...(await orig<typeof import("@/lib/resolve")>()),
  resolveDay: () => ({ targets: { kcal: 2000, protein: 150, carbs: 200, fat: 60 },
    consumed: { kcal: 1400, protein: 100, carbs: 150, fat: 40 }, slots: [{ slot: "meal-1", time: "00:00", label: "Meal 1" }] }) }));
vi.mock("@/components/RecipePlanFlow", () => ({ default: ({ recipe }: { recipe: { name: string } }) => <p>Planning {recipe.name}</p> }));
vi.mock("@/components/CatalogRecipeResults", () => ({ default: ({ recipes }: { recipes: { name: string }[] }) =>
  <ul aria-label="Catalog matches">{recipes.map((r) => <li key={r.name}>{r.name}</li>)}</ul> }));
vi.mock("@/components/RecipeSheet", async () => {
  const { useSheetPresentation } = await import("@/components/Sheet");
  return { default: function Editor() {
    return <div data-testid="recipe-editor" data-presentation={useSheetPresentation()}>Recipe name</div>;
  } };
});
import RecipeHub from "@/components/recipes-hub/RecipeHub";
import { hubApplyPrefix } from "@/components/recipes-hub/HubAnswer";

const hubRecipe = (name: string, kcal: number | null, protein: number) => makeRecipe(name, {
  cuisine: "Italian", totalMinutes: 25, effort: "minimal", servings: 4, ingredients: [], steps: [{ seq: 1, text: "Boil the water." }],
  nutritionPerServing: { kcal: { value: kcal, status: kcal === null ? "unknown" : "known", sourceRevisionId: null },
    protein: { value: protein, status: "known", sourceRevisionId: null },
    carbs: { value: 40, status: "known", sourceRevisionId: null }, fat: { value: 18, status: "known", sourceRevisionId: null } },
  source: { author: "x", sourceUrl: null, rightsKind: "original", rightsRecord: "x", sourceRevision: "1", kitchenTested: true },
});
const RECIPES = [hubRecipe("Beef lasagna", 520, 38), hubRecipe("Steak and potatoes", 760, 55), hubRecipe("Mystery stew", null, 20)];
const mountHub = (access = ENABLED, onClose = () => {}) => render(<RecipeHub access={access} onClose={onClose} onSaved={() => {}} />);
const field = () => screen.getByRole("textbox", { name: "Ask about recipes" }) as HTMLInputElement;
const qMatches = () => screen.queryByRole("list", { name: "Catalog matches" });
const ask = async (text: string) => {
  fireEvent.change(field(), { target: { value: text } }); await act(async () => { fireEvent.submit(field().form!); });
};
const expectChanged = () => expect(screen.getAllByText("Account changed. Close and reopen.").length).toBeGreaterThan(0);

beforeEach(async () => {
  resetFlightsForTests(); await resetTestAccount();
  m.postTurn.mockReset().mockResolvedValue(makeTurnAnswer("Here are a few.")); m.search.mockReset().mockResolvedValue(makeList(...RECIPES));
  m.logDescribed.mockReset().mockResolvedValue({ ok: true, date: "2026-10-03" });
  m.proposeDescribed.mockReset().mockResolvedValue({ ok: false, message: "Nothing matched to log." }); m.commitPanelDraft.mockReset();
});
afterEach(cleanup);
describe("the recipe widget", () => {
  it("leads with six quick actions, close button, and remaining summary", () => {
    mountHub();
    expect([within(group("Quick actions")).getAllByRole("button").map((c) => c.textContent), btn("Close").tagName,
      Boolean(screen.getByText(/About 600 kcal · 50 g protein left today/))]).toEqual([
      ["Suggest a recipe", "High protein", "Under 30 min", "Comfort food", "Use what I have", "Build my own"], "BUTTON", true]);
  });
  it("shows swipeable catalog cards with fit tags and opens one in place to adjust portion", async () => {
    mountHub(); const box = await screen.findByRole("region", { name: "Recipe catalog" });
    expect(m.search).toHaveBeenCalledWith({ query: "", limit: 25 }, expect.anything());
    const buttons = within(box).getAllByRole("button", { expanded: false });
    const cards = buttons.map((b) => b.closest("[data-recipe-card]") as HTMLElement);
    expect([buttons.length, cards[0].querySelector(".kcal")?.textContent, cards[0].querySelector("img")?.getAttribute("src"),
      cards[1].textContent, cards[2].textContent]).toEqual([3, "520", has("pasta"), has("~160 kcal over"),
      expect.not.stringMatching(/Fits today|over/)]);
    for (const s of ["Beef lasagna", "520kcal", "38g", "Fits today"]) expect(cards[0].textContent).toContain(s);
    click(buttons[0]); expect(within(box).getByRole("group", { name: "Beef lasagna" })).toBeTruthy();
    click(await screen.findByRole("button", { name: "Adjust portion" })); expect(screen.getByText("Planning Beef lasagna")).toBeTruthy();
  });
  it("hides the catalog and explains why without recipe access", () => {
    mountHub({ enabled: false, loading: false });
    expect([qRegion("Recipe catalog"), Boolean(screen.getByText(/Shared recipes are coming soon for your account/)),
      m.search.mock.calls.length]).toEqual([null, true, 0]);
  });
  it("sends a typed ask as a recipes-surface turn, catalog matches first", async () => {
    m.postTurn.mockResolvedValue(makeTurnAnswer("Two Italian dishes fit.", { composed: [{
      wish: "Chicken pesto pasta", slot: null, fitsTarget: true, flagged: [],
      totals: { kcal: 550, protein: 45, carbs: 50, fat: 15 }, target: { kcal: 600, protein: 50, carbs: 50, fat: 20 },
      items: [{ name: "chicken breast", grams: 150, foodRefId: "f1", verdict: "allowed" }] }] }));
    mountHub(); const text = "I feel like Italian, is there anything I can have without going over?"; await ask(text);
    expect([m.postTurn.mock.calls.length, m.postTurn.mock.calls[0][0]]).toEqual([1, expect.objectContaining({ surface: "recipes", text })]);
    expect(m.search).toHaveBeenCalledWith(expect.objectContaining({ query: text }), expect.anything());
    await screen.findByText("Two Italian dishes fit.");
    const matches = screen.getByRole("list", { name: "Catalog matches" }), meals = region("Meals that fit");
    expect([Boolean(matches.compareDocumentPosition(meals) & Node.DOCUMENT_POSITION_FOLLOWING),
      Boolean(within(meals).getByText("Chicken pesto pasta"))]).toEqual([true, true]);
  });
  it("turns a chip into a recipes-surface turn with its own need", async () => {
    mountHub(); await tap("Under 30 min");
    expect([m.postTurn.mock.calls[0][0], m.search.mock.calls.at(-1)?.[0], btn("Under 30 min").getAttribute("aria-pressed")])
      .toEqual([expect.objectContaining({ surface: "recipes", text: re(/under 30 minutes/) }),
        expect.objectContaining({ maxMinutes: 30 }), "true"]);
  });
  it("exposes rear camera and upload inputs plus photo privacy notice", () => {
    const { container } = mountHub();
    expect([qBtn("Take a photo"), Boolean(screen.getByText(/keep medicines, prescriptions and labels/i))]).toEqual([null, true]);
    click("Add a photo or file");
    expect([btn("Take a photo").tagName, btn("Upload a photo").tagName,
      Boolean(screen.getByText(/keep medicines, prescriptions and labels/i))]).toEqual(["BUTTON", "BUTTON", true]);
    for (const kind of ["camera", "upload"]) {
      const input = container.querySelector<HTMLInputElement>(`input[data-photo-input="${kind}"]`)!;
      expect([input.accept, input.hasAttribute("capture")]).toEqual(["image/*", false]);
    }
  });
  it("rotates placeholder phrasings and opens Build my own inline", () => {
    vi.useFakeTimers();
    try {
      mountHub(); expect(field().placeholder).toBe("I feel like Italian…");
      act(() => { vi.advanceTimersByTime(3500); }); expect(field().placeholder).toBe("Something hearty, it’s cold");
      act(() => { vi.advanceTimersByTime(3500); }); expect(field().placeholder).toBe("How much lasagna can I have?");
    } finally { vi.useRealTimers(); }
    click("Build my own"); const editor = screen.getByTestId("recipe-editor");
    expect([editor.getAttribute("data-presentation"), region("New recipe").contains(editor),
      screen.queryByRole("textbox", { name: "Ask about recipes" })]).toEqual(["attached", true, null]);
  });
  it("sends a report of too much medicine to the coach, and neither logs it nor looks for recipes", async () => {
    mountHub();
    m.search.mockClear();
    await ask("I had my metformin twice");
    expect(m.postTurn).toHaveBeenCalledWith(expect.objectContaining({ text: "I had my metformin twice", surface: "recipes" }), expect.anything());
    expect(m.search.mock.calls).toEqual([]);
    expect(m.proposeDescribed).not.toHaveBeenCalled();
  });

  it("checks a meal already eaten before logging, sending no coach turn (U23)", async () => {
    mountHub(); await ask("I had two slices of the lasagna");
    expect([m.postTurn.mock.calls.length, m.proposeDescribed.mock.calls.length,
      Boolean(screen.getByText("Log “I had two slices of the lasagna” to Meal 1?"))]).toEqual([0, 0, true]);
    await tap("Check it");
    expect([m.proposeDescribed.mock.calls.length, m.proposeDescribed.mock.calls[0].slice(1, 3),
      m.logDescribed.mock.calls.length, m.commitPanelDraft.mock.calls.length])
      .toEqual([1, ["I had two slices of the lasagna", "meal-1"], 0, 0]);
    await waitFor(() => expect(screen.getByText("Nothing matched to log.")).toBeTruthy());
  });
  it("answers a portion question and checks its portion before logging", async () => {
    m.postTurn.mockResolvedValue(makeTurnAnswer("About 1 slice (~350 g, ~520 kcal) fits; 2 slices puts you ~300 kcal over.",
      { suggestions: [{ foodRefId: "f", name: "lasagna", grams: 350, reason: null, verdict: "allowed" }] }));
    mountHub(); await ask("A friend is coming over and cooking lasagna, how much can I eat?");
    expect(m.postTurn.mock.calls[0][0]).toMatchObject({ surface: "recipes" });
    await screen.findByText(/About 1 slice/); expect(m.proposeDescribed).not.toHaveBeenCalled(); await tap("Check it");
    expect([m.proposeDescribed.mock.calls[0][1], m.logDescribed.mock.calls.length]).toEqual(["350 g lasagna", 0]);
  });
});
describe("the recipe widget across an account change (audit r4)", () => {
  it("keeps Close disabled while a composed meal is saving", async () => {
    const pending = makeDeferred<void>(); void fly(`${hubApplyPrefix(TEST_USER)}a1`, () => pending.promise);
    mountHub(ENABLED, vi.fn()); expect(btn("Close").disabled).toBe(true);
    await act(async () => { pending.resolve(); }); expect(btn("Close").disabled).toBe(false);
  });
  it("drops an ask's catalog matches that land after the account changed", async () => {
    const pending = makeDeferred<ReturnType<typeof makeList>>(), turn = makeDeferred<ReturnType<typeof makeTurnAnswer>>();
    mountHub(); await screen.findByRole("region", { name: "Recipe catalog" });
    m.search.mockReturnValueOnce(pending.promise); m.postTurn.mockReturnValueOnce(turn.promise);
    await ask("Something Italian"); bindAccount(ACCOUNT_2);
    await act(async () => { pending.resolve(makeList(...RECIPES)); });
    await act(async () => { turn.resolve(makeTurnAnswer("Here.")); }); expect(qMatches()).toBeNull();
  });
  it("never paints a carousel read from a stale account and drops settled views on change", async () => {
    const pending = makeDeferred<ReturnType<typeof makeList>>(); m.search.mockReturnValueOnce(pending.promise);
    mountHub(); bindAccount(ACCOUNT_2); await act(async () => { pending.resolve(makeList(...RECIPES)); });
    expect(qRegion("Recipe catalog")).toBeNull(); expectChanged();
    cleanup(); await resetTestAccount(); m.search.mockResolvedValue(makeList(...RECIPES)); mountHub();
    await screen.findByRole("region", { name: "Recipe catalog" }); await ask("Something Italian");
    expect(qMatches()).toBeTruthy(); act(() => { bindAccount(ACCOUNT_2); });
    expect([qRegion("Recipe catalog"), qMatches()]).toEqual([null, null]); expectChanged();
  });
});
