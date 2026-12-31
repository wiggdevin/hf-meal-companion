// @vitest-environment jsdom
/** Settings › Cuisines and country (Phase 18 W5), Your taste card, and taste dislike remove/Undo flows. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultSettings } from "@/lib/store";
import type { ProfileDietPrefs } from "@/lib/sync/user-settings";
import type { Settings } from "@/lib/types";

const place = vi.hoisted(() => ({ savePlaceSetting: vi.fn(async () => {}) }));
const taste = vi.hoisted(() => ({
  enabled: vi.fn<() => Promise<"enabled" | "disabled" | "unknown">>(async () => "disabled"), request: vi.fn() }));
const sync = vi.hoisted(() => ({ applyServerUserSettings: vi.fn(async () => true) }));
vi.mock("@/lib/profile/cuisines-client", () => ({ savePlaceSetting: place.savePlaceSetting }));
vi.mock("@/lib/profile/taste-enabled-client", () => ({ readTasteChipsEnabled: taste.enabled }));
vi.mock("@/lib/profile/prefs-client", () => ({ requestTasteChips: taste.request }));
vi.mock("@/lib/sync/client", () => ({ applyServerUserSettings: sync.applyServerUserSettings }));
vi.mock("@/components/ui/GlassSelect", () => ({
  default: ({ value, onChange, options, "aria-label": label }: {
    value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; "aria-label": string;
  }) => <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>,
}));

const { default: CuisinesSection } = await import("@/components/settings/CuisinesSection");
const settingsWith = (extra: Partial<Settings>): Settings => ({ ...defaultSettings(), ...extra });
const dislikesOf = (dislikes: string[]): ProfileDietPrefs => ({ taste: { dislikes } }) as unknown as ProfileDietPrefs;
const renderSection = (extra: Partial<Settings>) => render(<CuisinesSection settings={settingsWith(extra)} />);
const renderDislikes = (dislikes: string[]) => renderSection({ dietPrefs: dislikesOf(dislikes) });
const btn = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(btn(name));
const clickAsync = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const hasText = (text: string) => expect(screen.getByText(text)).toBeTruthy();
const lacksText = (text: string) => expect(screen.queryByText(text)).toBeNull();
const settled = (text: string) => waitFor(() => hasText(text));
const removeBtn = (food = "Okra") => btn(`Remove ${food} from your taste dislikes`);
const json = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const callOf = (mock: ReturnType<typeof vi.fn>, i: number) => mock.mock.calls[i] as unknown as [string, RequestInit];
const bodyOf = (mock: ReturnType<typeof vi.fn>, i: number) => JSON.parse(String(callOf(mock, i)[1].body));
const fetchSeq = (...impls: Array<() => Promise<Response>>) => impls.reduce((m, fn) => m.mockImplementationOnce(fn), vi.fn());
const calls = (m: ReturnType<typeof vi.fn>, n: number) => waitFor(() => expect(m).toHaveBeenCalledTimes(n));
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); taste.enabled.mockResolvedValue("disabled"); });

describe("Settings › Cuisines and country", () => {
  it("shows nothing chosen and saves picked cuisines in vocabulary order", async () => {
    renderSection({ cuisines: ["korean"] });
    expect(btn("Korean").getAttribute("aria-pressed")).toBe("true");
    click("Korean"); hasText("0 of 6 chosen.");
    await waitFor(() => expect(place.savePlaceSetting).toHaveBeenLastCalledWith({ cuisines: [] }));
    click("Japanese"); click("Italian");
    await waitFor(() => expect(place.savePlaceSetting).toHaveBeenLastCalledWith({ cuisines: ["italian", "japanese"] }));
  });
  it("with six chosen, keeps the rest disabled until one is turned off", () => {
    renderSection({ cuisines: ["american", "italian", "chinese", "japanese", "korean", "african"] });
    hasText("6 of 6 chosen. Turn one off to pick another.");
    expect([btn("Caribbean").hasAttribute("disabled"), btn("Korean").hasAttribute("disabled")]).toEqual([true, false]);
    click("Korean"); expect(btn("Caribbean").hasAttribute("disabled")).toBe(false);
  });
  it("saves a country chosen from the list, and Prefer not to say clears it", async () => {
    renderSection({ countryCode: null });
    const country = screen.getByRole("combobox", { name: "Country" }) as HTMLSelectElement;
    expect([country.value, country.options[0].textContent, country.options[1].textContent])
      .toEqual(["", "Prefer not to say", "United States"]);
    fireEvent.change(country, { target: { value: "US" } });
    await waitFor(() => expect(place.savePlaceSetting).toHaveBeenLastCalledWith({ countryCode: "US" }));
    fireEvent.change(country, { target: { value: "" } });
    await waitFor(() => expect(place.savePlaceSetting).toHaveBeenLastCalledWith({ countryCode: null }));
    expect(screen.getByText(/what people in the United States often eat, unless you choose another country/)).toBeTruthy();
  });
  it("shows a cuisine added on another device after its edit settles and keeps it on the next tap", async () => {
    const { rerender } = renderSection({ cuisines: ["korean"] });
    click("Japanese"); await calls(place.savePlaceSetting, 1);
    rerender(<CuisinesSection settings={settingsWith({ cuisines: ["japanese", "korean", "caribbean"] })} />);
    expect(btn("Caribbean").getAttribute("aria-pressed")).toBe("true");
    click("Italian"); await calls(place.savePlaceSetting, 2);
    expect(place.savePlaceSetting).toHaveBeenLastCalledWith({ cuisines: ["italian", "japanese", "korean", "caribbean"] });
  });
});

describe("Settings › Your taste card", () => {
  it.each([
    ["flag off, no dislikes", "disabled", [], false, false],
    ["flag off, stored dislikes", "disabled", ["f:Okra"], true, false],
    ["flag enabled, no dislikes", "enabled", [], true, true],
  ] as const)("%s", async (_, flag, dislikes, cardShown, fieldShown) => {
    taste.enabled.mockResolvedValue(flag);
    const { container } = renderDislikes([...dislikes]);
    await calls(taste.enabled, 1);
    expect([Boolean(screen.queryByText("Your taste")), Boolean(screen.queryByLabelText("A taste, in your own words"))])
      .toEqual([cardShown, fieldShown]);
    if (!cardShown) expect(container.querySelector("legend")?.textContent).not.toBe("Your taste");
    if (dislikes.length) { expect(screen.getByRole("group", { name: "Your current taste dislikes" })).toBeTruthy(); hasText("Okra"); }
  });
  it("hides the whole card once the field learns the flag went off mid-session", async () => {
    taste.enabled.mockResolvedValue("enabled"); taste.request.mockResolvedValue({ ok: false, reason: "disabled" });
    renderDislikes([]);
    const field = await screen.findByLabelText("A taste, in your own words");
    fireEvent.change(field, { target: { value: "cilantro" } }); fireEvent.blur(field);
    await waitFor(() => lacksText("Your taste"));
    expect(screen.queryByLabelText("A taste, in your own words")).toBeNull();
  });
});

describe("Settings › remove one taste dislike (Followups #1)", () => {
  const UNDO_URL = "/api/profile/taste/dislikes/remove/undo";
  const ROW = { rev: 9, diet_prefs: { taste: { dislikes: [] } } };
  const ROW_OKRA = { rev: 10, diet_prefs: { taste: { dislikes: ["f:Okra"] } } };
  const removed = (status = "removed", actionId = "a1") => json(200, { status, actionId, key: "f:Okra", settings: ROW });
  const undone = (status = "undone", settings: { rev: number; diet_prefs: { taste: { dislikes: string[] } } } = ROW) =>
    json(200, { status, actionId: "a1", key: "f:Okra", restored: true, capped: false, settings });
  const failed = () => json(502, { error: "taste_dislike_remove_failed", message: "That did not save. Try again." });
  const rerenderDislikes = (rerender: ReturnType<typeof render>["rerender"], dislikes: string[]) =>
    rerender(<CuisinesSection settings={settingsWith({ dietPrefs: dislikesOf(dislikes) })} />);
  const start = (fetchImpl: ReturnType<typeof vi.fn>, dislikes = ["f:Okra"]) => {
    vi.stubGlobal("fetch", fetchImpl); const view = renderDislikes(dislikes); fireEvent.click(removeBtn()); return view;
  };
  beforeEach(() => { bindAccount("22222222-2222-4222-8222-222222222222"); });
  afterEach(unbindAccount);

  it("sends remove, applies row, keeps Undo toast across rerender, and Undo replays action id", async () => {
    const fetchImpl = fetchSeq(removed(), undone());
    const { rerender } = start(fetchImpl);
    await waitFor(() => expect(sync.applyServerUserSettings).toHaveBeenCalledWith(expect.anything(), ROW));
    hasText("Removed."); rerenderDislikes(rerender, []); lacksText("Okra"); hasText("Removed.");
    click("Undo"); await calls(fetchImpl, 2);
    rerenderDislikes(rerender, ["f:Okra"]); hasText("Okra");
    expect(callOf(fetchImpl, 0)[0]).toBe("/api/profile/taste/dislikes/remove");
    expect([callOf(fetchImpl, 1)[0], bodyOf(fetchImpl, 1)]).toEqual([UNDO_URL, { actionId: "a1" }]);
  });
  it("keeps the pill on failed remove and reuses the same action id on retry", async () => {
    const fetchImpl = fetchSeq(failed(), removed("removed", "server-id"));
    start(fetchImpl); await settled("That did not save. Try again."); hasText("Okra");
    fireEvent.click(removeBtn()); await calls(fetchImpl, 2);
    expect(bodyOf(fetchImpl, 1).actionId).toBe(bodyOf(fetchImpl, 0).actionId);
  });
  it("ignores a synchronous double tap on the same pill before pending renders", async () => {
    const fetchImpl = vi.fn(removed());
    start(fetchImpl); fireEvent.click(removeBtn()); await settled("Removed.");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["disappears when dropped", ["f:Okra"], [], false],
    ["reappears when reintroduced", [], ["f:Okra"], true],
  ])("pill %s by a later prop with no remove/undo", (_, initial, next, visible) => {
    const { rerender } = renderDislikes(initial);
    expect(Boolean(screen.queryByText("Okra"))).toBe(!visible);
    rerenderDislikes(rerender, next);
    expect(Boolean(screen.queryByText("Okra"))).toBe(visible);
  });
  it("allows only one remove/undo in flight per section and keeps the first pill's action id", async () => {
    let resolveFirst!: (res: Response) => void;
    const fetchImpl = fetchSeq(() => new Promise<Response>((r) => { resolveFirst = r; }), undone());
    start(fetchImpl, ["f:Okra", "f:Mango"]); fireEvent.click(removeBtn("Mango"));
    expect(fetchImpl).toHaveBeenCalledTimes(1); hasText("Mango");
    resolveFirst(await removed()()); await settled("Removed."); hasText("Mango");
    click("Undo"); await calls(fetchImpl, 2);
    expect([callOf(fetchImpl, 1)[0], bodyOf(fetchImpl, 1)]).toEqual([UNDO_URL, { actionId: "a1" }]);
  });
  it("shows 'Already removed.' with no Undo when remove answers already_gone", async () => {
    start(vi.fn(removed("already_gone"))); await settled("Already removed.");
    lacksText("Removed."); expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
  it("offers Try again on failed Undo, re-sending the same action id", async () => {
    const fetchImpl = fetchSeq(removed(), failed(), undone("undone", ROW_OKRA));
    start(fetchImpl); await clickAsync("Undo");
    const retry = await screen.findByRole("button", { name: "Try again" });
    hasText("That did not save. Try again."); fireEvent.click(retry); await settled("Back.");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect([bodyOf(fetchImpl, 1), bodyOf(fetchImpl, 2)]).toEqual([{ actionId: "a1" }, { actionId: "a1" }]);
  });
  it("does not say 'Back.' on already_undone without the key in the returned row", async () => {
    start(fetchSeq(removed(), failed(), undone("already_undone", ROW)));
    await clickAsync("Undo"); await clickAsync("Try again");
    await settled("Not restored — it was changed since."); lacksText("Back.");
  });
});
