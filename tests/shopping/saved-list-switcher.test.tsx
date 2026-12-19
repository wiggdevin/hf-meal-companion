// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import SavedListSwitcher from "@/components/shopping/SavedListSwitcher";
import SavedListsSheet from "@/components/shopping/SavedListsSheet";
import { btn, clickBtn, fill, txt } from "./_s3_ui";

afterEach(cleanup);
const lists = [
  { id: "a", title: "Weekly shop", startDate: "2026-10-20", endDate: "2026-10-26", updatedAt: "2026-10-19T00:00:00Z" },
  { id: "b", title: null, startDate: "2026-10-13", endDate: "2026-10-19", updatedAt: "2026-10-12T00:00:00Z" },
];
describe("SavedListSwitcher & SavedListsSheet", () => {
  it("names open list, steps 44px arrows, starts a new named list, renames a list, and confirms before deleting", async () => {
    const onStep = vi.fn();
    render(<SavedListSwitcher period={lists[0]} count={2} itemCount={12} checkedCount={3}
      hasNewer={false} hasOlder onStep={onStep} onOpenLists={vi.fn()} />);
    expect([txt("Weekly shop"), txt("20–26 Oct · 12 items · 3 in cart")]).toBeTruthy();
    expect([btn("Newer list").disabled, btn("Older list").className]).toEqual([true, expect.stringContaining("h-11")]);
    clickBtn("Older list"); expect(onStep).toHaveBeenCalledWith(1); cleanup();
    const [onCreate, onRename, onDelete] = [vi.fn(async () => {}), vi.fn(async () => {}), vi.fn()];
    render(<SavedListsSheet periods={lists} currentId="a" today="2026-10-19" onClose={vi.fn()} onOpen={vi.fn()}
      onCreate={onCreate} onRename={onRename} onDelete={onDelete} />);
    clickBtn("New list"); fill("Name (optional)", "  Party  "); clickBtn("Next week"); clickBtn("Start list");
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith("Party", { startDate: "2026-10-26", endDate: "2026-11-01" }));
    clickBtn("Rename Weekly shop"); fill("List name", "  "); clickBtn("Save");
    await waitFor(() => expect(onRename).toHaveBeenCalledWith("a", null));
    clickBtn("Delete List for 13–19 Oct");
    expect([txt("Meals you already planned stay on Today."), onDelete.mock.calls.length]).toEqual([expect.anything(), 0]);
    clickBtn("Delete list"); expect(onDelete).toHaveBeenCalledWith("b");
  });
});
