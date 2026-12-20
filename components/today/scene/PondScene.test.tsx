// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import PondScene from "./PondScene";
import { BOX, HORIZON, MACRO_BANDS, bandShare, groundFromBox, rainbowHit } from "./scene-geometry";
import { AUTO_MOMENTS, MOMENTS, MOMENT_KEYS, momentLength, momentPose, nextMomentIn, pickMoment } from "./moments";
import { usePondMoments } from "./usePondMoments";
import { ANNOYED_MS, LOOK_BACK_MS, POKE_SULK_MS, SULK_LINES, initialSulk, nextChange, poke, pose, sulkLine } from "./sulk";
import SproutStage, { SPROUT_HERO_ART, SproutFigure } from "@/components/today/island/Sprout";
import { runFrames as run, type FrameLoop } from "@/components/today/frame-loop";
import { FINE_PET, attr, clickBtn, panelData, publicAssetExists, qRole, qTxt,
  renderMotion, renderReduced, role, txt } from "@/tests/helpers/coloc/components/today/_test-helpers";

const DATA = panelData(), BEHIND = { ...FINE_PET, vitality: 0.2 };
const bandsIn = (el: HTMLElement) => [...el.querySelectorAll("[data-band]")].map((g) => attr(g, "data-band"));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("PondScene, Sprout, and scene logic", () => {
  it("draws bands, toggles remaining key without 'left', bounds partial, supports Macro rings, pokes, night, and Sprout", async () => {
    const v1 = renderReduced(<PondScene data={DATA} pet={FINE_PET} />);
    expect([bandsIn(v1.container), qRole("group", "Remaining today")]).toEqual([["kcal", "protein", "carbs", "fat"], null]);
    clickBtn("Show what remains today"); const key = role("group", "Remaining today").textContent ?? "";
    expect(["remaining", "100 over", "120g PRO"].every((s) => key.includes(s)) && !/left/.test(key)).toBe(true);
    clickBtn("Hide what remains"); await waitFor(() => expect(qRole("group", "Remaining today")).toBeNull()); v1.unmount();
    const v2 = renderReduced(<PondScene data={{ ...DATA, partial: true, consumed: { ...DATA.consumed, kcal: 500 } }} pet={FINE_PET} />);
    clickBtn("Show what remains today"); expect(role("group", "Remaining today").textContent).toContain("up to 1,500"); v2.unmount();
    const v3 = renderReduced(<PondScene data={DATA} pet={FINE_PET} bands={MACRO_BANDS} />);
    expect(bandsIn(v3.container)).toEqual(["protein", "carbs", "fat"]);
    clickBtn("Show what remains today"); expect(role("group", "Remaining today").textContent).not.toContain("kcal"); v3.unmount();

    const v4 = renderReduced(<PondScene data={DATA} pet={BEHIND} />);
    expect([attr(v4.container.querySelector("[data-on] img"), "src")?.includes("sprout-fishing"),
      qTxt("Sprout is waiting for you.")]).toEqual([true, null]);
    clickBtn("Sprout. Poke");
    expect(screen.getByText("Sprout waves without letting go of the rod.", { selector: "[aria-live]" })).toBeTruthy();
    clickBtn("Sprout. Poke"); clickBtn("Sprout. Poke");
    expect([attr(v4.container.querySelector("[data-on] img"), "src")?.includes("sprout-lookback"),
      /eat|should|must/i.test(v4.container.textContent ?? "")]).toEqual([true, false]); v4.unmount();
    const v5 = renderReduced(<PondScene data={DATA} pet={{ mood: "sleepy", vitality: 0.9, line: "Sprout is asleep. Rest well." }} />);
    expect(attr(v5.container.querySelector("[data-on] img"), "src")).toContain("sprout-doze"); v5.unmount();
    for (const [mode, present] of [["never", true], ["always", false]] as const) {
      const v = renderMotion(<PondScene data={panelData({ consumed: { kcal: 900, protein: 60, carbs: 90, fat: 30 } })}
        pet={FINE_PET} />, mode);
      clickBtn("Sprout. Poke"); clickBtn("Sprout. Poke");
      expect(Boolean(screen.queryByText(MOMENTS.tummy.line, { selector: "[aria-live]" }))).toBe(present); v.unmount();
    }
    vi.useFakeTimers(); const v6 = renderReduced(<SproutStage state={FINE_PET} glance={null} bounce={0} />);
    const line = txt(FINE_PET.line); expect(attr(line, "aria-live")).toBe("polite");
    clickBtn("Sprout. Say hello"); expect(line.textContent).toBe("Sprout says hello back.");
    act(() => { vi.advanceTimersByTime(2400); }); expect(line.textContent).toBe(FINE_PET.line); v6.unmount();
    for (const p of Object.values(SPROUT_HERO_ART)) expect(publicAssetExists(p), p).toBe(true);
    expect(Object.keys(SPROUT_HERO_ART).sort())
      .toEqual(["content", "droopy", "joyful", "listening", "pointing", "sleepy", "thinking", "wave"]);
    const fig = render(<SproutFigure mood="wave" size={320} />).container.firstElementChild as HTMLElement;
    expect([attr(fig, "aria-hidden"), fig.style.width, fig.style.height, attr(fig.querySelector("img"), "src")?.includes("sprout-wave")])
      .toEqual(["true", "320px", "320px", true]);
    cleanup(); renderReduced(<SproutFigure mood="joyful" label="Sprout waves hello" />);
    expect(role("img", "Sprout waves hello").querySelector("[data-still]")).not.toBeNull();
  });

  it("geometry, moments, hook waits, sulk state machine, and runFrames invariants", () => {
    const hit = rainbowHit(4), near = groundFromBox(BOX.w / 2, BOX.h - 10)!, far = groundFromBox(BOX.w / 2, HORIZON + 40)!;
    expect([hit.clip.startsWith("polygon("), hit.clip.split(",").length, hit.h >= 60, bandShare(50, 200), bandShare(300, 200),
      bandShare(50, 0), bandShare(Number.NaN, 200), groundFromBox(100, HORIZON - 1), far.gz > near.gz])
      .toEqual([true, 50, true, 0.25, 1, 0, 0, null, true]); expect(near.gx).toBeCloseTo(0.5);
    for (const last of MOMENT_KEYS) for (const r of [0, 0.25, 0.5, 0.75, 0.999]) expect(pickMoment(last, () => r)).not.toBe(last);
    expect(AUTO_MOMENTS).not.toContain("tummy");
    for (let r = 0; r < 1; r += 0.05) for (const last of [null, ...MOMENT_KEYS]) expect(pickMoment(last, () => r)).not.toBe("tummy");
    expect([nextMomentIn(() => 0), nextMomentIn(() => 0.999) < 70_000, momentPose(MOMENTS.pebble, 0), momentPose(MOMENTS.pebble, 500),
      momentPose(MOMENTS.pebble, momentLength(MOMENTS.pebble)), momentPose(MOMENTS.swim, 100), momentLength(MOMENTS.swim),
      momentPose(MOMENTS.doodle, 0), momentPose(MOMENTS.doodle, 800), momentLength(MOMENTS.doodle), MOMENTS.spin.spin,
      momentPose(MOMENTS.spin, 100)]).toEqual([
      40_000, true, "rockthrow-windup", "rockthrow-release", null, null, 4600, "stick-1", "stick-2", 4800, true, "dance-1",
    ]);
    expect(AUTO_MOMENTS).toEqual(expect.arrayContaining(["doodle", "spin"]));
    for (const key of MOMENT_KEYS) expect(MOMENTS[key].line).not.toMatch(/\b(eat|weight|fat|calorie|should|must)\b/i);

    vi.useFakeTimers();
    const h1 = renderHook(({ enabled }) => usePondMoments({ enabled, splash: () => {} }), { initialProps: { enabled: true } });
    let played = false;
    for (let t = 0; t < 80_000 && !played; t += 1000) {
      h1.rerender({ enabled: t % 30_000 < 28_000 }); act(() => { vi.advanceTimersByTime(1000); });
      played = h1.result.current.key !== null;
    }
    expect(played).toBe(true); h1.unmount();
    const h2 = renderHook(() => usePondMoments({ enabled: true, splash: () => {} }));
    act(() => { vi.advanceTimersByTime(39_000); }); act(() => { h2.result.current.play("tummy"); });
    act(() => { vi.advanceTimersByTime(momentLength(MOMENTS.tummy) + 100); }); expect(h2.result.current.key).toBeNull();
    for (let t = 0; t < 39_000; t += 1000) { act(() => { vi.advanceTimersByTime(1000); }); expect(h2.result.current.key).toBeNull(); }

    const s0 = initialSulk(), r1 = poke(s0, 0), r2 = poke(r1.state, 1000), r3 = poke(r2.state, 2000);
    expect([pose(s0, 0), sulkLine(s0, 0), nextChange(s0, 0), r1.reaction, r2.reaction, r3.reaction,
      pose(r3.state, 2000 + LOOK_BACK_MS - 1), pose(r3.state, 2000 + LOOK_BACK_MS + 1), sulkLine(r3.state, 2500),
      pose(r3.state, 2000 + POKE_SULK_MS + 1), poke(r2.state, 20_000).reaction]).toEqual([
      "fishing", null, null, "greet", "greet", "lookBack", "lookback", "sulk", SULK_LINES.poke, "fishing", "greet",
    ]);
    let s2 = s0; for (const t of [0, 500, 1000]) s2 = poke(s2, t).state;
    const r4 = poke(s2, 1500), r5 = poke(r4.state, 2000);
    expect([r4.reaction, pose(r4.state, 1600), sulkLine(r4.state, 1600), r5.reaction, r5.state.annoyedUntil,
      pose(r4.state, 1500 + ANNOYED_MS + 1)]).toEqual(["annoyed", "annoyed", SULK_LINES.annoyed, "ignored", 1500 + ANNOYED_MS, "sulk"]);
    let s3 = s0; for (const t of [0, 1, 2]) s3 = poke(s3, t).state;
    expect([nextChange(s3, 3), nextChange(s3, 2 + POKE_SULK_MS + 1)]).toEqual([2 + LOOK_BACK_MS, null]);

    const loops: FrameLoop[] = []; let queue: Array<(now: number) => void> = []; let visibility: DocumentVisibilityState = "visible";
    const start = (step: (now: number) => boolean) => { const l = run(step); loops.push(l); return l; };
    const flush = () => { const q = queue; queue = []; q.forEach((fn) => fn(0)); };
    vi.stubGlobal("requestAnimationFrame", (fn: (now: number) => void) => queue.push(fn));
    vi.stubGlobal("cancelAnimationFrame", () => { queue = []; });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    try {
      let moving = true; const step = vi.fn(() => moving); const l1 = start(step);
      flush(); flush(); expect([step.mock.calls.length, queue.length]).toEqual([2, 1]);
      moving = false; flush(); expect(queue).toHaveLength(0); l1.wake(); l1.wake(); expect(queue).toHaveLength(1);
      moving = true; visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); l1.wake();
      expect(queue).toHaveLength(0); visibility = "visible"; document.dispatchEvent(new Event("visibilitychange"));
      expect(queue).toHaveLength(1); moving = false; flush(); document.dispatchEvent(new Event("visibilitychange"));
      expect(queue).toHaveLength(0);
      const stopped = vi.fn(() => true); const l2 = start(stopped); l2.stop(); l2.wake(); flush(); expect(stopped).not.toHaveBeenCalled();
      let l3: FrameLoop | null = null, calls = 0;
      l3 = start(() => { calls += 1; if (calls === 1) l3?.wake(); return calls < 1; });
      flush(); expect(queue).toHaveLength(1); flush(); expect(queue).toHaveLength(0);
    } finally { loops.forEach((l) => l.stop()); }
  });
});
