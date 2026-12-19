// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PhotoResult from "@/components/plan/PhotoResult";
import PlanComposer from "@/components/plan/PlanComposer";
import {
  FLANK, RISE, TAB_GLYPH, plateauWidth, tabBox, tabLeftOffset, tabPath, tabRegionPath,
} from "@/components/plan/composer/tab-shape";
import PhotoPrivacyNotice from "@/components/ui/PhotoPrivacyNotice";
import { DOCUMENT_ACCEPT } from "@/lib/plan/document-files";
import type { InspireResult } from "@/lib/plan/inspire-types";
import { COMPOSER_HEIGHT, COMPOSER_WIDTH, baseComposer, installComposerFormBox } from "./_composer";

const PLUS = "Add a photo or file", NOTICE = /keep medicines, prescriptions and labels/i;
const btn = (n: string | RegExp) => screen.getByRole("button", { name: n });
const qBtn = (n: string | RegExp) => screen.queryByRole("button", { name: n });
const exp = (el: Element) => el.getAttribute("aria-expanded");
const file = (name = "plate.jpg", type = "image/jpeg") => new File(["x"], name, { type });
const gone = (name: string) => waitFor(() => expect(qBtn(name)).toBeNull());
installComposerFormBox();
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function setup(props: Partial<Parameters<typeof PlanComposer>[0]> = {}) {
  const onPhoto = vi.fn(), onDocument = vi.fn();
  const view = render(<div><button type="button">Elsewhere</button>
    <PlanComposer draft="" onDraft={() => {}} onSubmit={() => {}} onPhoto={onPhoto} onDocument={onDocument}
      busy={false} {...props} /></div>);
  const input = (name: string) => view.container.querySelector<HTMLInputElement>(`input[data-photo-input="${name}"]`);
  return { ...view, onPhoto, onDocument, input, plus: () => btn(PLUS) };
}

describe("PlanComposer + tab, privacy notice and PhotoResult switch", () => {
  it("toggles aria/inert, centres >=44px halves left of +, preserves focus order and feeds inputs", async () => {
    const { plus, container } = setup({ draft: "tacos" });
    const tab = document.getElementById(plus().getAttribute("aria-controls")!)!, box = tabBox(COMPOSER_HEIGHT, 2);
    expect([exp(plus()), qBtn("Take a photo"), qBtn("Upload a meal plan or document"), tab.getAttribute("role"),
      tab.style.left, tab.style.right, tab.style.top, tab.style.height, tab.style.width])
      .toEqual(["false", null, null, "group", `${box.left}px`, "", `${-RISE}px`, `${RISE}px`, `${box.width}px`]);
    fireEvent.click(plus());
    const buttons = Array.from(tab.querySelectorAll("button"));
    expect([exp(plus()), tab.hasAttribute("inert"), buttons.map((b) => b.getAttribute("aria-label")),
      buttons.map((b) => b.querySelector("svg")?.getAttribute("width"))])
      .toEqual(["true", false, ["Upload a meal plan or document", "Take a photo"], [String(TAB_GLYPH), String(TAB_GLYPH)]]);
    const c0 = box.left + box.width / 4, c1 = box.left + (box.width * 3) / 4;
    const mid = tabLeftOffset(COMPOSER_HEIGHT) + plateauWidth(2) / 2;
    expect(c0 + c1).toBeCloseTo(2 * mid);
    expect([c0 - TAB_GLYPH / 2 >= tabLeftOffset(COMPOSER_HEIGHT) - 1,
      c1 + TAB_GLYPH / 2 <= tabLeftOffset(COMPOSER_HEIGHT) + plateauWidth(2) + 1,
      box.width / 2 >= 44, RISE - TAB_GLYPH >= 8]).toEqual([true, true, true, true]);
    const order = Array.from(container.querySelector("form")!.querySelectorAll<HTMLElement>("button, input"))
      .filter((n) => !n.hidden && n.tabIndex >= 0 && !n.closest("[inert]")).map((n) => n.getAttribute("aria-label"));
    expect(order).toEqual([PLUS, "Upload a meal plan or document", "Take a photo", "Ask for a meal idea", "Send"]);
    fireEvent.click(plus()); expect(exp(plus())).toBe("false");
    await gone("Take a photo"); expect(tab.hasAttribute("inert")).toBe(true);
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(plus()); fireEvent.click(btn("Take a photo"));
    const cam = container.querySelector<HTMLInputElement>('input[data-photo-input="camera"]')!;
    expect([click.mock.contexts.at(-1), cam.hasAttribute("capture"), cam.accept]).toEqual([cam, false, "image/*"]);
    cleanup(); const s2 = setup();
    fireEvent.click(s2.plus()); fireEvent.click(btn("Upload a meal plan or document"));
    expect([click.mock.contexts.at(-1), s2.input("document")!.hasAttribute("capture"), s2.input("document")!.accept])
      .toEqual([s2.input("document"), false, DOCUMENT_ACCEPT]);
    const plate = file(); fireEvent.change(s2.input("camera")!, { target: { files: [plate] } });
    expect([s2.onPhoto.mock.calls, exp(s2.plus()), document.activeElement]).toEqual([[[plate]], "false", s2.plus()]);
    await gone("Take a photo");
    const plan = file("plan.pdf", "application/pdf"); fireEvent.change(s2.input("document")!, { target: { files: [plan] } });
    expect([s2.onDocument.mock.calls, s2.onPhoto.mock.calls.length]).toEqual([[[plan]], 1]);
    fireEvent.click(s2.plus()); fireEvent.pointerDown(screen.getByRole("textbox")); expect(exp(s2.plus())).toBe("true");
    fireEvent.pointerDown(btn("Elsewhere")); expect(exp(s2.plus())).toBe("false");
    const sheet = vi.fn(); document.addEventListener("keydown", sheet);
    try {
      fireEvent.click(s2.plus()); fireEvent.keyDown(btn("Take a photo"), { key: "Escape" });
      expect([exp(s2.plus()), document.activeElement, sheet.mock.calls.length]).toEqual(["false", s2.plus(), 0]);
      await gone("Take a photo"); fireEvent.keyDown(s2.plus(), { key: "Escape" });
      expect(sheet).toHaveBeenCalledTimes(1);
    } finally { document.removeEventListener("keydown", sheet); }
    cleanup(); const up = setup({ onDocument: undefined, upload: true });
    fireEvent.click(up.plus()); fireEvent.click(btn("Upload a photo"));
    expect([click.mock.contexts.at(-1), up.input("upload")!.hasAttribute("capture"), up.input("document")])
      .toEqual([up.input("upload"), false, null]);
    const photo = file(); fireEvent.change(up.input("upload")!, { target: { files: [photo] } });
    expect(up.onPhoto).toHaveBeenCalledWith(photo);
    cleanup(); const log = setup({ cameraFirst: "Snap what you ate" });
    fireEvent.click(btn(/Snap what you ate/));
    expect([click.mock.contexts.at(-1), log.input("camera")!.hasAttribute("capture")]).toEqual([log.input("camera"), false]);
    fireEvent.click(log.plus());
    expect([qBtn("Take a photo"), Boolean(btn("Upload a meal plan or document"))]).toEqual([null, true]);
  });
  it("morphs one SVG path with clipped tint, matches geometry helpers, shows privacy notice and PhotoResult switch", async () => {
    const { container, plus } = setup(), svg = container.querySelector("svg[data-tab-motion]")!;
    const fill = () => svg.querySelector("path[data-shape-fill]")!.getAttribute("d")!, plateau = plateauWidth(2);
    const tp = (rise: number, spread: number) => tabPath({ width: COMPOSER_WIDTH, height: COMPOSER_HEIGHT, rise, spread, plateau });
    const flat = tp(0, 0), raised = tp(RISE, 1);
    expect([svg.getAttribute("data-tab-motion"), fill()]).toEqual(["morph", flat]);
    fireEvent.click(plus()); await waitFor(() => expect(fill()).toBe(raised), { timeout: 3000 });
    const tint = svg.querySelector("path[data-shape-tab]")!;
    const clip = svg.querySelector(`clipPath#${CSS.escape(tint.getAttribute("clip-path")!.slice(5, -1))} path`)!;
    const region = tabRegionPath({ width: COMPOSER_WIDTH, height: COMPOSER_HEIGHT, rise: RISE, spread: 1, plateau });
    expect([tint.getAttribute("d"), clip.getAttribute("d")]).toEqual([raised, region]);
    fireEvent.click(plus()); await waitFor(() => expect(fill()).toBe(flat), { timeout: 3000 });
    const ys = (d: string) => Array.from(d.matchAll(/-?\d+(?:\.\d+)?/g), (m) => Number(m[0])), flatS = tp(0, 1);
    const r = COMPOSER_HEIGHT / 2, a = r + FLANK, b = a + plateau, narrow = tp(RISE, 0);
    expect([Math.min(...ys(flatS)) >= 0, tp(-3, 1), raised.includes(`M${r} 0 L${r} 0 C`),
      raised.includes(`${a} -${RISE} L${b} -${RISE}`), raised.includes(`${b + FLANK} 0 L${COMPOSER_WIDTH - r} 0`),
      b + FLANK < COMPOSER_WIDTH - r - 40, Math.min(...ys(raised)), region.startsWith(`M${r} 0 C`),
      region.endsWith(`${r + 2 * FLANK + plateau} 0 Z`), raised.includes(region.slice(region.indexOf("C"), -2)),
      Math.min(...ys(region)), Math.max(...ys(region).filter((_, i) => i % 2 === 1))])
      .toEqual([true, flatS, true, true, true, true, -RISE, true, true, true, -RISE, 0]);
    const top = narrow.match(new RegExp(` (-?[\\d.]+) -${RISE} L(-?[\\d.]+) -${RISE}`))!;
    expect(Number(top[2]) - Number(top[1])).toBeLessThan(plateau);

    cleanup(); baseComposer(); expect(screen.queryByText(NOTICE)).toBeNull();
    cleanup(); baseComposer({ onDocument: () => {}, photoNotice: <PhotoPrivacyNotice /> });
    expect([qBtn("Take a photo"), Boolean(screen.getByText(NOTICE))]).toEqual([null, true]);
    fireEvent.click(btn(PLUS)); expect([Boolean(btn("Take a photo")), Boolean(screen.getByText(NOTICE))]).toEqual([true, true]);
    cleanup(); baseComposer({ cameraFirst: "Snap what you ate", photoNotice: <PhotoPrivacyNotice /> });
    expect([Boolean(btn(/Snap what you ate/)), Boolean(screen.getByText(NOTICE))]).toEqual([true, true]);

    cleanup();
    const plate: InspireResult = { kind: "plate", title: "Chicken and rice", ingredients: [],
      plate: { kcal: 600, protein: 40, carbs: 70, fat: 12, title: "Chicken and rice",
        items: [{ name: "Chicken", grams: 150 }, { name: "Rice", grams: 200 }] } as never };
    const onSwitch = vi.fn();
    const { rerender } = render(<PhotoResult result={plate} label="Meal 2" targetKcal={700} busy={false} logging={null}
      onLogPlate={vi.fn()} onPick={vi.fn()} onSwitch={onSwitch} />);
    const line = screen.getByLabelText("Not right?");
    const cur = within(line).getByRole("button", { name: "Log it instead" }) as HTMLButtonElement;
    fireEvent.click(within(line).getByRole("button", { name: "Pick from menu instead" }));
    expect([cur.disabled, cur.getAttribute("aria-current"), onSwitch.mock.calls]).toEqual([true, "true", [["menu"]]]);
    rerender(<PhotoResult result={plate} label="Meal 2" targetKcal={700} busy logging="plate"
      onLogPlate={vi.fn()} onPick={vi.fn()} onSwitch={vi.fn()} />);
    expect((within(screen.getByLabelText("Not right?")).getAllByRole("button") as HTMLButtonElement[])
      .every((x) => x.disabled)).toBe(true);
    rerender(<PhotoResult result={plate} label="Meal 2" targetKcal={700} busy={false} logging={null}
      onLogPlate={vi.fn()} onPick={vi.fn()} />);
    expect(screen.queryByLabelText("Not right?")).toBeNull();
  });
});
