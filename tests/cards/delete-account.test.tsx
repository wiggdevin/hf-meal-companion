// @vitest-environment jsdom
/** Settings → Data & account → Delete account (W057): flag-gated, typed DELETE confirm, and reauth OTP. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { findBtn } from "./_kit";

const calls = vi.hoisted(() => ({ enabled: vi.fn(async (): Promise<boolean> => true),
  request: vi.fn(async (): Promise<string> => "deleted"), erase: vi.fn(async () => "leaving"), otp: vi.fn(async () => ({ error: null })) }));
vi.mock("@/lib/account-delete-client", () => ({ readAccountDeletionEnabled: () => calls.enabled(), requestAccountDeletion: () => calls.request() }));
vi.mock("@/lib/device/erase", () => ({ eraseDeletedAccountHere: () => calls.erase() }));
vi.mock("@/lib/sign-in-client", async (orig) => ({ ...(await orig<typeof import("@/lib/sign-in-client")>()),
  signInAuth: () => ({ signInWithOtp: calls.otp, verifyOtp: vi.fn(), signInWithPassword: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { email: "a@example.test" } } } }) } }) }));
import DeleteAccountCard from "@/components/settings/DeleteAccountCard";

beforeEach(() => {
  unbindAccount();
  bindAccount("user-a");
  calls.enabled.mockReset().mockResolvedValue(true);
  calls.request.mockReset().mockResolvedValue("deleted");
  calls.erase.mockClear();
  calls.otp.mockClear();
});
afterEach(cleanup);

describe("DeleteAccountCard", () => {
  it("hidden: renders nothing while the server switch is off", async () => {
    calls.enabled.mockResolvedValue(false); const { container } = render(<DeleteAccountCard />);
    await waitFor(() => expect(calls.enabled).toHaveBeenCalled()); expect(container.textContent).toBe("");
  });
  it("explain: requires typing DELETE and final confirmation before requesting deletion and erasing", async () => {
    render(<DeleteAccountCard />); fireEvent.click(await findBtn("Delete account"));
    expect(document.body.textContent).toContain("It cannot be undone");
    const submit = document.querySelector<HTMLButtonElement>("form button[type=submit]")!;
    expect(submit.disabled).toBe(true);
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "DELETE" } });
    expect(submit.disabled).toBe(false); fireEvent.submit(document.querySelector("form")!);
    expect(calls.request).not.toHaveBeenCalled(); fireEvent.click(await findBtn("Delete forever"));
    await waitFor(() => expect(calls.erase).toHaveBeenCalledTimes(1)); expect(calls.request).toHaveBeenCalledTimes(1);
  });
  it("reauth: sends a sign-in code on a stale session without erasing", async () => {
    calls.request.mockResolvedValue("reauth_required"); render(<DeleteAccountCard />);
    fireEvent.click(await findBtn("Delete account"));
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "DELETE" } });
    fireEvent.submit(document.querySelector("form")!); fireEvent.click(await findBtn("Delete forever"));
    await waitFor(() => expect(calls.otp).toHaveBeenCalledWith({ email: "a@example.test", create: false, next: "/settings" }));
    expect(document.body.textContent).toContain("We sent a sign-in code to a@example.test"); expect(calls.erase).not.toHaveBeenCalled();
  });
});
