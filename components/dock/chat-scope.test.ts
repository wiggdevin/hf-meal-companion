// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { localIsoDate, pageForPath, scopeForLocation, scopeLabel } from "@/components/dock/chat-scope";
import { inertOutside } from "@/components/dock/inert-outside";
import { lensOffset, LENS_DEFAULTS } from "./liquid-lens";
describe("chat-scope and inertOutside", () => {
  it.each([
    ["/foods", "", { kind: "page", page: "foods" }], ["/body", "?x=1", { kind: "page", page: "body" }],
    ["/settings", "", { kind: "page", page: "settings" }], ["/coach", "", { kind: "global" }],
    ["/recipes", "", { kind: "global" }], ["/", "?d=2026-10-02", { kind: "page", page: "today", date: "2026-10-02" }],
    ["/", "", { kind: "page", page: "today", date: "2026-10-04" }],
    ["/", "?d=2026-02-30", { kind: "page", page: "today", date: "2026-10-04" }],
  ])("scopeForLocation(%s, %j)", (p, s, exp) => expect(scopeForLocation(p, s, "2026-10-04")).toEqual(exp));
  it("maps sub-paths, labels, local dates, and inertOutside restoration", () => {
    expect([pageForPath("/foods/123"), pageForPath("/foodstuff"), scopeLabel({ kind: "page", page: "today", date: "2026-10-04" }),
      scopeLabel({ kind: "global" }), localIsoDate(new Date(2026, 0, 5, 23, 30))])
      .toEqual(["foods", null, "On Today", "Whole app", "2026-01-05"]);
    expect(["/shop", "/shop/item", "/foods", "/shopping", null].map((path) => scopeLabel({ kind: "page", page: "foods" }, path)))
      .toEqual(["On Shop", "On Shop", "On Foods", "On Foods", "On Foods"]);
    document.body.innerHTML = `<div id="page"><main id="main"></main></div><div id="already" inert></div>
      <div id="wrap"><div id="overlay"></div><span id="sibling"></span></div><nav id="dock"></nav>`;
    const id = (s: string) => document.getElementById(s)!, release = inertOutside([id("overlay"), id("dock")]);
    expect(["page", "sibling", "wrap", "overlay", "dock"].map((s) => id(s).hasAttribute("inert")))
      .toEqual([true, true, false, false, false]);
    release(); expect(["page", "sibling", "already"].map((s) => id(s).hasAttribute("inert"))).toEqual([false, false, true]);
  });
});
const encodable = (w: number, h: number) => Array.from({ length: h }, (_, y) =>
  Array.from({ length: w }, (_, x) => lensOffset(x + 0.5, y + 0.5, w, h)))
  .flat().every(({ dx, dy }) => Math.abs((dx / w) * 255) <= 127.5 && Math.abs((dy / h) * 255) <= 127.5);
describe("liquid-lens", () => {
  it("magnifies from center, bends hardest at rim, zeros outside, and stays 8-bit encodable", () => {
    const [w, h] = [269, 64], c = lensOffset(w / 2, h / 2, w, h), rim = lensOffset(w / 2, 1, w, h);
    expect([Math.abs(c.dx) < 1e-9, Math.abs(c.dy) < 1e-9]).toEqual([true, true]);
    expect(lensOffset(w / 2 - 60, h / 2, w, h).dx).toBeGreaterThan(0);
    expect(lensOffset(w / 2 + 60, h / 2, w, h).dx).toBeLessThan(0);
    expect(lensOffset(w / 2, h / 2 - 12, w, h).dy).toBeGreaterThan(0);
    expect(rim.dy).toBeGreaterThan(lensOffset(w / 2, h / 2 - 4, w, h).dy);
    expect(rim.dy).toBeLessThanOrEqual(LENS_DEFAULTS.rim + (h / 2) * LENS_DEFAULTS.magY);
    expect([lensOffset(1, 1, w, h), encodable(w, h), encodable(h, h)]).toEqual([{ dx: 0, dy: 0 }, true, true]);
  });
});
