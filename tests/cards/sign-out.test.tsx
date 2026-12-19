// @vitest-environment jsdom
/** Settings → Data & account → Sign out: warns about unsent changes first, then signs out for the tapped account. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { clickBtn } from "./_kit";

const device = vi.hoisted(() => ({ notice: vi.fn(async (_id: string): Promise<string | null> => null), signOutHere: vi.fn(async (_auth: unknown, _id: string) => "leaving") }));
vi.mock("@/lib/device/sign-out", () => ({ signOutNotice: (id: string) => device.notice(id), signOutHere: (auth: unknown, id: string) => device.signOutHere(auth, id) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: {} }) }));
import SignOutCard from "@/components/settings/SignOutCard";

beforeEach(() => { unbindAccount(); bindAccount("user-a"); device.notice.mockReset().mockResolvedValue(null); device.signOutHere.mockClear(); });
afterEach(cleanup);

describe("SignOutCard", () => {
  it("default: one tap signs out when nothing is waiting", async () => {
    render(<SignOutCard />); clickBtn("Sign out");
    await waitFor(() => expect(device.signOutHere).toHaveBeenCalledWith(expect.anything(), "user-a"));
  });
  it("unsent notice: warns first and signs out on the second tap", async () => {
    device.notice.mockResolvedValue("2 changes are not synced yet."); render(<SignOutCard />); clickBtn("Sign out");
    expect(await screen.findByText(/2 changes are not synced yet\./)).toBeTruthy(); expect(device.signOutHere).not.toHaveBeenCalled();
    clickBtn("Sign out anyway"); await waitFor(() => expect(device.signOutHere).toHaveBeenCalledWith(expect.anything(), "user-a"));
  });
});
