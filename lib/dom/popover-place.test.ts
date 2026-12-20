import { describe, expect, it } from "vitest";
import { placePopover } from "./popover-place";

const BASE = { viewportWidth: 390, areaTop: 47, areaBottom: 734 };
const btn = (top: number, height = 44, left = 100, width = 120) => ({ top, bottom: top + height, left, right: left + width });
const place = (opts: Partial<Parameters<typeof placePopover>[0]> & { cardHeight: number }) =>
  placePopover({ ...BASE, trigger: btn(120), ...opts });
describe("placePopover", () => {
  it.each([
    ["sits below trigger with 16 px gutter", { cardHeight: 300 },
      { side: "below", top: 172, left: 16, width: 358, maxHeight: 655, originX: 144, originY: -30 }],
    ["caps width at 480 px on wide screen", { viewportWidth: 1024, cardHeight: 200 }, { width: 480, left: 272 }],
    ["flips above when no room below", { trigger: btn(600), cardHeight: 300 }, { side: "above", top: 292, originY: 330 }],
    ["never lets tall card leave band", { trigger: btn(100), cardHeight: 5000 }, { top: 63, maxHeight: 655 }],
  ])("%s", (_n, opts, want) => expect(place(opts)).toMatchObject(want));
  it("takes the roomier side and clamps when neither fits", () => {
    const p = place({ trigger: btn(380), cardHeight: 600 });
    expect(p.side).toBe("above");
    expect(p.top).toBeGreaterThanOrEqual(63);
    expect(p.top + Math.min(600, p.maxHeight)).toBeLessThanOrEqual(718);
  });
  it("centres when there is no trigger", () => {
    const p = place({ trigger: null, cardHeight: 300 });
    expect(p).toMatchObject({ side: "center", top: 63 + (p.maxHeight - 300) / 2, originX: p.width / 2, originY: 150 });
  });
  it("centres for zero-size or off-screen triggers", () => {
    expect(place({ trigger: { top: 0, bottom: 0, left: 0, right: 0 }, cardHeight: 200 }).side).toBe("center");
    expect(place({ trigger: btn(2000), cardHeight: 200 }).side).toBe("center");
  });
  it("keeps chosen side while growing", () => {
    const first = place({ trigger: btn(300), cardHeight: 200 });
    expect(first.side).toBe("below");
    const grown = place({ trigger: btn(300), cardHeight: 500, side: first.side });
    expect(grown.side).toBe("below");
    expect(grown.top + 500).toBeLessThanOrEqual(718);
  });
  it("anchors above card from bottom edge when layerHeight is set", () => {
    const first = place({ trigger: btn(640), cardHeight: 300, layerHeight: 844 });
    expect(first).toMatchObject({ side: "above", bottom: 212 });
    expect(place({ trigger: btn(640), cardHeight: 420, layerHeight: 844, side: first.side }).bottom).toBe(first.bottom);
    expect(place({ cardHeight: 300, layerHeight: 844 }).bottom).toBeUndefined();
    expect(place({ trigger: btn(640), cardHeight: 300 }).bottom).toBeUndefined();
  });
  it("keeps side when keyboard covers trigger, clamped above it", () => {
    const opened = place({ trigger: btn(640), cardHeight: 300 });
    expect(place({ areaBottom: 508, trigger: btn(640), cardHeight: 300, side: opened.side }))
      .toMatchObject({ side: "above", top: 192 });
  });
});
