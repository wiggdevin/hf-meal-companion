// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ActivityMismatchPrompt, { ActivityPromptProvider } from "@/components/ActivityMismatchPrompt";

const client = vi.hoisted(() => ({ load: vi.fn(), apply: vi.fn(), dismiss: vi.fn() }));
vi.mock("@/lib/activity/prompt-client", () => ({
  activityPromptUiEnabled: () => true, loadActivityPromptSuggestion: client.load,
  applyActivitySuggestion: client.apply, dismissActivityPrompt: client.dismiss,
}));

const SUGGESTION = { observed: "active" as const, saved: "light" as const, averageSteps: 10_000, observedDays: 14 };
const deferred = () => { let resolve!: () => void; return { promise: new Promise<void>((d) => { resolve = d; }), resolve }; };
const renderBoth = () => render(
  <ActivityPromptProvider><ActivityMismatchPrompt /><ActivityMismatchPrompt /></ActivityPromptProvider>);
describe("shared activity prompt state", () => {
  beforeEach(() => {
    client.load.mockResolvedValue(SUGGESTION);
    client.apply.mockResolvedValue(undefined);
    client.dismiss.mockResolvedValue(undefined);
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });
  it("loads once and deduplicates apply across two mounts", async () => {
    const p = deferred();
    client.apply.mockReturnValueOnce(p.promise);
    renderBoth();
    const btns = await screen.findAllByRole("button", { name: "Update to active" });
    expect(client.load).toHaveBeenCalledOnce();
    fireEvent.click(btns[0]); fireEvent.click(btns[1]);
    await waitFor(() => {
      expect(client.apply).toHaveBeenCalledOnce();
      expect(screen.getAllByRole("button", { name: "Update to active", busy: true })).toHaveLength(2);
    });
    p.resolve();
    await waitFor(() => expect(screen.getAllByText("Activity level updated. Your targets were recalculated.")).toHaveLength(2));
  });
  it("deduplicates dismissal across two mounts and hides both", async () => {
    const p = deferred();
    client.dismiss.mockReturnValueOnce(p.promise);
    renderBoth();
    const btns = await screen.findAllByRole("button", { name: "Not now" });
    fireEvent.click(btns[0]); fireEvent.click(btns[1]);
    await waitFor(() => expect(client.dismiss).toHaveBeenCalledOnce());
    p.resolve();
    await waitFor(() => expect(screen.queryByText("Activity check")).toBeNull());
  });
});
