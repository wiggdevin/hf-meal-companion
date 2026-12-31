// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

it("gives keyboard focus back to the post when the report sheet is closed without a report", async () => {
  mockSocialFetch({}, { me: makeMe(), posts: [makePost({ caption: "Quick lentil soup" })] });
  render(<CommunityWorkspace />);
  fireEvent.click(await screen.findByRole("button", { name: "Hide, report or block @peer_chef" }));
  const report = screen.getByRole("button", { name: "Report" });
  report.focus();
  fireEvent.click(report);
  await screen.findByRole("dialog", { name: "Report content" });
  expect(document.activeElement).not.toBe(report);

  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // The row with the button stays open, so the sheet also keeps its place next to it on a wide screen.
  expect(document.activeElement).toBe(report);
  expect(report.isConnected).toBe(true);
});
