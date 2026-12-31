// @vitest-environment jsdom
/** Settings → Data & account → Delete account (W057): flag-gated, typed DELETE confirm, and reauth OTP. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { findBtn } from "./_kit";

const calls = vi.hoisted(() => ({ enabled: vi.fn(async () => ({ enabled: true, membership: false })), running: vi.fn(async (): Promise<boolean | "unknown"> => true),
  request: vi.fn(async (): Promise<string> => "deleted"), download: vi.fn(async () => {}), erase: vi.fn(async () => "leaving"), otp: vi.fn(async () => ({ error: null })) }));
vi.mock("@/lib/account-delete-client", () => ({ readAccountDeletionEnabled: () => calls.enabled(), readRunningMembership: () => calls.running(), requestAccountDeletion: () => calls.request() }));
vi.mock("@/lib/export-client", async (orig) => ({ ...(await orig<typeof import("@/lib/export-client")>()), downloadEverything: () => calls.download() }));
vi.mock("@/lib/device/erase", () => ({ eraseDeletedAccountHere: () => calls.erase() }));
vi.mock("@/lib/sign-in-client", async (orig) => ({ ...(await orig<typeof import("@/lib/sign-in-client")>()),
  signInAuth: () => ({ signInWithOtp: calls.otp, verifyOtp: vi.fn(), signInWithPassword: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { email: "a@example.test" } } } }) } }) }));
import DeleteAccountCard from "@/components/settings/DeleteAccountCard";
import { IncompleteExport } from "@/lib/export-client";

beforeEach(() => {
  unbindAccount();
  bindAccount("user-a");
  calls.enabled.mockReset().mockResolvedValue({ enabled: true, membership: false });
  calls.running.mockReset().mockResolvedValue(true);
  calls.request.mockReset().mockResolvedValue("deleted");
  calls.erase.mockClear(); calls.download.mockReset().mockResolvedValue(undefined);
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

  it("downloads everything first: says so only when no part is missing, and names the parts that are", async () => {
    await open();
    const said = () => document.querySelector("[role=status].sr-only")?.textContent, press = async () => { fireEvent.click(await findBtn("Download all my data")); await settle(); };
    await press();
    expect([calls.download.mock.calls.length, said(), document.querySelector(".notice")]).toEqual([1, "Downloaded", null]);
    calls.download.mockRejectedValue(new IncompleteExport("Workouts, Weight")); await press();
    expect([said(), warning()]).toEqual(["That did not work.", "Some parts are missing from your file."
      + "We could not read: Workouts, Weight. The rest is in the file. Try again in a few minutes."]);
    calls.download.mockRejectedValue(new Error("offline")); await press();
    expect([warning(), screen.getByRole("alert").textContent]).toEqual([null, "Could not download. Try again."]);
  });
  it("does not delete the account while its download is still running, nor starts one while it deletes", async () => {
    let end!: () => void; calls.download.mockReturnValue(new Promise<void>((done) => { end = done; })); calls.request.mockReturnValue(new Promise<string>(() => {}));
    await open(); fireEvent.click(await findBtn("Download all my data")); typeAndSubmit(); await settle();
    const submit = document.querySelector<HTMLButtonElement>("form button[type=submit]")!;
    expect([submit.disabled, screen.queryByRole("button", { name: "Delete forever" })]).toEqual([true, null]);
    expect(document.body.textContent).toContain("You can delete your account when the download is done.");
    end(); await settle(); expect(submit.disabled).toBe(false);
    typeAndSubmit(); fireEvent.click(await findBtn("Delete forever")); await settle();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Download all my data/ }).disabled).toBe(true);
  });
  it("memberships off: reads no membership and says nothing about one", async () => {
    await open();
    expect([calls.running.mock.calls.length, warning(), screen.queryByRole("link", { name: "Read about refunds" })]).toEqual([0, null, null]);
    typeAndSubmit(); await findBtn("Delete forever");
    expect(document.body.textContent).not.toMatch(/membership|payment|paid/i);
  });
  it.each([[false, false], [true, true]])("memberships on: %s. Never says that everything goes, and names payment records: %s", async (membership, named) => {
    calls.enabled.mockResolvedValue({ enabled: true, membership }); calls.running.mockResolvedValue(false); render(<DeleteAccountCard />);
    const start = await findBtn("Delete account"), before = document.body.textContent; fireEvent.click(start); await settle();
    expect(document.body.textContent).toContain("A few records stay, such as backup copies");
    expect(document.body.textContent?.includes("if you ever paid, the records of your payments")).toBe(named);
    expect(screen.getByRole("link", { name: "Read what stays" }).getAttribute("href")).toBe("/privacy#delete");
    typeAndSubmit(); await findBtn("Delete forever");
    const sheet = screen.getByRole("dialog").textContent ?? "";
    expect(sheet).toContain("Your account and everything on the list are deleted for good. This cannot be undone.");
    expect(sheet.includes("If you ever paid, we keep the records of your payments.")).toBe(named);
    expect(before + (document.body.textContent ?? "")).not.toContain("everything in it");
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
});
