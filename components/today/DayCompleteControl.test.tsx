// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DayCompleteControl, {
  DAY_COMPLETE_HINT, dayCompleteLabel, hasLoggedFood, showsDayComplete,
} from "./DayCompleteControl";
import type { StoredDay } from "@/lib/types";
import { attr, btn, clickBtn, qRole, qTxt, role } from "@/tests/helpers/coloc/components/today/_test-helpers";

const TODAY = "2026-10-04", EARLIER = "2026-10-02", QUESTION = "A meal may not be logged yet.";
const LOGGED: StoredDay = { date: TODAY, eaten: { "meal-1": "2026-10-04T08:10:00.000Z" } };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const box = (day: "today" | "that day" = "today") => role("checkbox", `I logged everything I ate ${day}`);
const harness = (initial: StoredDay, fail = false) => {
  let day = initial; let release: (() => void) | null = null;
  const save = vi.fn((_date: string, complete: boolean) => new Promise<StoredDay>((res, rej) => {
    release = () => {
      if (fail) { rej(new Error("offline")); return; }
      day = { ...day, dayCompleteAt: complete ? "2026-10-04T21:00:00.000Z" : undefined }; res(day);
    };
  }));
  return { save, readDay: () => day, settle: async () => { await act(async () => { release?.(); }); } };
};
afterEach(cleanup);

describe("DayCompleteControl", () => {
  it("gates visibility, labels today vs earlier day, and renders empty with nothing logged", () => {
    expect([showsDayComplete(LOGGED, TODAY, TODAY), showsDayComplete({ ...LOGGED, date: EARLIER }, EARLIER, TODAY),
      showsDayComplete({ date: EARLIER, dayCompleteAt: "2026-10-02T21:00:00.000Z" }, EARLIER, TODAY),
      showsDayComplete({ date: TODAY, extras: [{ id: "x" } as never] }, TODAY, TODAY),
      showsDayComplete({ date: TODAY }, TODAY, TODAY), showsDayComplete(undefined, TODAY, TODAY),
      showsDayComplete({ ...LOGGED, date: "2026-10-05" }, "2026-10-05", TODAY), hasLoggedFood({ date: TODAY, eaten: {} }),
      dayCompleteLabel(TODAY, TODAY), dayCompleteLabel(EARLIER, TODAY)]).toEqual([
      true, true, true, true, false, false, false, false, "I logged everything I ate today", "I logged everything I ate that day",
    ]);
    const el = render(<DayCompleteControl date={TODAY} today={TODAY} readDay={() => ({ date: TODAY })} save={vi.fn()} />);
    expect(el.container.innerHTML).toBe("");
  });

  it("shows pending tick, deduplicates clicks, commits, clears earlier day, and retries on failure", async () => {
    const h = harness(LOGGED);
    const v1 = render(<DayCompleteControl date={TODAY} today={TODAY} readDay={h.readDay} save={h.save} />);
    expect([attr(box(), "aria-checked"), screen.getByText(DAY_COMPLETE_HINT).id]).toEqual(["false", attr(box(), "aria-describedby")]);
    fireEvent.click(box()); await waitFor(() => expect(attr(box(), "aria-busy")).toBe("true"));
    expect([attr(box(), "aria-checked"), attr(box(), "aria-disabled"), box().hasAttribute("disabled")]).toEqual(["true", "true", false]);
    fireEvent.click(box()); expect([h.save.mock.calls.length, h.save.mock.calls[0]]).toEqual([1, [TODAY, true]]);
    await h.settle(); await waitFor(() => expect(attr(box(), "data-feedback-state")).toBe("success"));
    expect([attr(box(), "aria-checked"), Boolean(h.readDay().dayCompleteAt), qRole("alert")]).toEqual(["true", true, null]); v1.unmount();

    const h2 = harness({ ...LOGGED, date: EARLIER, dayCompleteAt: "2026-10-02T21:00:00.000Z" });
    const v2 = render(<DayCompleteControl date={EARLIER} today={TODAY} readDay={h2.readDay} save={h2.save} />);
    expect(attr(box("that day"), "aria-checked")).toBe("true"); fireEvent.click(box("that day"));
    await waitFor(() => expect(h2.save).toHaveBeenCalledWith(EARLIER, false)); await h2.settle();
    await waitFor(() => expect(attr(box("that day"), "aria-checked")).toBe("false"));
    expect(h2.readDay().dayCompleteAt).toBeUndefined(); v2.unmount();

    const h3 = harness(LOGGED, true);
    render(<DayCompleteControl date={TODAY} today={TODAY} readDay={h3.readDay} save={h3.save} />);
    fireEvent.click(box()); await waitFor(() => expect(h3.save).toHaveBeenCalledTimes(1)); await h3.settle();
    expect([(await screen.findByRole("alert")).textContent?.includes("The day was not marked."), attr(box(), "aria-checked")])
      .toEqual([true, "false"]);
    clickBtn("Try again"); await waitFor(() => expect(h3.save).toHaveBeenCalledTimes(2));
    expect(h3.save).toHaveBeenLastCalledWith(TODAY, true);
  });

  it("Jev nudge sends counts only, supports Mark anyway/Dismiss, re-queries dates, and ignores false/err/pending", async () => {
    const h = harness(LOGGED); const checkNudge = vi.fn().mockResolvedValue(true);
    const v1 = render(<DayCompleteControl date={TODAY} today={TODAY} readDay={h.readDay} save={h.save}
      checkNudge={checkNudge} nudgeSettleMs={0} />);
    await waitFor(() => expect(checkNudge).toHaveBeenCalledTimes(1));
    expect(Object.keys(checkNudge.mock.calls[0][0]).sort())
      .toEqual(["entryCount", "isToday", "lastEntryHour", "localHour", "mealsEaten"]);
    await settle(); fireEvent.click(box()); expect(await screen.findByText(QUESTION)).toBeTruthy();
    const anyway = btn("Mark anyway"); expect([h.save.mock.calls.length, document.activeElement]).toEqual([0, anyway]);
    fireEvent.click(box()); expect(h.save).not.toHaveBeenCalled(); fireEvent.click(anyway);
    await waitFor(() => expect(h.save).toHaveBeenCalledWith(TODAY, true)); expect(h.save).toHaveBeenCalledTimes(1); v1.unmount();

    const h2 = harness(LOGGED);
    const v2 = render(<DayCompleteControl date={TODAY} today={TODAY} readDay={h2.readDay} save={h2.save}
      checkNudge={vi.fn().mockResolvedValue(true)} nudgeSettleMs={0} />);
    await settle(); fireEvent.click(box()); await screen.findByText(QUESTION); clickBtn("Dismiss");
    await waitFor(() => expect(qTxt(QUESTION)).toBeNull()); expect(h2.save).not.toHaveBeenCalled(); v2.unmount();

    const check = vi.fn((s: { isToday: boolean }) => Promise.resolve(s.isToday)); const save = vi.fn();
    const v3 = render(<DayCompleteControl date={TODAY} today={TODAY} readDay={() => LOGGED}
      save={save} checkNudge={check} nudgeSettleMs={0} />); await settle();
    v3.rerender(<DayCompleteControl date={EARLIER} today={TODAY} readDay={() => ({ ...LOGGED, date: EARLIER })}
      save={save} checkNudge={check} nudgeSettleMs={0} />); await settle();
    expect(check).toHaveBeenCalledTimes(2); fireEvent.click(box("that day")); expect(qTxt(QUESTION)).toBeNull();
    await waitFor(() => expect(save).toHaveBeenCalledWith(EARLIER, true)); v3.unmount();

    for (const fn of [vi.fn().mockResolvedValue(false), vi.fn().mockRejectedValue(new Error("x")),
      vi.fn(() => new Promise<boolean>(() => {}))]) {
      const h4 = harness(LOGGED);
      render(<DayCompleteControl date={TODAY} today={TODAY} readDay={h4.readDay} save={h4.save} checkNudge={fn} nudgeSettleMs={0} />);
      await settle(); fireEvent.click(box()); await waitFor(() => expect(h4.save).toHaveBeenCalledWith(TODAY, true));
      expect(qTxt(QUESTION)).toBeNull(); cleanup();
    }
  });
});

describe("focus after the nudge and the failure notice (LOG-B5)", () => {
  const nudged = async (fail = false) => {
    const h = harness(LOGGED, fail);
    render(<DayCompleteControl date={TODAY} today={TODAY} readDay={h.readDay} save={h.save}
      checkNudge={vi.fn().mockResolvedValue(true)} nudgeSettleMs={0} />);
    await settle(); fireEvent.click(box()); await screen.findByText(QUESTION);
    return h;
  };
  it("returns to the checkbox after Mark anyway, Try again and both dismiss buttons", async () => {
    const h = await nudged(true);
    btn("Mark anyway").focus(); fireEvent.click(btn("Mark anyway"));
    expect(document.activeElement).toBe(box());
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1)); await h.settle(); await screen.findByRole("alert");
    btn("Try again").focus(); fireEvent.click(btn("Try again"));
    expect(document.activeElement).toBe(box());
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2)); await h.settle(); await screen.findByRole("alert");
    btn("Dismiss").focus(); fireEvent.click(btn("Dismiss"));
    expect(document.activeElement).toBe(box()); cleanup();

    await nudged();
    btn("Dismiss").focus(); fireEvent.click(btn("Dismiss"));
    expect(document.activeElement).toBe(box());
  });
});
