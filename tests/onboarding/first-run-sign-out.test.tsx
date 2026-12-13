// @vitest-environment jsdom
/**
 * JA-011 (rest): Both intro screens in components/jados/FirstRun.tsx offer the same quiet,
 * keyboard-reachable Sign out control (>= 44 px, never the primary action) wired to
 * `signOutNotice` -> `signOutHere`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";

const signOutMocks = vi.hoisted(() => ({
  signOutHere: vi.fn<(auth: unknown, userId: string) => Promise<"none" | "leaving" | "blocked">>(),
  signOutNotice: vi.fn<(userId: string) => Promise<string | null>>(),
  auth: { signOut: vi.fn(), getSession: vi.fn() },
}));

vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({ auth: signOutMocks.auth }),
}));
vi.mock("@/lib/device/sign-out", () => ({
  signOutHere: signOutMocks.signOutHere,
  signOutNotice: signOutMocks.signOutNotice,
}));

import FirstRun from "@/components/jados/FirstRun";

const USER_ID = "12345678-aaaa-4000-8111-123456789012";

function expectQuietReachableSignOut(button: HTMLElement, primary: HTMLElement): void {
  expect(button.tagName).toBe("BUTTON");
  expect((button as HTMLButtonElement).type).toBe("button");
  expect(button.getAttribute("tabindex")).not.toBe("-1");
  const classes = button.className.split(/\s+/);
  expect(classes).toEqual(expect.arrayContaining(["btn", "btn-ghost", "btn-sm", "min-h-11", "min-w-11"]));
  expect(classes).not.toContain("mainAction");
  expect(classes).not.toContain("btn-primary");
  // Sits after the primary action in DOM and keyboard tab order.
  expect(primary.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Lives inside a .matte scope so ghost button text, focus ring, and notices read on the dark ground.
  expect(button.closest(".matte")).not.toBeNull();
}

beforeEach(() => {
  window.localStorage.clear();
  unbindAccount();
  markAccountReady(bindAccount(USER_ID));
  signOutMocks.signOutHere.mockReset().mockResolvedValue("leaving");
  signOutMocks.signOutNotice.mockReset().mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  unbindAccount();
});

describe("FirstRun intro screens sign-out (JA-011)", () => {
  it("offers a quiet, >= 44 px, keyboard-reachable Sign out control on both intro screens", () => {
    render(<FirstRun><p>Profile step</p></FirstRun>);

    // Intro screen 1 (s0: splash + benefits + "Get started")
    const getStarted = screen.getByRole("button", { name: "Get started" });
    const firstSignOut = screen.getByRole("button", { name: "Sign out" });
    expectQuietReachableSignOut(firstSignOut, getStarted);

    // Advance to intro screen 2 (s1: Dash intro + checklist + "Set my goal")
    fireEvent.click(getStarted);
    const setMyGoal = screen.getByRole("button", { name: "Set my goal" });
    const secondSignOut = screen.getByRole("button", { name: "Sign out" });
    expectQuietReachableSignOut(secondSignOut, setMyGoal);

    // Back returns to intro screen 1 with Sign out still present
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expectQuietReachableSignOut(
      screen.getByRole("button", { name: "Sign out" }),
      screen.getByRole("button", { name: "Get started" }),
    );
  });

  it("runs the shared signOutNotice -> signOutHere flow from intro screen 1", async () => {
    render(<FirstRun><p>Profile step</p></FirstRun>);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    });

    expect(signOutMocks.signOutNotice).toHaveBeenCalledWith(USER_ID);
    expect(signOutMocks.signOutHere).toHaveBeenCalledWith(signOutMocks.auth, USER_ID);
  });

  it("shows the unsent-work notice and arms 'Sign out anyway' on intro screen 2 before departing", async () => {
    signOutMocks.signOutNotice.mockResolvedValueOnce(
      "1 change is not synced yet. It stays on this phone and sends when you sign in again.",
    );

    render(<FirstRun><p>Profile step</p></FirstRun>);
    fireEvent.click(screen.getByRole("button", { name: "Get started" }));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    });

    expect(signOutMocks.signOutHere).not.toHaveBeenCalled();
    const notice = screen.getByText(/1 change is not synced yet/);
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.closest(".matte")).not.toBeNull();
    const armed = screen.getByRole("button", { name: "Sign out anyway" });
    expect(armed.getAttribute("data-armed")).toBe("true");

    await act(async () => {
      fireEvent.click(armed);
    });
    expect(signOutMocks.signOutHere).toHaveBeenCalledWith(signOutMocks.auth, USER_ID);
  });

  it("runs once for a double tap and disables the primary action while signing out", async () => {
    let resolveNotice: (text: string | null) => void = () => undefined;
    signOutMocks.signOutNotice.mockReturnValue(new Promise((resolve) => { resolveNotice = resolve; }));

    render(<FirstRun><p>Profile step</p></FirstRun>);
    const signOut = screen.getByRole("button", { name: "Sign out" }) as HTMLButtonElement;
    const primary = screen.getByRole("button", { name: "Get started" }) as HTMLButtonElement;

    fireEvent.click(signOut);
    fireEvent.click(signOut);
    expect(signOut.disabled).toBe(true);
    expect(primary.disabled).toBe(true);

    await waitFor(() => expect(signOutMocks.signOutNotice).toHaveBeenCalledTimes(1));
    await act(async () => { resolveNotice(null); });
    expect(signOutMocks.signOutHere).toHaveBeenCalledTimes(1);
  });
});
