// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/", query: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }), usePathname: () => nav.pathname, useSearchParams: () => new URLSearchParams(nav.query),
}));
vi.mock("@/lib/today/companion-visibility", () => ({ useCompanionShown: () => true, setCompanionShown: vi.fn() }));

import { dayAtCentre } from "@/components/TodayDayStrip";
import SlotCard from "@/components/SlotCard";
import CompanionSlot from "@/components/today/overview/CompanionSlot";
import type { OverviewData } from "@/components/today/overview/types";
import SummaryRow from "@/components/today/overview/SummaryRow";
import LogNowButton from "@/components/today/LogNowButton";
import SameAsYesterday from "@/components/today/SameAsYesterday";
import { useLogIntent } from "@/components/today/useLogIntent";
import { holdLogIntent } from "@/lib/log/held-log-intent";
import { COMPANION_UI_ENABLED } from "@/lib/today/companion-ui";
import type { ResolvedSlot } from "@/lib/types";
import { EGG, entry, item } from "../log/fast/relog-fixtures";
import { btn, click, qbtn, txt, ZERO_MACROS } from "./_fixtures";

const enabled = { methods: ["text", "voice", "photo"] as const, scan: true };
const page = fs.readFileSync(path.resolve(__dirname, "../../app/page.tsx"), "utf8");
const setUrl = (u: string, p = "/", q = "") => { window.history.replaceState(null, "", u); nav.pathname = p; nav.query = q; };

beforeEach(() => { nav.pathname = "/"; nav.query = ""; window.sessionStorage.clear(); Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); document.getElementById("day-nutrients")?.remove(); });

describe("useLogIntent, LogNowButton, SameAsYesterday, SummaryRow, dayAtCentre, companion", () => {
  it("opens intents once, clears URL, handles repeated /log, query pushes, held intents, and scan toggle", async () => {
    setUrl("/?d=2026-11-21&log=voice&slot=meal-2"); const open = vi.fn();
    const { rerender } = renderHook(({ ready }) => useLogIntent(ready, enabled, open), { initialProps: { ready: false } });
    expect(open).not.toHaveBeenCalled(); rerender({ ready: true });
    await waitFor(() => expect(open).toHaveBeenCalledWith({ open: { kind: "capture", method: "voice" }, slot: "meal-2" }));
    expect(window.location.search).toBe("?d=2026-11-21");
    act(() => window.dispatchEvent(new PopStateEvent("popstate"))); rerender({ ready: true }); expect(open).toHaveBeenCalledTimes(1);
    cleanup(); open.mockClear(); setUrl("/?d=2026-11-21");
    const r2 = renderHook(() => useLogIntent(true, enabled, open)); await new Promise((r) => setTimeout(r, 5)); expect(open).not.toHaveBeenCalled();
    act(() => { window.history.pushState(null, "", "/?log=voice"); window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(open).toHaveBeenCalledWith({ open: { kind: "capture", method: "voice" }, slot: null });
    r2.unmount(); window.history.pushState(null, "", "/?log=photo"); window.dispatchEvent(new PopStateEvent("popstate")); expect(open).toHaveBeenCalledTimes(1);
    open.mockClear(); setUrl("/?log=voice", "/", "log=voice");
    const r3 = renderHook(() => useLogIntent(true, enabled, open)); await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    nav.pathname = "/log"; r3.rerender(); setUrl("/?log=photo&slot=meal-3", "/", "log=photo&slot=meal-3"); r3.rerender();
    await waitFor(() => expect(open).toHaveBeenLastCalledWith({ open: { kind: "capture", method: "photo" }, slot: "meal-3" }));
    setUrl("/?log=barcode", "/", "log=barcode"); r3.rerender();
    await waitFor(() => expect(open).toHaveBeenLastCalledWith({ open: { kind: "scan" }, slot: null }));
    cleanup(); open.mockClear(); holdLogIntent({ mode: "photo", slot: "meal-2" }); setUrl("/?log=voice");
    renderHook(() => useLogIntent(true, enabled, open));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ open: { kind: "capture", method: "voice" }, slot: null }));
    expect(window.sessionStorage.length).toBe(0);
    cleanup(); open.mockClear(); setUrl("/log?mode=voice&slot=meal-1", "/log");
    renderHook(() => useLogIntent(true, enabled, open));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ open: { kind: "capture", method: "voice" }, slot: "meal-1" }));
    expect([window.location.pathname, window.location.search]).toEqual(["/", ""]);
    cleanup(); open.mockClear(); holdLogIntent({ mode: "photo", slot: "meal-2" }); setUrl("/");
    renderHook(() => useLogIntent(true, enabled, open));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ open: { kind: "capture", method: "photo" }, slot: "meal-2" }));
    cleanup(); open.mockClear(); setUrl("/?log=barcode");
    renderHook(() => useLogIntent(true, { ...enabled, scan: false }, open));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ open: { kind: "sheet" }, slot: null }));
  });

  it("renders LogNowButton focus/aria, SameAsYesterday card, and checks app/page.tsx wiring", () => {
    const onOpen = vi.fn();
    const { rerender } = render(<><LogNowButton onOpen={onOpen} opensDialog={false} /><input aria-label="In panel" /></>);
    const b = btn("Log what you ate");
    for (const c of ["tap", "h-11", "shrink-0", "whitespace-nowrap"]) expect(b.className).toContain(c);
    expect(b.hasAttribute("aria-haspopup")).toBe(false); fireEvent.click(b); expect(onOpen).toHaveBeenCalledTimes(1);
    rerender(<><LogNowButton onOpen={onOpen} opensDialog panelOpen /><input aria-label="In panel" /></>);
    expect(b.getAttribute("aria-haspopup")).toBe("dialog"); screen.getByLabelText("In panel").focus();
    rerender(<><LogNowButton onOpen={onOpen} panelOpen={false} /><input aria-label="In panel" /></>); expect(document.activeElement).toBe(b);
    cleanup();
    const other = render(<><LogNowButton onOpen={onOpen} panelOpen /><input aria-label="In panel" /></>);
    const inp = screen.getByLabelText("In panel"); inp.focus();
    other.rerender(<><LogNowButton onOpen={onOpen} panelOpen={false} /><input aria-label="In panel" /></>); expect(document.activeElement).toBe(inp);
    const eggs = entry("eggs", "2026-11-20T08:00:00Z", [item(EGG, 150)]);
    const coffee = entry("coffee", "2026-11-20T08:10:00Z", [item(EGG, 10)], { name: "Coffee", rev: undefined });
    const emptySlot: ResolvedSlot = { slot: "meal-1", time: "08:00", label: "Breakfast", meal: null, components: [], macros: ZERO_MACROS, eaten: false };
    const card = (node?: React.ReactNode) => renderToStaticMarkup(
      <SlotCard slot={emptySlot} variant="focus" canSwap onToggleEaten={() => {}} onOpenSwap={() => {}} sameAsYesterday={node} />);
    expect(card()).not.toContain("Same as yesterday");
    expect(card(<SameAsYesterday copy={[eggs]} omitted={[]} busy={false} onLog={() => {}} />)).toContain("Same as yesterday");
    const onLog = vi.fn(), v = render(<SameAsYesterday copy={[eggs]} omitted={[coffee]} busy={false} onLog={onLog} />);
    expect(txt("Copies Eggs. Leaves out Coffee, not saved yet or not rebuildable.")).toBeTruthy();
    expect(btn("Same as yesterday").getAttribute("aria-describedby")).toBeTruthy(); click("Same as yesterday"); expect(onLog).toHaveBeenCalledTimes(1);
    v.rerender(<SameAsYesterday copy={[eggs]} omitted={[coffee]} busy onLog={onLog} />); expect(btn("Same as yesterday").disabled).toBe(true);
    v.rerender(<SameAsYesterday copy={[]} omitted={[coffee]} busy={false} onLog={() => {}} />); expect(v.container.textContent).toBe("");
    for (const s of [
      '<LogNowButton onOpen={() => openCardPanel(() => { setLogSlot(focusSlotId); setLogOpen("food"); })}',
      "opensDialog={!focusSlotId} panelOpen={logOpen !== null} />", "onOpen={openLogRequest} />", "const daySlot = slotOnDay(slot, resolved.slots);",
      'openCardPanel(() => { setLogSlot(daySlot); setLogOpen("food"); })', "onOpenSearch={() => { const slot = handoffSlot; setCaptureMode(null); setHandoffSlot(null);",
      'openCardPanel(() => { setLogSlot(slot); setLogOpen("food"); }); }}', 'if (open.kind === "scan") setScanReady(true);',
      "onScan={() => { setScanReady(false); setScanOpen(true); }}", "onClose={() => { setScanOpen(false); setHandoffSlot(null); }}",
      "onClose={() => { setScanResult(null); setScanRun(null); setHandoffSlot(null); }}",
      "onClose={() => { setCaptureMode(null); setHandoffSlot(null); }}", "onClose={() => { setScanReady(false); setHandoffSlot(null); }}",
      "const yesterday = viewedDate <= todayIso ? yesterdayInSlot(store.days, viewedDate, slot.slot) : null;",
      "durableKey: sameAsYesterdayKey(viewedDate, slot.slot)",
    ]) expect(page).toContain(s);
    expect(page).not.toContain("sharedPhoto");
    expect(page).toMatch(/<Suspense fallback=\{null\}>\s*<LogIntentWatcher /);
    expect(page).toMatch(/sameAsYesterday=\{yesterday && yesterday\.copy\.length > 0 \? <SameAsYesterday \{\.\.\.yesterday\} busy=\{relogs\.pending\}/);
  });

  it("handles SummaryRow scroll/link/SSR, dayAtCentre across scales, and companion off", async () => {
    const targets = { kcal: 2000, protein: 140, carbs: 200, fat: 70 }, consumed = { kcal: 760, protein: 62, carbs: 80, fat: 30 };
    render(<SummaryRow targets={targets} consumed={consumed} partial={false} />);
    const link = screen.getByRole("link", { name: /Open week/ });
    expect([link.getAttribute("href"), qbtn(/kcal left/)]).toEqual(["/week", null]);
    expect(link.getAttribute("aria-label")).not.toContain("Show nutrients"); cleanup();
    const target = document.createElement("section"); target.id = "day-nutrients"; document.body.append(target);
    render(<SummaryRow targets={targets} consumed={consumed} partial={false} />);
    click(/kcal left/); expect(target.scrollIntoView).toHaveBeenCalled();
    const { renderToString } = await import("react-dom/server");
    expect(() => renderToString(<SummaryRow targets={targets} consumed={consumed} partial={false} />)).not.toThrow();
    const strip = (scrollLeft: number, scale: number) => {
      const el = document.createElement("div");
      for (let i = 0; i < 57; i++) {
        const d = document.createElement("button"); d.dataset.date = `d${i}`;
        Object.defineProperty(d, "offsetLeft", { value: 150 + i * 50 }); Object.defineProperty(d, "offsetWidth", { value: 50 });
        d.getBoundingClientRect = () => ({ width: 50 * scale }) as DOMRect; el.appendChild(d);
      }
      Object.defineProperty(el, "scrollLeft", { value: scrollLeft }); Object.defineProperty(el, "clientWidth", { value: 350 }); return el;
    };
    expect([1400, 1400, 1400].map((s, i) => dayAtCentre(strip(s, [1, 0.98, 0.6][i])))).toEqual(["d28", "d28", "d28"]);
    expect([dayAtCentre(strip(1424, 1)), dayAtCentre(strip(1426, 1))]).toEqual(["d28", "d29"]);
    expect(COMPANION_UI_ENABLED).toBe(false);
    expect(render(<CompanionSlot data={{} as OverviewData} active />).container.querySelector("[data-mascot], button")).toBeNull();
  });
});
