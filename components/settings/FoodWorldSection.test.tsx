// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { attr, btn, role } from "@/tests/helpers/coloc/components/_helpers-b";

const client = vi.hoisted(() => ({ view: vi.fn(), choose: vi.fn() }));
vi.mock("@/lib/foods/world-open-client", () => ({
  readFoodWorldView: (...a: unknown[]) => client.view(...a),
  chooseFoodWorld: (...a: unknown[]) => client.choose(...a),
}));

const { default: FoodWorldSection, FOOD_WORLD_COPY } = await import("./FoodWorldSection");
const { default: OpenWorldInvitation } = await import("@/components/foods/OpenWorldInvitation");

beforeEach(() => {
  localStorage.clear(); unbindAccount(); markAccountReady(bindAccount(TEST_USER));
  client.view.mockReset(); client.choose.mockReset();
});
afterEach(cleanup);

describe("Settings › Food ideas and open-world invitation", () => {
  it("is hidden while the account cannot open and shows review line on condition_review", async () => {
    client.view.mockResolvedValueOnce({ world: "closed", eligible: false }).mockResolvedValueOnce(null);
    const { container, rerender } = render(<FoodWorldSection />);
    await waitFor(() => expect(client.view).toHaveBeenCalledTimes(1));
    expect(container.textContent).toBe("");
    rerender(<FoodWorldSection key="again" />);
    await waitFor(() => expect(client.view).toHaveBeenCalledTimes(2));
    expect(container.textContent).toBe("");
    cleanup();
    client.view.mockResolvedValue({ world: "closed", eligible: true });
    client.choose.mockResolvedValue({ ok: false, reason: "condition_review" });
    render(<FoodWorldSection />);
    fireEvent.click(await screen.findByRole("switch"));
    expect(await screen.findByText(FOOD_WORLD_COPY.review)).toBeTruthy();
  });

  it.each([
    ["closed", "open", true, "turns the open food list on"],
    ["open", "closed", false, "switches back off"],
  ] as const)(
    "$3 ($0 -> $1) with Favored wording", async (from, to, expected, _label) => {
      client.view.mockResolvedValue({ world: from, eligible: from === "closed" });
      client.choose.mockImplementation(async () => {
        client.view.mockResolvedValue({ world: to, eligible: true });
        return { ok: true, world: to };
      });
      render(<FoodWorldSection />);
      const toggle = await screen.findByRole("switch");
      if (from === "closed") {
        expect(attr(toggle, "aria-checked")).toBe("false");
        expect(document.body.textContent).toContain("Favored");
        expect(document.body.textContent).not.toMatch(/\bEats\b/);
      }
      fireEvent.click(toggle);
      await waitFor(() => expect(attr(role("switch"), "aria-checked")).toBe(String(expected)));
      expect(client.choose).toHaveBeenCalledWith(expect.anything(), to);
    },
  );

  it("gates invitation to eligible closed accounts, accepts, and dismisses permanently", async () => {
    for (const view of [{ world: "closed", eligible: false }, { world: "open", eligible: false }, null]) {
      client.view.mockResolvedValueOnce(view);
      const { container, unmount } = render(<OpenWorldInvitation />);
      await waitFor(() => expect(client.view).toHaveBeenCalled());
      expect(container.textContent).toBe(""); unmount();
    }
    client.view.mockResolvedValue({ world: "closed", eligible: true });
    client.choose.mockResolvedValue({ ok: true, world: "open" });
    const accept = render(<OpenWorldInvitation />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on open food list" }));
    await waitFor(() => expect(screen.queryByText("See more food ideas")).toBeNull());
    expect(client.choose).toHaveBeenCalledWith(expect.anything(), "open"); accept.unmount();
    const dismiss = render(<OpenWorldInvitation />);
    await screen.findByText("See more food ideas"); fireEvent.click(btn("Not now"));
    expect(screen.queryByText("See more food ideas")).toBeNull(); dismiss.unmount();
    render(<OpenWorldInvitation />);
    expect(screen.queryByText("See more food ideas")).toBeNull();
  });
});
