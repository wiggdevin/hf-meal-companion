// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import Signals from "@/components/health-week/Signals";
import { emptyDay } from "@/lib/health/daily";

const today = "2027-01-07";
afterEach(cleanup);

describe("daily recovery panel", () => {
  it("links to the connection settings without filling gaps with zeroes", () => {
    render(<Signals today={today} days={[]} />);
    expect(screen.getByRole("link", { name: /Oura/ }).getAttribute("href")).toBe("/settings#health");
    expect(screen.getByText(/No main sleep available/)).toBeTruthy();
    expect(screen.queryByText("Steps so far")).toBeNull();
  });
  it("identifies an imported reading, distinguishes missing heart data and explains why to hold", () => {
    render(<Signals today={today} days={[{ ...emptyDay(today), steps: 0, morning: {
      sleepSource: "oura_csv", minutes: 400, inBed: null, hrv: 82, hrvSource: "oura_csv", rhr: null, rhrSource: null, disputed: false,
    } }]} />);
    expect(screen.getByText(/Keep the load steady/)).toBeTruthy();
    expect(screen.getByText("6h 40m")).toBeTruthy();
    expect(screen.getByText("82 ms")).toBeTruthy();
    expect(screen.getByText(/Oura import · 0\/7/)).toBeTruthy();
    expect(screen.queryByText("Resting pulse")).toBeNull();
    expect(screen.getByText("0")).toBeTruthy();
    const toggle = screen.getByRole("button", { name: /suggestion works/ });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });
});
