// @vitest-environment jsdom
/** Render and Favor-action spec for `EatenOften` (components/EatenOften.tsx). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { btn, qBtn, remount } from "./_kit";

const { loadTasteMock, favorMock, syncMock, revisionMock } = vi.hoisted(() => ({
  loadTasteMock: vi.fn(), favorMock: vi.fn(), syncMock: vi.fn(), revisionMock: vi.fn(),
}));
vi.mock("@/lib/foods/taste-client", async (orig) => ({ ...(await orig<typeof import("@/lib/foods/taste-client")>()), loadTaste: (...a: unknown[]) => loadTasteMock(...a) }));
vi.mock("@/lib/foods/favor-client", async (orig) => ({ ...(await orig<typeof import("@/lib/foods/favor-client")>()), favorTasteKey: (...a: unknown[]) => favorMock(...a) }));
vi.mock("@/lib/sync/client", async (orig) => ({ ...(await orig<typeof import("@/lib/sync/client")>()), syncOnce: (...a: unknown[]) => syncMock(...a) }));
vi.mock("@/lib/foods/rules-epoch", async (orig) => ({ ...(await orig<typeof import("@/lib/foods/rules-epoch")>()), noteRulesRevision: (...a: unknown[]) => revisionMock(...a) }));

const { default: EatenOften } = await import("@/components/EatenOften");
const { FAVOR_COPY } = await import("@/lib/foods/favor-client");
const { TASTE_RULE_REVIEW_COPY } = await import("@/lib/foods/taste-client");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const row = (over: { key?: string; name?: string; days180?: number; lastOn?: string; favored?: boolean; favorable?: boolean; estimated?: boolean } = {}) => ({
  key: over.key ?? "u:oats", name: over.name ?? "Oats", days180: over.days180 ?? 5, lastOn: over.lastOn ?? "2026-10-03",
  favored: over.favored ?? false, favorable: over.favorable ?? false, h: 1, q: 0,
  provenance: { match: "universe" as const, estimated: over.estimated ?? false, sources: { log: 1, recipe: 0, tick: 0, mixed_dish: 0 },
    collapsed: 0, choices: { swap_pick: 0, plan_add: 0, shopping_manual: 0 } },
});
const ok = (...items: ReturnType<typeof row>[]) => ({ status: "ok", items });
const status = () => screen.getByRole("status").textContent;
const mountReady = (answer: unknown) => {
  loadTasteMock.mockResolvedValue(answer); unbindAccount(); markAccountReady(bindAccount(USER_ID)); return remount(<EatenOften />);
};
const mountOats = async () => { mountReady(ok(row({ favorable: true }))); return screen.findByRole("button", { name: "Add Oats to Favorites" }); };

beforeEach(() => { loadTasteMock.mockReset(); favorMock.mockReset(); syncMock.mockReset().mockResolvedValue(undefined); revisionMock.mockReset(); });
afterEach(() => { cleanup(); unbindAccount(); });

describe("EatenOften", () => {
  it("stays idle before ready, hides on unavailable/empty, and shows rule review copy on 409", async () => {
    render(<EatenOften />); expect(loadTasteMock).not.toHaveBeenCalled();
    for (const ans of [{ status: "unavailable" }, ok()]) {
      const { container } = mountReady(ans);
      await waitFor(() => expect(loadTasteMock).toHaveBeenCalled());
      expect(container.firstChild).toBeNull(); loadTasteMock.mockClear();
    }
    mountReady({ status: "rule_review", message: TASTE_RULE_REVIEW_COPY });
    expect(await screen.findByText(TASTE_RULE_REVIEW_COPY)).toBeTruthy();
  });
  it("preserves order, day copy, estimated tag, grouped by aisle headers, six-row Disclosure, Favor gating, and sync re-read", async () => {
    mountReady(ok(row({ key: "u:a", name: "Apple", days180: 1 }), row({ key: "u:b", name: "Rice", days180: 5, lastOn: "2026-09-20", estimated: true })));
    await screen.findByText("Often eaten");
    expect(screen.getByText("From the last 6 months")).toBeTruthy();
    expect(screen.getAllByText(/Eaten on/).map((n) => n.textContent)).toEqual(["Eaten on 1 day", "Eaten on 5 days"]);
    expect(screen.getByText("Apple").compareDocumentPosition(screen.getByText("Rice")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryAllByText("Estimated")).toHaveLength(1);
    const aisles = mountReady(ok(row({ key: "u:r", name: "White rice, cooked" }), row({ key: "u:a", name: "Acorn squash, baked" })));
    await screen.findByText("Acorn squash, baked");
    expect([...aisles.container.querySelectorAll("[data-aisle]")].map((n) => n.getAttribute("data-aisle"))).toEqual(["produce", "grains"]);
    mountReady(ok(...Array.from({ length: 7 }, (_, i) => row({ key: `u:f${i}`, name: `Food ${i}` }))));
    await screen.findByText("Food 0");
    const toggle = screen.getByText("Show all 7").closest("button")!;
    const panel = document.getElementById(toggle.getAttribute("aria-controls") ?? "")!;
    expect(panel.hasAttribute("inert") && within(panel).getByText("Food 6") !== null).toBe(true);
    expect(document.querySelector(".overflow-y-auto, .overflow-auto")).toBeNull();
    fireEvent.click(toggle); expect(panel.hasAttribute("inert")).toBe(false);
    cleanup(); loadTasteMock.mockClear();
    mountReady(ok(row({ key: "u:a", name: "Apple", favorable: true }), row({ key: "u:b", name: "Banana", favorable: true, favored: true }), row({ key: "u:c", name: "Cocoa" })));
    await screen.findByText("Apple");
    expect(btn("Add Apple to Favorites")).toBeTruthy();
    expect(qBtn("Add Banana to Favorites") ?? qBtn("Add Cocoa to Favorites")).toBeNull();
    window.dispatchEvent(new Event(SYNCED_EVENT)); await waitFor(() => expect(loadTasteMock).toHaveBeenCalledTimes(2));
  });
  it("favors on one tap: marks in flight, notes revision, syncs, re-reads, and hides button", async () => {
    const button = await mountOats();
    let finish!: (v: unknown) => void;
    favorMock.mockReturnValue(new Promise((r) => { finish = r; }));
    fireEvent.click(button);
    expect(favorMock).toHaveBeenCalledWith("u:oats", { account: expect.objectContaining({ userId: USER_ID }) });
    const inFlight = btn("Add Oats to Favorites") as HTMLButtonElement;
    expect(inFlight.getAttribute("aria-busy")).toBe("true"); expect(inFlight.disabled).toBe(true);
    fireEvent.click(inFlight); expect(favorMock).toHaveBeenCalledTimes(1);
    loadTasteMock.mockResolvedValue(ok(row({ favored: true })));
    await act(async () => { finish({ status: "favored", rulesRevision: 4 }); });
    await waitFor(() => expect(qBtn("Add Oats to Favorites")).toBeNull());
    expect(status()).toBe(FAVOR_COPY.favored); expect(revisionMock).toHaveBeenCalledWith(4, USER_ID);
    expect(syncMock).toHaveBeenCalledWith(expect.objectContaining({ userId: USER_ID })); expect(loadTasteMock).toHaveBeenCalledTimes(2);
  });
  it.each([["blocked", FAVOR_COPY.blocked], ["busy", FAVOR_COPY.busy], ["failed", FAVOR_COPY.failed]] as const)(
    "on %s: says so, keeps button, and does not sync or re-read", async (outcome, copy) => {
      const button = await mountOats(); favorMock.mockResolvedValue({ status: outcome }); fireEvent.click(button);
      await waitFor(() => expect(status()).toBe(copy));
      expect(screen.getByText(copy, { selector: "[aria-hidden='true']" })).toBeTruthy();
      expect((btn("Add Oats to Favorites") as HTMLButtonElement).disabled).toBe(false);
      expect(syncMock).not.toHaveBeenCalled(); expect(revisionMock).not.toHaveBeenCalled(); expect(loadTasteMock).toHaveBeenCalledTimes(1);
    });
  it("handles rules_changed, unknown_key, rule_review_required, and AccountChanged", async () => {
    const b1 = await mountOats(); favorMock.mockResolvedValue({ status: "changed" }); fireEvent.click(b1);
    await waitFor(() => expect(status()).toBe(FAVOR_COPY.changed));
    await waitFor(() => expect(loadTasteMock).toHaveBeenCalledTimes(2)); expect(syncMock).not.toHaveBeenCalled();
    loadTasteMock.mockReset(); const b2 = await mountOats();
    favorMock.mockResolvedValue({ status: "gone" }); loadTasteMock.mockResolvedValue(ok(row({ key: "u:rice", name: "Rice", favorable: true })));
    fireEvent.click(b2); await screen.findByText("Rice"); expect(screen.queryByText("Oats")).toBeNull(); expect(status()).toBe("");
    loadTasteMock.mockReset(); const b3 = await mountOats();
    favorMock.mockResolvedValue({ status: "rule_review" }); loadTasteMock.mockResolvedValue({ status: "rule_review", message: TASTE_RULE_REVIEW_COPY });
    fireEvent.click(b3); expect(await screen.findByText(TASTE_RULE_REVIEW_COPY)).toBeTruthy();
    loadTasteMock.mockReset(); const b4 = await mountOats(); favorMock.mockRejectedValue(new Error("AccountChanged")); fireEvent.click(b4);
    await waitFor(() => expect((btn("Add Oats to Favorites") as HTMLButtonElement).disabled).toBe(false));
    expect(status()).toBe(""); expect(syncMock).not.toHaveBeenCalled();
  });
});
