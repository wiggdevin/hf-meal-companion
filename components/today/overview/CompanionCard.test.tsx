// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import CompanionCard from "./CompanionCard";
import CompanionSlot from "./CompanionSlot";
import {
  attr, clickBtn, overviewData, qBtn, qRole, reduced, renderReduced, role, stubJsdomScroll, txt,
} from "@/tests/helpers/coloc/components/today/_test-helpers";

const care = vi.hoisted(() => ({ shop: "failed" as unknown, reads: 0 }));
vi.mock("@/components/today/care/care-api", async (orig) => ({
  ...(await orig<typeof import("@/components/today/care/care-api")>()),
  readCareShop: async () => { care.reads += 1; return care.shop; }, readCareMessages: async () => [],
}));
vi.mock("@/components/today/care/sound", () => ({
  play: vi.fn(), unlockAudio: vi.fn(), readMuted: () => true, silence: vi.fn(), writeMuted: vi.fn(),
}));
const shown = vi.hoisted(() => ({ hidden: [] as string[], writes: [] as [string, boolean][], fail: false }));
vi.mock("@/lib/today/companion-ui", () => ({ COMPANION_UI_ENABLED: true }));
vi.mock("@/lib/today/companion-visibility", () => ({
  useCompanionShown: (key: string) => !shown.hidden.includes(key),
  setCompanionShown: async (key: string, next: boolean) => {
    shown.writes.push([key, next]); if (shown.fail) throw new Error("offline");
    shown.hidden = next ? shown.hidden.filter((k) => k !== key) : [...shown.hidden, key];
  },
}));
vi.mock("@/components/today/island/well-pet", async (orig) => ({
  ...(await orig<typeof import("@/components/today/island/well-pet")>()), useMascot: () => "blueberry",
}));
const SHOP = { state: { balance: 12, owned: [], equipped: {}, rev: 1, ledger: [], items: [] }, prices: {} };
const DATA = overviewData({ date: "2026-10-19", today: "2026-10-19", planned: 3 });
const row = () => role("button", /^Blu: (content|joyful|sleepy)\. (Open|Close)$/);
beforeEach(() => { stubJsdomScroll(); care.shop = "failed"; care.reads = 0; shown.hidden = []; shown.writes = []; shown.fail = false; });
afterEach(cleanup);

describe("CompanionCard and CompanionSlot", () => {
  it("collapsed, collapsed with Seeds, open, the pond, and without targets", async () => {
    const v1 = renderReduced(<CompanionCard data={DATA} mascot="blueberry" active preview={{ hour: 13 }} />);
    expect([attr(row(), "aria-expanded"), row().textContent?.includes("Blu"), screen.queryByTestId("companion-seeds"), care.reads])
      .toEqual(["false", true, null, 0]); v1.unmount();
    care.shop = SHOP; const v2 = renderReduced(<CompanionCard data={DATA} mascot="blueberry" active />);
    await waitFor(() => expect(screen.getByTestId("companion-seeds").textContent).toBe("Seeds 12")); v2.unmount();
    care.reads = 0; const v3 = renderReduced(<CompanionCard data={{ ...DATA, when: "past" }} mascot="blueberry" active />);
    expect([care.reads, screen.queryByTestId("companion-seeds")]).toEqual([0, null]); v3.unmount();

    const onHide = vi.fn();
    const v4 = renderReduced(<CompanionCard data={DATA} mascot="blueberry" active onHide={onHide} preview={{ hour: 13 }} />);
    fireEvent.click(row()); expect(attr(row(), "aria-expanded")).toBe("true");
    const panel = document.getElementById(attr(row(), "aria-controls")!)!;
    expect([Boolean(within(panel).getByRole("button", { name: "Blu. Say hello" })),
      Boolean(within(panel).getByRole("meter", { name: "Blu's wellbeing" }))]).toEqual([true, true]);
    fireEvent.click(within(panel).getByRole("button", { name: "Hide Blu" })); expect(onHide).toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole("button", { name: "Visit the pond" })); expect(qBtn("Blu. Say hello")).toBeNull();
    clickBtn("Back"); expect(role("button", "Blu. Say hello")).toBeTruthy(); v4.unmount();
    renderReduced(<CompanionCard data={{ ...DATA, targets: null }} mascot="blueberry" active preview={{ hour: 13, open: true }} />);
    expect([screen.getAllByText("Blu is here with you.").length > 0, qBtn("Visit the pond"), qRole("meter")]).toEqual([true, null, null]);
  });

  it("hidden skips care reads; Hide offers Undo and reverts on error", async () => {
    shown.hidden = ["blueberry"]; const v1 = renderReduced(<CompanionSlot data={DATA} active />);
    expect([v1.container.textContent, care.reads]).toEqual(["", 0]); v1.unmount();
    shown.hidden = []; const v2 = renderReduced(<CompanionSlot data={DATA} active />); expect(qBtn("Awards")).toBeNull();
    fireEvent.click(row()); expect(qBtn("Awards")).toBeTruthy();
    await act(async () => { clickBtn("Hide Blu"); }); expect(shown.writes).toEqual([["blueberry", false]]);
    v2.rerender(reduced(<CompanionSlot data={DATA} active />));
    expect([qBtn(/^Blu:/), qBtn("Awards"), Boolean(txt("Blu is hidden. Show it again in Settings."))]).toEqual([null, null, true]);
    await act(async () => { clickBtn("Undo"); }); expect(shown.writes).toEqual([["blueberry", false], ["blueberry", true]]);
    v2.rerender(reduced(<CompanionSlot data={DATA} active />)); expect(row()).toBeTruthy(); v2.unmount();
    shown.fail = true; renderReduced(<CompanionSlot data={DATA} active />); fireEvent.click(row());
    await act(async () => { clickBtn("Hide Blu"); });
    expect([Boolean(txt("Couldn't hide Blu. Try again.")), Boolean(row())]).toEqual([true, true]);
  });
});
