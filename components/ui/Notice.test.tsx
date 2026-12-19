// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ reduce: false, animate: vi.fn() }));
vi.mock("motion/react", async (orig) => ({
  ...(await orig<typeof import("motion/react")>()), useReducedMotion: () => state.reduce,
  animate: (...args: unknown[]) => { state.animate(...args); return { stop: vi.fn() }; },
}));

import AutoHeight from "@/components/ui/AutoHeight";
import Notice, { noticeRole, type NoticeTone } from "@/components/ui/Notice";
import Thinking, { THINKING_HINT, THINKING_HINT_MS } from "@/components/ui/Thinking";
import { attr, clickBtn, role } from "@/tests/helpers/coloc/components/ui/_test-helpers";

afterEach(() => { cleanup(); state.reduce = false; state.animate.mockReset(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("AutoHeight, Notice, Thinking", () => {
  it("AutoHeight follows small changes, springs/retargets with velocity, and clips only while traveling", () => {
    let resize: (() => void) | null = null, height = 100;
    const grow = (to: number) => { height = to; act(() => { resize?.(); }); };
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resize = cb; } observe() {} disconnect() {} });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => height });
    const box = render(<AutoHeight><p>tray</p></AutoHeight>).container.firstElementChild as HTMLElement;
    grow(120); expect([state.animate.mock.calls.length, box.style.overflow]).toEqual([0, "visible"]);
    grow(260); expect([state.animate.mock.calls.length, box.style.overflow]).toEqual([1, "clip"]);
    grow(280); expect(state.animate).toHaveBeenCalledTimes(2);
    const [val, target, opts] = state.animate.mock.calls[1] as [{ getVelocity: () => number }, number, { velocity?: number }];
    expect([target, opts.velocity]).toEqual([280, val.getVelocity()]);
    act(() => { (state.animate.mock.calls[0] as [unknown, number, { onComplete: () => void }])[2].onComplete(); });
    expect(box.style.overflow).toBe("visible");
  });

  it("Notice maps tones, neutral dot, body/glyph, action/dismiss/disabled, reduced motion, and class-only source", () => {
    for (const [tone, expected] of [
      ["info", "status"], ["attention", "status"], ["error", "alert"], ["success", "status"], ["neutral", "status"],
    ] as Array<[NoticeTone, "alert" | "status"]>) {
      const v = render(<Notice tone={tone} title="Something happened" />); const card = role(expected);
      expect([noticeRole(tone), attr(card, "data-tone"), card.className.includes("notice"), card.textContent])
        .toEqual([expected, tone, true, "Something happened"]); v.unmount();
    }
    const v1 = render(<Notice tone="neutral" title="No chats yet" />);
    const mark = role("status").querySelector(".notice-mark svg")!;
    expect([attr(mark, "data-notice-mark"), mark.querySelector("path")]).toEqual(["dot", null]); v1.unmount();
    const v2 = render(<Notice tone="attention" title="Some foods are hidden">Check their labels.</Notice>);
    expect([screen.getByText("Some foods are hidden").className.includes("notice-title"),
      Boolean(screen.getByText("Check their labels.")), attr(v2.container.querySelector(".notice-mark svg"), "aria-hidden")])
      .toEqual([true, true, "true"]); v2.unmount();
    const retry = vi.fn(), dismiss = vi.fn();
    const v3 = render(<Notice tone="error" title="Couldn’t get meal ideas."
      action={{ label: "Try again", onClick: retry }} onDismiss={dismiss} />);
    clickBtn("Try again"); clickBtn("Dismiss");
    expect([retry.mock.calls.length, dismiss.mock.calls.length, role("alert").textContent])
      .toEqual([1, 1, "Couldn’t get meal ideas.Try again"]); v3.unmount();
    const v4 = render(<Notice tone="error" title="Failed" action={{ label: "Try again", onClick: vi.fn(), disabled: true }} />);
    expect(role("button", "Try again")).toHaveProperty("disabled", true); v4.unmount();
    state.reduce = true; render(<Notice tone="info" title="Still saving this meal…" />);
    expect(attr(role("status"), "style") ?? "").not.toMatch(/opacity: 0/);
    const src = readFileSync(`${process.cwd()}/components/ui/Notice.tsx`, "utf8");
    expect([/#[0-9a-f]{3,6}\b|rgb\(/i.test(src), /style=\{/.test(src)]).toEqual([false, false]);
  });

  it("Thinking renders polite goo orbs, delayed hint, compact swap, hint=false, announce=false, and reduced dot", () => {
    vi.useFakeTimers(); const v1 = render(<Thinking label="Finding meal ideas…" />);
    const status = role("status"), svg = v1.container.querySelector("svg")!;
    expect([attr(status, "aria-live"), status.textContent, attr(status, "data-thinking"),
      attr(svg, "aria-hidden"), svg.querySelectorAll("circle").length, THINKING_HINT_MS])
      .toEqual(["polite", "Finding meal ideas…", "inline", "true", 3, 6000]);
    expect(attr(svg.querySelector("g[filter]"), "filter")).toBe(`url(#${svg.querySelector("filter")!.id})`);
    act(() => { vi.advanceTimersByTime(THINKING_HINT_MS - 1); }); expect(screen.queryByText(THINKING_HINT)).toBeNull();
    act(() => { vi.advanceTimersByTime(1); }); expect(status.textContent).toBe(`Finding meal ideas…${THINKING_HINT}`); v1.unmount();
    const v2 = render(<Thinking size="compact" label="Applying…" hint="Still working…" />);
    act(() => { vi.advanceTimersByTime(THINKING_HINT_MS); }); expect(role("status").textContent).toBe("Still working…"); v2.unmount();
    const v3 = render(<Thinking label="Thinking…" hint={false} />);
    act(() => { vi.advanceTimersByTime(THINKING_HINT_MS * 2); }); expect(role("status").textContent).toBe("Thinking…"); v3.unmount();
    const v4 = render(<span role="status"><Thinking size="compact" label="Applying…" announce={false} /></span>);
    expect([screen.getAllByRole("status").length, role("status").textContent]).toEqual([1, "Applying…"]); v4.unmount();
    state.reduce = true; const v5 = render(<Thinking label="Finding meal ideas…" />);
    expect([attr(role("status"), "data-motion"), v5.container.querySelector("svg"), role("status").textContent])
      .toEqual(["reduced", null, "Finding meal ideas…"]);
  });
});
