// @vitest-environment jsdom
/** ActionFeedback writes on TargetsSection (FluidVoice F01-F09). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import TargetsSection from "@/components/settings/TargetsSection";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";

afterEach(cleanup);

describe("Settings action feedback", () => {
  const settings = {
    ...defaultSettings(), heightCm: 165, heightUnit: "ft_in" as const, weightKg: 60, weightUnit: "lb" as const,
    birthYear: 1996, sex: "female" as const, activityLevel: "moderate" as const, goal: "recomp" as const, trainingWeekdays: [1, 3],
  };
  const FAILED = "Couldn't save that change — try again when you have a connection.";
  const vibrate = vi.fn(() => true);
  /** An edit of the training days is a function of what is saved by its turn. */
  type Edit = Parameters<React.ComponentProps<typeof TargetsSection>["onProfileChange"]>[0];
  const patchOf = (edit: Edit, saved: Settings) => (typeof edit === "function" ? edit(saved) : edit);
  const renderTargets = (onChange: (patch: object) => void | Promise<unknown>) => {
    let saved: Settings = settings;
    return render(<TargetsSection settings={settings} onProfileChange={(edit) => {
      const patch = patchOf(edit, saved); saved = { ...saved, ...patch }; return onChange(patch);
    }} onEditDetails={() => {}} />);
  };
  const tapDay = (day = "Friday") => fireEvent.click(screen.getByRole("button", { name: `Training day ${day}` }));
  const deferred = () => { let go!: () => void; const p = new Promise<void>((r) => { go = r; }); return { p, go }; };
  const flush = () => act(async () => {});
  beforeEach(() => { vibrate.mockClear(); Object.defineProperty(window.navigator, "vibrate", { configurable: true, value: vibrate }); });

  it("glows the card and plays the shared haptic once a write lands", async () => {
    const onChange = vi.fn(async () => {});
    const { container } = renderTargets(onChange);
    await act(async () => { tapDay(); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ trainingWeekdays: [1, 3, 5] });
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-feedback-state="success"]')).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("shows the shared alert on failure and plays no success haptic", async () => {
    renderTargets(vi.fn(async () => { throw new Error("offline"); }));
    await act(async () => { tapDay(); });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(FAILED);
    expect(alert.querySelector('button[aria-label="Dismiss notification"]')).toBeTruthy();
    expect(vibrate).not.toHaveBeenCalled();
  });
  it("puts quick edits in line at the tap, in tap order, and reports a failure in the second", async () => {
    const first = deferred();
    const onChange = vi.fn().mockImplementationOnce(() => first.p).mockImplementationOnce(async () => { throw new Error("offline"); });
    renderTargets(onChange);
    expect(screen.getByRole("button", { name: "Training day Monday" }).getAttribute("aria-pressed")).toBe("true");
    tapDay("Friday"); tapDay("Sunday");
    expect(onChange.mock.calls).toEqual([[{ trainingWeekdays: [1, 3, 5] }], [{ trainingWeekdays: [0, 1, 3, 5] }]]);
    await act(async () => { first.go(); }); await flush(); await flush();
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toContain(FAILED);
  });
  it("adds up training days tapped while earlier taps are still saving", async () => {
    const gates = [deferred(), deferred(), deferred(), deferred()], sent: (number[] | null | undefined)[] = [];
    let saved: Settings = { ...settings, trainingWeekdays: [] };
    function Host() {
      const [cur, setCur] = useState(saved);
      return <TargetsSection settings={cur} onProfileChange={async (edit) => {
        const patch = patchOf(edit, saved); saved = { ...saved, ...patch };
        const n = sent.length; sent[n] = patch.trainingWeekdays; await gates[n].p;
        if (n === 3) throw new Error("offline");
        setCur((c) => ({ ...c, ...patch }));
      }} onEditDetails={() => {}} />;
    }
    render(<Host />);
    const on = () => screen.getAllByRole("button", { name: /^Training day / })
      .filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
    tapDay("Monday"); tapDay("Wednesday"); tapDay("Friday");
    expect(on()).toEqual(["Mon", "Wed", "Fri"]);
    for (const g of gates.slice(0, 3)) { await act(async () => { g.go(); }); await flush(); }
    expect(sent).toEqual([[1], [1, 3], [1, 3, 5]]);
    expect(on()).toEqual(["Mon", "Wed", "Fri"]);
    // A tap that cannot be saved goes back to the saved days and says so.
    tapDay("Monday"); await flush(); expect(on()).toEqual(["Wed", "Fri"]);
    await act(async () => { gates[3].go(); }); await flush();
    expect(on()).toEqual(["Mon", "Wed", "Fri"]);
    expect(screen.getByRole("alert").textContent).toContain(FAILED);
  });
  it("handles a rejection at once even while queued behind an earlier write", async () => {
    const unhandled = vi.fn(); process.on("unhandledRejection", unhandled);
    try {
      const first = deferred(); let calls = 0; // plain fn: vi.fn attaches its own handler
      renderTargets(() => (calls += 1) === 1 ? first.p : Promise.reject(new Error("offline")));
      tapDay("Friday"); tapDay("Sunday");
      await new Promise((r) => setTimeout(r, 20)); expect(unhandled).not.toHaveBeenCalled();
      await act(async () => { first.go(); }); await flush();
      expect(screen.getByRole("alert").textContent).toContain(FAILED);
    } finally { process.off("unhandledRejection", unhandled); }
  });
  it("settles quietly when the account changed before the write landed", async () => {
    await resetTestAccount(); const first = deferred();
    const { container } = renderTargets(vi.fn(() => first.p));
    tapDay(); await resetTestAccount("22222222-2222-4222-8222-222222222222");
    await act(async () => { first.go(); }); await flush();
    expect([vibrate.mock.calls.length, container.querySelector('[data-feedback-state="success"]'), screen.queryByRole("alert")])
      .toEqual([0, null, null]);
  });
});
