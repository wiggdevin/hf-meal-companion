// @vitest-environment jsdom
/** The line on Train after two phones had different training plans. Synthetic data only. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import OtherPlan from "@/components/training/OtherPlan";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { keepPlan, planHere, putPlan } from "@/lib/training/other-plan";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";
import { repeatUuid } from "@/tests/server/_helpers";

const doc = buildProgramFromTemplate("strength-foundation", { today: "2027-03-10", days: 3, weekdays: [4, 0, 2] });
const PROGRAM = { program: JSON.stringify(doc), week: null }, HAND = { program: null, week: JSON.stringify({ count: 2, start: "2027-04-01", name: "Evenings" }) };
const TITLE = "Your phones had different training plans", text = () => screen.getByRole("status").textContent;
let h: AccountHandle;
beforeEach(() => { localStorage.clear(); unbindAccount(); h = bindAccount(repeatUuid("a")); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("is not there without another plan, and appears when one is kept", () => {
  putPlan(h, HAND); const { container } = render(<OtherPlan />); expect(container.textContent).toBe("");
  act(() => { keepPlan(h, PROGRAM); }); expect(text()).toContain(TITLE);
  expect(text()).toContain("“Evenings” (2 days a week from Apr 1) is in use. “Strength Foundation” (Mon, Wed, Fri from Mar 10) is kept here.");
});
it("changes the two with a tap, and back again", () => {
  putPlan(h, HAND); keepPlan(h, PROGRAM); render(<OtherPlan />); const other = screen.getByRole("button", { name: "Use the other plan" });
  fireEvent.click(other); expect(planHere(h)).toEqual(PROGRAM); expect(text()).toContain("“Strength Foundation” (Mon, Wed, Fri from Mar 10) is in use. “Evenings”"); expect(document.contains(other), "the focus stays").toBe(true);
  fireEvent.click(other); expect(planHere(h)).toEqual(HAND);
});
it("follows the plan in use, and names the days in their order", () => {
  putPlan(h, HAND); keepPlan(h, { program: JSON.stringify({ ...doc, days: doc.days.map((d) => (d.weekday ? d : { ...d, weekday: 6 })) }), week: null }); render(<OtherPlan />); expect(text()).toContain("(Wed, Fri, Sun from Mar 10)");
  act(() => { writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ count: 4, start: "2027-04-01", name: "Mornings" })); window.dispatchEvent(new Event(SCHEDULE_CHANGED)); }); expect(text()).toContain("“Mornings” (4 days a week from Apr 1) is in use.");
});
it("goes away when it is closed, and leaves the plan in use alone", () => {
  putPlan(h, HAND); keepPlan(h, PROGRAM); render(<OtherPlan />); fireEvent.click(screen.getByRole("button", { name: "Dismiss" })); expect(screen.queryByText(TITLE)).toBeNull(); expect(planHere(h)).toEqual(HAND);
});
it("says that no plan is in use, and that the phone is full", () => {
  keepPlan(h, PROGRAM); render(<OtherPlan />); expect(text()).toContain("No plan is in use.");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
  fireEvent.click(screen.getByRole("button", { name: "Use the other plan" })); expect(text()).toContain("nothing changed"); expect(planHere(h)).toEqual({ program: null, week: null });
});
it("waits while the plan in use is one of a newer version", () => {
  keepPlan(h, PROGRAM); writeAccountItem(h, "training-program", JSON.stringify({ ...doc, weeks: 6 })); render(<OtherPlan />); expect(screen.queryByText(TITLE)).toBeNull();
});
it("belongs to one account", () => {
  putPlan(h, HAND); keepPlan(h, PROGRAM); render(<OtherPlan />); act(() => { unbindAccount(); }); expect(screen.queryByText(TITLE)).toBeNull(); act(() => { bindAccount(repeatUuid("b")); }); expect(screen.queryByText(TITLE)).toBeNull();
});
