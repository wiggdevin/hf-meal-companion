// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ClubCard from "@/components/social/ClubCard";
import { makeClub } from "./_ui-harness";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 12, 23, 50)); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const dates = () => ["Starts", "Ends"].map((label) => screen.getByLabelText<HTMLInputElement>(label).value);
const nextMorning = () => vi.setSystemTime(new Date(2026, 11, 14, 8, 0));
const openForm = () => fireEvent.click(screen.getByRole("button", { name: "+ Start a challenge" }));
const closeForm = () => fireEvent.click(screen.getByRole("button", { name: "Cancel challenge" }));

function renderCard() {
  const onCreateChallenge = vi.fn(async () => true);
  render(<ClubCard club={makeClub({ joined: true, viewerRole: "member" })} isCreator={false} busyId={null}
    onToggleClub={vi.fn()} onToggleChallenge={vi.fn()} onShowCount={vi.fn()} onCreateChallenge={onCreateChallenge} />);
  return onCreateChallenge;
}

it("a new challenge starts today, not on the day the card was first shown", () => {
  renderCard();
  nextMorning();
  openForm();
  expect(dates()).toEqual(["2026-12-14", "2026-12-28"]);
});

it("a form left open past midnight still starts the challenge today", async () => {
  const onCreateChallenge = renderCard();
  openForm();
  nextMorning();
  fireEvent.click(screen.getByRole("button", { name: "Create challenge" }));
  expect(onCreateChallenge).not.toHaveBeenCalled(); // it needs a title first
  fireEvent.change(screen.getByLabelText("Challenge title"), { target: { value: "Ten steady runs" } });
  fireEvent.click(screen.getByRole("button", { name: "Create challenge" }));
  expect(onCreateChallenge).toHaveBeenCalledWith(expect.objectContaining({ startsOn: "2026-12-14", endsOn: "2026-12-28" }));
  await screen.findByRole("button", { name: "+ Start a challenge" });
});

it("keeps a title and a date that the member already chose", () => {
  renderCard();
  openForm();
  fireEvent.change(screen.getByLabelText("Challenge title"), { target: { value: "Ten steady runs" } });
  fireEvent.change(screen.getByLabelText("Ends"), { target: { value: "2026-12-31" } });
  closeForm();
  nextMorning();
  openForm();
  expect(dates()).toEqual(["2026-12-14", "2026-12-31"]);
  expect(screen.getByLabelText<HTMLInputElement>("Challenge title").value).toBe("Ten steady runs");
});
