// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import AwardPlayer from "./AwardPlayer";
import CareNotes, { nextNote, type CareNote } from "./CareNotes";
import { AWARDS, MATERIAL_ART, awardByKey } from "./awards";
import MascotPicker from "./MascotPicker";
import { MASCOTS, MASCOT_KEYS, mascotOf, type MascotKey } from "@/components/today/island/mascots";
import { SproutFigure } from "@/components/today/island/SproutFigure";
import { readMuted, writeMuted } from "./sound";
import { attr, btn, clickBtn, publicAssetExists, qBtn, reduced, renderReduced,
  role } from "@/tests/helpers/coloc/components/today/_test-helpers";

afterEach(() => { cleanup(); vi.restoreAllMocks(); writeMuted(false); window.localStorage.clear(); });

describe("awards, notes, mascots, sound", () => {
  it("validates award catalog safety/assets and closes AwardPlayer on Done or Escape under reduced motion", () => {
    expect(new Set(AWARDS.map((a) => a.key)).size).toBe(AWARDS.length);
    for (const src of Object.values(MATERIAL_ART)) expect(publicAssetExists(src), src).toBe(true);
    for (const a of AWARDS) {
      expect(a.line).not.toMatch(/\b(eat|should|must|try to|don't|need to)\b/i);
      expect(a.title).not.toMatch(/\b(lose|lost|calorie|deficit|skip)\b/i);
      expect(a.trigger).not.toMatch(/under (target|calories)|deficit|less sleep|fast/i);
    }
    expect(awardByKey("weight-milestone")?.trigger).toMatch(/opt-in AND a loss goal/);
    const onClose = vi.fn();
    const v1 = renderReduced(<AwardPlayer award={awardByKey("workout-pair")!} onClose={onClose} />);
    expect([Boolean(role("dialog", "Award: Two in a row")), Boolean(screen.getByText("Two workout days in a row.")),
      qBtn("Replay")]).toEqual([true, true, null]);
    clickBtn("Done"); expect(onClose).toHaveBeenCalledTimes(1); v1.unmount();
    renderReduced(<AwardPlayer award={awardByKey("seven-days")!} onClose={onClose} />);
    fireEvent.keyDown(role("dialog"), { key: "Escape" }); expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("prioritizes CareNotes, offers Watch politely, names chosen mascot, and keeps one live region", () => {
    const tip: CareNote = { id: "t", type: "tip", title: "A tip", text: "Tap the rainbow." };
    const sys: CareNote = { id: "s", type: "system", text: "Saved here. Sync is pending." };
    const acc: CareNote = { id: "a", type: "accolade", award: awardByKey("goal-5")! };
    const tip2: CareNote = { id: "t2", type: "tip", title: "Another", text: "x" };
    expect([nextNote([tip, acc, sys])?.id, nextNote([tip, acc])?.id, nextNote([]), nextNote([tip, tip2])?.id])
      .toEqual(["s", "a", null, "t2"]);
    const onWatch = vi.fn();
    const v1 = renderReduced(<CareNotes note={acc} onWatch={onWatch} onDismiss={() => {}} />);
    expect(attr(role("status"), "aria-live")).toBe("polite");
    clickBtn("Watch"); expect(onWatch).toHaveBeenCalledWith(acc.award); v1.unmount();
    const week: CareNote = { id: "w", type: "accolade", award: awardByKey("seven-days")! };
    const v2 = renderReduced(<CareNotes note={week} mascot="peapod" onWatch={() => {}} onDismiss={() => {}} />);
    for (const el of [role("status"), document.querySelector<HTMLElement>("[data-type='accolade']")!]) {
      expect([el.textContent?.includes("A week of days recorded with Pod."), el.textContent?.includes("Sprout")]).toEqual([true, false]);
    }
    v2.unmount();
    const v3 = renderReduced(<CareNotes note={null} onWatch={() => {}} onDismiss={() => {}} />);
    const region = role("status"); expect(region.textContent).toBe("");
    v3.rerender(reduced(<CareNotes note={tip} place="bottom" onWatch={() => {}} onDismiss={() => {}} />));
    expect([role("status"), region.textContent?.includes(tip.text), screen.getAllByRole("status").length,
      Boolean(v3.container.querySelector("[data-place='bottom']"))]).toEqual([region, true, 1, true]);
  });

  it("validates mascot poses/assets/copy, SproutFigure key, MascotPicker, and Sound off persistence", () => {
    expect(MASCOT_KEYS).toEqual(["sprout", "blueberry", "mushroom", "peapod"]);
    for (const key of MASCOT_KEYS) {
      const art = MASCOTS[key].art;
      expect(Object.keys(art).sort()).toEqual(["content", "droopy", "joyful", "listening", "pointing", "sleepy", "thinking", "wave"]);
      for (const src of Object.values(art)) expect(publicAssetExists(src)).toBe(true);
      expect(MASCOTS[key].line).not.toMatch(/\b(eat|weight|calorie|should|must|diet)\b/i);
    }
    expect([mascotOf("blueberry").name, mascotOf("dragon").key, mascotOf(null).key]).toEqual(["Blu", "sprout", "sprout"]);
    const fig = render(<SproutFigure mascot="mushroom" mood="wave" label="Button" />);
    expect(attr(fig.container.querySelector("img"), "src")).toContain("mascots%2Fmushroom%2Fwave"); fig.unmount();
    function Harness() { const [v, setV] = useState<MascotKey>("sprout"); return <MascotPicker value={v} onChange={setV} />; }
    renderReduced(<Harness />); expect(attr(btn("Sprout"), "aria-pressed")).toBe("true"); clickBtn("Blu");
    expect([attr(btn("Blu"), "aria-pressed"), Boolean(role("img", "Blu")),
      Boolean(screen.getByText("A round blueberry with rosy cheeks.")),
      document.querySelector("[aria-live]")?.textContent]).toEqual(["true", true, true, "Blu is your companion now."]);
    writeMuted(true); expect([window.localStorage.getItem("care:sound-muted"), readMuted()]).toEqual(["1", true]); writeMuted(false);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("private window"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("private window"); });
    expect(readMuted()).toBe(false); writeMuted(true); expect(readMuted()).toBe(true); writeMuted(false); expect(readMuted()).toBe(false);
  });
});
