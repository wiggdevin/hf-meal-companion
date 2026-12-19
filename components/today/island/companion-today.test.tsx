// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, renderHook, screen } from "@testing-library/react";
import SproutStage from "./Sprout";
import { MASCOT_EVENT, useMascot, wellArt, wellPet } from "./well-pet";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { attr, btn, renderReduced, role } from "@/tests/helpers/coloc/components/today/_test-helpers";

type Handle = { userId: string; epoch: number };
const account = vi.hoisted(() => ({ current: { userId: "a", epoch: 1 } as Handle | null }));
const sameAccount = (h: Handle) => account.current?.userId === h.userId && account.current.epoch === h.epoch;
vi.mock("@/lib/device/account", async (orig) => ({
  ...(await orig<typeof import("@/lib/device/account")>()), currentAccountOrNull: () => account.current,
  assertCurrent: (h: Handle) => { if (!sameAccount(h)) throw new Error("account changed"); },
}));
const store = vi.hoisted(() => ({ settings: { mascot: "sprout" } as Record<string, unknown> }));
vi.mock("@/lib/store", () => ({
  loadStore: () => ({ settings: { ...store.settings } }),
  saveStoreFor: (h: Handle, next: { settings: Record<string, unknown> }) => {
    if (!sameAccount(h)) throw new Error("account changed"); store.settings = { ...next.settings };
  },
}));
const sync = vi.hoisted(() => ({ calls: [] as unknown[][], fail: false, gate: null as null | ((n: number) => Promise<void>) }));
vi.mock("@/lib/coach/apply-profile", () => ({ syncProfileSettings: async (...args: unknown[]) => {
  sync.calls.push(args); if (sync.gate) await sync.gate(sync.calls.length); if (sync.fail) throw new Error("offline");
} }));
const mirror = vi.hoisted(() => ({
  row: { rev: 3 } as Record<string, unknown>, ops: [] as { payload: Record<string, unknown> }[], fail: false,
}));
vi.mock("@/lib/sync/outbox", async (orig) => ({
  ...(await orig<typeof import("@/lib/sync/outbox")>()), announceQueued: () => {},
  mutateUserSettings: async (_h: unknown, mutate: (r: Record<string, unknown>) =>
    { row: Record<string, unknown>; op: { payload: Record<string, unknown> } }) => {
    if (mirror.fail) throw new Error("offline");
    const { row, op } = mutate(mirror.row); mirror.row = row; mirror.ops.push(op);
  },
}));
vi.mock("@/components/settings/use-settings-write", () => ({
  SETTINGS_WRITE_FAILED: "Couldn't save that change.",
  useSettingsWrite: (send: (p: unknown) => Promise<unknown>) => ({
    feedback: { phase: undefined, notice: null, dismiss: () => {}, run: (t: () => Promise<unknown>) => t().catch(() => {}) },
    write: (p: unknown) => { void send(p).catch(() => {}); },
  }),
}));

const DAY = { targets: { kcal: 2000, protein: 150, carbs: 200, fat: 70 },
  consumed: { kcal: 1500, protein: 120, carbs: 150, fat: 50 }, partial: false };
const pressed = (name: string) => attr(btn(name), "aria-pressed");
const loadSection = async () => (await import("@/components/settings/CompanionSection")).default;
beforeEach(() => {
  store.settings = { mascot: "sprout" }; sync.calls = []; sync.fail = false; sync.gate = null;
  mirror.row = { rev: 3 }; mirror.ops = []; mirror.fail = false; account.current = { userId: "a", epoch: 1 };
});
afterEach(cleanup);

describe("the well's companion and Settings › Your companion", () => {
  it("names itself, uses per-companion art, renders in the well, and tracks MASCOT_EVENT", () => {
    expect([wellPet(DAY, null, "today", false, "blueberry").line, wellArt("sprout", "content"), wellArt("blueberry", "sleepy")])
      .toEqual(["Blu is here with you.", "/pet/sprout-content.webp", "/pet/mascots/blueberry/sleepy.webp"]);
    expect(wellPet(DAY, 13, "today", true, "mushroom")).toMatchObject({ mood: "joyful", line: "Button cheers: today's log grew." });
    expect(wellPet(DAY, 13, "today", false, "peapod").line).toMatch(/Pod/);
    renderReduced(<SproutStage state={wellPet(DAY, 13, "today", false, "peapod")} glance={null} bounce={0} mascot="peapod" />);
    expect([Boolean(btn("Pod. Say hello")), Boolean(screen.getByText("Pod")),
      attr(document.querySelector("img"), "src")?.includes("mascots%2Fpeapod")]).toEqual([true, true, true]);
    store.settings = { mascot: "mushroom" }; const { result } = renderHook(() => useMascot()); expect(result.current).toBe("mushroom");
    store.settings = { mascot: "blueberry" }; act(() => { window.dispatchEvent(new Event(MASCOT_EVENT)); });
    expect(result.current).toBe("blueberry");
  });

  it("a companion chosen syncs mascot only; a save that fails goes back; a pull moves the picker", async () => {
    const CompanionSection = await loadSection(); const told = vi.fn(); window.addEventListener(MASCOT_EVENT, told);
    const v1 = renderReduced(<CompanionSection />); expect(pressed("Sprout")).toBe("true");
    await act(async () => { fireEvent.click(btn("Button")); });
    expect([sync.calls[0][2], (sync.calls[0][0] as { mascot: string }).mascot, store.settings.mascot, told.mock.calls.length > 0])
      .toEqual([["mascot"], "mushroom", "mushroom", true]); window.removeEventListener(MASCOT_EVENT, told); v1.unmount();
    store.settings = { mascot: "sprout" }; sync.fail = true; const v2 = renderReduced(<CompanionSection />);
    await act(async () => { fireEvent.click(btn("Blu")); });
    expect([pressed("Sprout"), store.settings.mascot]).toEqual(["true", "sprout"]); v2.unmount();
    sync.fail = false; renderReduced(<CompanionSection />); store.settings = { mascot: "peapod" };
    act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); }); expect(pressed("Pod")).toBe("true");
  });

  it("serializes quick choices, survives late older failures, and drops queued writes on account change", async () => {
    const CompanionSection = await loadSection(); const r1: Array<{ go: () => void; fail: () => void }> = [];
    sync.gate = () => new Promise<void>((go, fail) => { r1.push({ go: () => go(), fail: () => fail(new Error("offline")) }); });
    const v1 = renderReduced(<CompanionSection />);
    await act(async () => { fireEvent.click(btn("Blu")); }); await act(async () => { fireEvent.click(btn("Button")); });
    expect(sync.calls).toHaveLength(1); await act(async () => { r1[0].fail(); });
    expect([pressed("Button"), sync.calls.length, (sync.calls[1][0] as { mascot: string }).mascot]).toEqual(["true", 2, "mushroom"]);
    await act(async () => { r1[1].go(); }); expect([store.settings.mascot, pressed("Button")]).toEqual(["mushroom", "true"]); v1.unmount();
    store.settings = { mascot: "sprout" }; sync.calls = []; const r2: Array<() => void> = [];
    sync.gate = () => new Promise<void>((go) => { r2.push(go); }); renderReduced(<CompanionSection />);
    await act(async () => { fireEvent.click(btn("Blu")); }); await act(async () => { fireEvent.click(btn("Button")); });
    account.current = { userId: "b", epoch: 2 }; await act(async () => { r2[0](); });
    expect([sync.calls.length, sync.calls[0][1], store.settings.mascot]).toEqual([1, { userId: "a", epoch: 1 }, "sprout"]);
  });

  it("the switch hides the companion on the mirrored row; a hidden companion carries a Hidden tag and reverts on error", async () => {
    const CompanionSection = await loadSection(); const v1 = renderReduced(<CompanionSection />);
    const toggle = role("switch", "Show Sprout on Today"); expect(attr(toggle, "aria-checked")).toBe("true");
    mirror.row = { rev: 3, companions_hidden: ["dragon"] }; await act(async () => { fireEvent.click(toggle); });
    expect([mirror.ops.at(-1)?.payload.companions_hidden, sync.calls.length, store.settings.companionsHidden,
      attr(toggle, "aria-checked")]).toEqual([["dragon", "sprout"], 0, ["sprout"], "false"]); v1.unmount();
    store.settings = { mascot: "sprout", companionsHidden: ["blueberry", "sprout"] }; mirror.fail = true;
    renderReduced(<CompanionSection />);
    expect([Boolean(btn(/^Blu\W*Hidden$/)), Boolean(btn(/^Sprout\W*Hidden$/))]).toEqual([true, true]);
    await act(async () => { fireEvent.click(role("switch", "Show Sprout on Today")); });
    expect([store.settings.companionsHidden, attr(role("switch", "Show Sprout on Today"), "aria-checked")])
      .toEqual([["blueberry", "sprout"], "false"]);
  });
});
