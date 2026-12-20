// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { resetTestAccount } from "@/tests/helpers/account";
import type { OpenDuplicateGroup } from "@/lib/duplicates/read";

const state = vi.hoisted(() => ({ groups: [] as OpenDuplicateGroup[] }));
const actions = vi.hoisted(() => ({
  scheduled: [] as unknown[][], keepBoth: vi.fn(async (..._a: unknown[]) => "queued"),
  undoKeepBoth: vi.fn(async (..._a: unknown[]) => "queued"), undoMerge: vi.fn((..._a: unknown[]) => true),
}));
vi.mock("@/lib/duplicates/read", async (orig) => ({ ...(await orig<object>()), readOpenDuplicateGroups: vi.fn(async () => state.groups) }));
vi.mock("@/lib/duplicates/actions", () => ({
  ...actions, MERGE_PENDING_EVENT: "test:merge-pending", isMergeHeld: () => false,
  scheduleMerge: vi.fn((...args: unknown[]) => { actions.scheduled.push(args); return { undo: () => actions.undoMerge() }; }),
}));

import DuplicateEntryCard from "./DuplicateEntryCard";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { btn, clickBtn, txt } from "@/tests/helpers/coloc/components/today/_test-helpers";

function SharedToast() {
  const feedback = useActionFeedback();
  return <><DuplicateEntryCard date="2026-10-08" extras={[]} feedback={feedback} />
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} /></>;
}
const GROUP: OpenDuplicateGroup = {
  group: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", localDate: "2026-10-08", fingerprint: "ab".repeat(32),
    slot: "meal-2", state: "open", rev: 1 },
  members: [
    { entryId: "e1", at: "2026-10-08T12:31:00", name: "Lunch", itemNames: ["Chicken thigh", "Rice"], kcal: 540 },
    { entryId: "e2", at: "2026-10-08T12:38:00", name: "Lunch", itemNames: ["Chicken thigh", "Rice"], kcal: null },
  ],
};
const mount = async (groups: OpenDuplicateGroup[], shared = false) => {
  state.groups = groups;
  await act(async () => { render(shared ? <SharedToast /> : <DuplicateEntryCard date="2026-10-08" extras={[]} />); });
};
const userObj = expect.objectContaining({ userId: expect.any(String) });
beforeEach(async () => {
  await resetTestAccount(); actions.scheduled.length = 0;
  for (const fn of [actions.keepBoth, actions.undoKeepBoth]) { fn.mockReset(); fn.mockImplementation(async () => "queued"); }
  actions.undoMerge.mockReset(); actions.undoMerge.mockImplementation(() => true);
});
afterEach(cleanup);

describe("DuplicateEntryCard", () => {
  it("hidden: renders nothing while no group is open", async () => {
    await mount([]); expect(screen.queryByTestId("duplicate-entry-card")).toBeNull();
  });
  it("open: shows entries, controls, one card per group, and mounts between DayCard and DayNutrients", async () => {
    await mount([GROUP]); const card = await screen.findByRole("region", { name: "Logged twice?" });
    for (const s of ["Logged twice?", "12:31 pm", "12:38 pm", "Chicken thigh & Rice", "540 kcal", "kcal pending"]) {
      expect(card.textContent).toContain(s);
    }
    expect([btn("Keep both entries from 12:31 pm"), btn("Merge into one entry, keeping the 12:31 pm entry")]).toHaveLength(2);
    cleanup(); await mount([GROUP, { ...GROUP, group: { ...GROUP.group, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } }]);
    expect(screen.getAllByTestId("duplicate-entry-card")).toHaveLength(2);
    const page = readFileSync("app/page.tsx", "utf8");
    const idx = page.indexOf("<DuplicateEntryCard date={viewedDate} extras={resolved.extras} feedback={todayFeedback} />");
    expect(idx > page.indexOf("<DayCard") && idx < page.indexOf("<DayNutrients")).toBe(true);
  });
  it("kept with undo: Keep both queues decision and Undo reopens it", async () => {
    await mount([GROUP]); state.groups = []; await act(async () => { clickBtn(/Keep both entries/); });
    expect(actions.keepBoth).toHaveBeenCalledWith(userObj, GROUP.group.id);
    const undo = await screen.findByRole("button", { name: "Undo" }); expect(txt("Kept both entries.")).toBeTruthy();
    await act(async () => { fireEvent.click(undo); }); expect(actions.undoKeepBoth).toHaveBeenCalledWith(expect.anything(), GROUP.group.id);
  });
  it("merging with undo: holds merge, cancels on Undo, and shares the page's single toast", async () => {
    await mount([GROUP]); state.groups = []; await act(async () => { clickBtn(/Merge into one entry/); });
    expect([actions.scheduled, txt("Merged into one entry.")]).toEqual([[[userObj, GROUP]], expect.anything()]);
    await waitFor(() => expect(screen.queryByTestId("duplicate-entry-card")).toBeNull());
    await act(async () => { clickBtn("Undo"); }); expect(actions.undoMerge).toHaveBeenCalledTimes(1);
    cleanup(); actions.undoMerge.mockClear(); await mount([GROUP], true); state.groups = [];
    await act(async () => { clickBtn(/Merge into one entry/); });
    expect([screen.getAllByText("Merged into one entry.").length, screen.getAllByRole("button", { name: "Undo" }).length]).toEqual([1, 1]);
    await act(async () => { clickBtn("Undo"); }); expect(actions.undoMerge).toHaveBeenCalledTimes(1);
  });
  it("failed: Keep both error shows message and keeps card", async () => {
    actions.keepBoth.mockImplementation(async () => { throw new Error("offline"); });
    await mount([GROUP]); await act(async () => { clickBtn(/Keep both entries/); });
    expect([Boolean(await screen.findByText("That did not save. Try again.")),
      Boolean(screen.getByTestId("duplicate-entry-card"))]).toEqual([true, true]);
  });
});
