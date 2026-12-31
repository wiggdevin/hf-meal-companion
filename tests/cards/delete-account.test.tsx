// @vitest-environment jsdom
/** Settings → Data & account → Delete account (W057): flag-gated, typed DELETE confirm, and reauth OTP. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { findBtn } from "./_kit";

const calls = vi.hoisted(() => ({ enabled: vi.fn(async () => ({ enabled: true, membership: false })), running: vi.fn(async (): Promise<boolean | "unknown"> => true),
  request: vi.fn(async (): Promise<string> => "deleted"), erase: vi.fn(async () => "leaving"), otp: vi.fn(async () => ({ error: null })) }));
vi.mock("@/lib/account-delete-client", () => ({ readAccountDeletionEnabled: () => calls.enabled(), readRunningMembership: () => calls.running(), requestAccountDeletion: () => calls.request() }));
vi.mock("@/lib/device/erase", () => ({ eraseDeletedAccountHere: () => calls.erase() }));
vi.mock("@/lib/sign-in-client", async (orig) => ({ ...(await orig<typeof import("@/lib/sign-in-client")>()),
  signInAuth: () => ({ signInWithOtp: calls.otp, verifyOtp: vi.fn(), signInWithPassword: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { email: "a@example.test" } } } }) } }) }));
import DeleteAccountCard from "@/components/settings/DeleteAccountCard";

beforeEach(() => {
  unbindAccount();
  bindAccount("user-a");
  calls.enabled.mockReset().mockResolvedValue({ enabled: true, membership: false });
  calls.running.mockReset().mockResolvedValue(true);
  calls.request.mockReset().mockResolvedValue("deleted");
  calls.erase.mockClear();
  calls.otp.mockClear();
});
afterEach(cleanup);

describe("DeleteAccountCard", () => {
  it("hidden: renders nothing while the server switch is off", async () => {
    calls.enabled.mockResolvedValue({ enabled: false, membership: false }); const { container } = render(<DeleteAccountCard />);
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

  const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  const open = async () => { render(<DeleteAccountCard />); fireEvent.click(await findBtn("Delete account")); await settle(); };
  const warning = () => document.querySelector("[data-tone=attention]")?.textContent ?? null;
  const typeAndSubmit = () => {
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "DELETE" } }); fireEvent.submit(document.querySelector("form")!);
  };

  it("memberships off: reads no membership and says nothing about one", async () => {
    await open();
    expect([calls.running.mock.calls.length, warning(), screen.queryByRole("link")]).toEqual([0, null, null]);
    expect(document.body.textContent).not.toMatch(/membership|payment/i);
  });
  it("a running membership: says before the last question that it ends, and promises no money", async () => {
    calls.enabled.mockResolvedValue({ enabled: true, membership: true }); await open();
    expect(warning()).toBe("Deleting your account ends your membership at once."
      + "It also stops further payments. Deleting does not pay anything back by itself. Read about refunds");
    expect(screen.getByRole("link", { name: "Read about refunds" }).getAttribute("href")).toBe("/refunds");
    typeAndSubmit(); await findBtn("Delete forever");
    expect(warning()).toContain("ends your membership at once");
  });
  it("no membership of their own, a paid seat included: says nothing about one", async () => {
    calls.enabled.mockResolvedValue({ enabled: true, membership: true }); calls.running.mockResolvedValue(false); await open();
    expect([calls.running.mock.calls.length, warning()]).toEqual([1, null]);
  });
  it.each<[string, () => Promise<boolean | "unknown">]>([
    ["cannot be read", async () => "unknown"], ["has not been read yet", () => new Promise(() => {})],
  ])("a membership that %s: warns in general and lets the deletion go on", async (_, answer) => {
    calls.enabled.mockResolvedValue({ enabled: true, membership: true }); calls.running.mockImplementation(answer); await open();
    expect(warning()).toContain("If you pay for a membership, deleting your account ends it at once.");
    typeAndSubmit(); fireEvent.click(await findBtn("Delete forever"));
    await waitFor(() => expect(calls.erase).toHaveBeenCalledTimes(1));
  });
  it.each([["is running", () => new Promise<string>(() => {})], ["needs a new sign-in", async () => "reauth_required"]])(
    "keeps keyboard focus in the panel while the deletion %s", async (_, answer) => {
      calls.request.mockImplementation(answer); await open();
      screen.getByRole("textbox").focus(); typeAndSubmit();
      const last = await findBtn("Delete forever"); last.focus(); fireEvent.click(last); await settle();
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Delete account" }));
    });
  it("reads the membership again after a deletion that failed", async () => {
    calls.enabled.mockResolvedValue({ enabled: true, membership: true }); calls.request.mockResolvedValue("failed"); await open();
    calls.running.mockResolvedValue(false);
    typeAndSubmit(); fireEvent.click(await findBtn("Delete forever")); await settle();
    expect(document.body.textContent).toContain("Your account was not deleted.");
    await waitFor(() => expect(warning()).toBeNull());
  });
  it("a closed share menu on an iPhone is no copy: says so, and says it again before the last question", async () => {
    const share = vi.fn<(data: { files: File[] }) => Promise<void>>().mockRejectedValueOnce(new DOMException("closed", "AbortError")).mockResolvedValue();
    vi.stubGlobal("navigator", { userAgent: "iPhone", platform: "", maxTouchPoints: 5, standalone: true, share, canShare: () => true });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("local_date,note\r\n")));
    try {
      const missing = "You asked for a copy of your data. It does not look saved yet.", lastQuestion = async () => { typeAndSubmit(); await findBtn("Delete forever"); };
      await open(); await lastQuestion(); expect(document.body.textContent).not.toContain(missing); fireEvent.click(screen.getAllByRole("button", { name: "Cancel" }).at(-1)!);
      fireEvent.click(await findBtn("Download my data first")); await settle();
      expect(share.mock.lastCall![0].files.map((f) => f.name)).toEqual(["meals-all-all.csv", "progress-all-all.csv"]);
      expect(document.body.textContent).toContain("Not saved yet. Tap Save the files to try again."); expect(document.body.textContent).not.toMatch(/Downloaded|Shared/);
      await lastQuestion(); expect(document.body.textContent).toContain(missing); fireEvent.click(screen.getAllByRole("button", { name: "Cancel" }).at(-1)!);
      fireEvent.click(await findBtn("Save the files")); await settle(); expect(document.body.textContent).toContain("Shared. Check that the files are where you sent them.");
      await lastQuestion(); expect(document.body.textContent).not.toContain(missing); expect(calls.request).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});
