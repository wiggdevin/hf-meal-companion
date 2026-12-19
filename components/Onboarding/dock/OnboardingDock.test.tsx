// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MotionConfig } from "motion/react";
import OnboardingDock from "./OnboardingDock";
import { btn, pressed, qBtn, tap } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

afterEach(cleanup);

describe("OnboardingDock", () => {
  it("mic mode renders Send when unwired, Record when wired, and gates Send on mic ownership", () => {
    const onSubmit = vi.fn(); const onMicTap = vi.fn();
    render(<OnboardingDock mode="mic" reduce={false} value="34" onSubmit={onSubmit} />);
    expect(qBtn("Record")).toBeNull(); tap("Send"); expect(onSubmit).toHaveBeenCalledWith("34");
    cleanup(); onSubmit.mockClear();
    render(<OnboardingDock mode="mic" reduce={false} value="" placeholder="Tell JADOS" onMicTap={vi.fn()} />);
    screen.getByRole("textbox", { name: "Tell JADOS" });
    expect([screen.queryByRole("searchbox"), screen.queryByRole("group")]).toEqual([null, null]); btn("Record");
    cleanup();
    const { rerender } = render(<OnboardingDock mode="mic" reduce={false} value="34" onSubmit={onSubmit}
      onMicTap={onMicTap} micLabel="Say it" />);
    tap("Say it"); expect(onMicTap).toHaveBeenCalledTimes(1);
    tap("Send"); expect(onSubmit).toHaveBeenCalledWith("34");
    rerender(<OnboardingDock mode="mic" reduce={false} value="34 and" onSubmit={onSubmit}
      onMicTap={onMicTap} micLabel="Say it" listening micActive micSeconds={12} />);
    expect(qBtn("Send")).toBeNull();
    expect([pressed("Stop dictation"), btn("Stop dictation").textContent]).toEqual(["true", "12"]);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" }); expect(onSubmit).toHaveBeenCalledTimes(1);
    rerender(<OnboardingDock mode="mic" reduce={false} value="34" onSubmit={onSubmit}
      onMicTap={onMicTap} micLabel="Say it" listening micBusy />);
    tap("Writing down what you said"); expect(onMicTap).toHaveBeenCalledTimes(1);
  });

  it("chips, game, and confirm modes invoke their handlers with expected roles", () => {
    const onPick = vi.fn(); const onEscape = vi.fn(); const onConfirm = vi.fn();
    render(<OnboardingDock mode="chips" reduce={false} onPick={onPick}
      chips={[{ key: "none", label: "No, nothing", emphasis: "largest" }, { key: "rule", label: "Allergy or rule" }]} />);
    screen.getByRole("group", { name: "Choose one" }); tap("No, nothing"); expect(onPick).toHaveBeenCalledWith("none");
    cleanup();
    render(<OnboardingDock mode="game" reduce={false} escapeLabel="Pick for me" onEscape={onEscape} />);
    tap("Pick for me"); expect(onEscape).toHaveBeenCalledTimes(1); expect(screen.queryByRole("searchbox")).toBeNull();
    cleanup();
    render(<OnboardingDock mode="confirm" reduce={false} confirmLabel="That's me" onConfirm={onConfirm} />);
    tap("That's me"); expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("morphs in place, keeps reduced-motion parity, makes outgoing mode inert, and manages focus", async () => {
    const { rerender, container } = render(<OnboardingDock mode="mic" reduce={false} value="" />);
    const dock = container.querySelector('[data-onboarding-dock="true"]'); expect(dock).not.toBeNull();
    rerender(<OnboardingDock mode="confirm" reduce={false} confirmLabel="That's me" />);
    expect(container.querySelector('[data-onboarding-dock="true"]')).toBe(dock);
    expect(dock?.getAttribute("data-mode")).toBe("confirm");
    cleanup();
    const r2 = render(<MotionConfig reducedMotion="always">
      <OnboardingDock mode="chips" reduce chips={[{ key: "a", label: "A" }, { key: "b", label: "B" }]} /></MotionConfig>);
    btn("A"); btn("B");
    r2.rerender(<MotionConfig reducedMotion="always"><OnboardingDock mode="mic" reduce value="" /></MotionConfig>);
    r2.rerender(<MotionConfig reducedMotion="always"><OnboardingDock mode="confirm" reduce confirmLabel="That's me" /></MotionConfig>);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(r2.container.querySelectorAll('[data-onboarding-dock="true"] button').length).toBeGreaterThan(0);
    cleanup();
    const r3 = render(<MotionConfig reducedMotion="always">
      <OnboardingDock mode="chips" reduce chips={[{ key: "a", label: "A" }]} /></MotionConfig>);
    btn("A").focus();
    r3.rerender(<MotionConfig reducedMotion="always"><OnboardingDock mode="confirm" reduce confirmLabel="That's me" /></MotionConfig>);
    await vi.waitFor(() => expect(document.activeElement).toBe(btn("That's me")));
    cleanup();
    const r4 = render(<OnboardingDock mode="chips" reduce chips={[{ key: "a", label: "A" }]} />);
    expect(document.activeElement).not.toBe(btn("A"));
    r4.rerender(<OnboardingDock mode="confirm" reduce confirmLabel="That's me" />);
    expect(document.activeElement?.tagName).not.toBe("BUTTON");
  });
});
