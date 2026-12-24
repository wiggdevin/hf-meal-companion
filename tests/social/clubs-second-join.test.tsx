// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import ClubsPanel from "@/components/social/ClubsPanel";
import { makeClub, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

it("no join button takes a tap while another join is saved", async () => {
  const first = makeClub({ id: "c1", name: "Tempo Crew", challenges: [] });
  const second = makeClub({ id: "c2", name: "Lift Crew", joined: true, viewerRole: "member" });
  let answer: (r: Response) => void = () => {};
  const spy = mockSocialFetch({
    clubsGet: () => Response.json({ clubs: [first, second] }),
    clubsPost: () => new Promise<Response>((resolve) => { answer = resolve; }),
  });
  render(<ClubsPanel viewerHandle="me" />);
  const buttons = () => ["Tempo Crew", "Lift Crew"].flatMap((name) =>
    within(screen.getByRole("heading", { name }).closest("article")!).getAllByRole<HTMLButtonElement>("button", { name: /^(Join|Leave)$/ }));
  await screen.findByRole("heading", { name: "Tempo Crew" });
  expect(buttons().map((b) => b.disabled)).toEqual([false, false, false]);

  fireEvent.click(buttons()[0]);
  await waitFor(() => expect(buttons().map((b) => b.disabled)).toEqual([true, true, true]));
  answer(Response.json({ club: { ...first, joined: true, viewerRole: "member" } }));
  await waitFor(() => expect(buttons().map((b) => b.disabled)).toEqual([false, false, false]));
  expect(spy.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});
