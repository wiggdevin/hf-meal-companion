// @vitest-environment jsdom
/**
 * JA-008: a sign-out from any screen clears the iPhone's meal reminders, also offline. "No session
 * could be read" is not a sign-out: offline with an expired token it is also what a signed-in
 * person's page reads, and their reminders stay.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetBoot, applySessionAccount } from "@/lib/device/boot";
import { __resetDeparture, __setDepartureDeps, beginDeparture, retryDeparture } from "@/lib/device/departure";
import { eraseDeletedAccountHere } from "@/lib/device/erase";
import { signOutHere } from "@/lib/device/sign-out";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const clear = vi.fn();
const reload = vi.fn();
/** supabase-js offline with an expired token: no session is read, and `signOut` removes nothing. */
const offline = {
  getSession: async () => ({ data: { session: null } }),
  signOut: vi.fn(async () => ({ error: new Error("Failed to fetch") })),
};

beforeEach(() => {
  __setDepartureDeps({ reload, quietMs: 0, settleMs: 50 });
  window.jadasNative = { isNativeIOS: true, clearMealReminders: clear };
});
afterEach(() => {
  __resetDeparture();
  __resetBoot();
  unbindAccount();
  delete window.jadasNative;
  vi.clearAllMocks();
});

it("signing out offline clears them, with Settings closed, before the page reloads", async () => {
  bindAccount(A);
  await signOutHere(offline, A);
  expect(clear).toHaveBeenCalledTimes(1);
  expect(clear.mock.lastCall![0]).toEqual({ request: "sign-out", account: "" });
  expect(clear.mock.invocationCallOrder[0]).toBeLessThan(reload.mock.invocationCallOrder[0]!);
});

it("a sign-out that finds another account's session leaves that person's reminders", async () => {
  bindAccount(A);
  const signOut = vi.fn(async () => ({ error: null }));
  await signOutHere({ signOut, getSession: async () => ({ data: { session: { user: { id: "someone-else" } } } }) }, A);
  expect(signOut).not.toHaveBeenCalled();
  expect(clear).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalledTimes(1);
});

it("a fault in the app's bridge does not hold back someone already signed out", async () => {
  bindAccount(A);
  clear.mockImplementationOnce(() => { throw new Error("bridge"); });
  expect(await signOutHere(offline, A)).toBe("leaving");
  expect(reload).toHaveBeenCalledTimes(1);
});

it("deleting the account clears them", async () => {
  bindAccount(A);
  await eraseDeletedAccountHere(offline, A);
  expect(clear).toHaveBeenCalledTimes(1);
});

it("a sign-out that did not work keeps them until a retry does", async () => {
  bindAccount(A);
  const signOut = vi.fn(async () => {}).mockRejectedValueOnce(new Error("session_not_removed"));
  expect(await beginDeparture({ signOut })).toBe("blocked");
  expect(clear).not.toHaveBeenCalled();
  await retryDeparture();
  expect(clear).toHaveBeenCalledTimes(1);
});

it("an app opened offline keeps them: no session read, at the start or on a later page", async () => {
  expect(applySessionAccount(null)).toBe("signed-out");
  expect(applySessionAccount(A)).toBe("bound");
  expect(applySessionAccount(A)).toBe("bound");
  expect(applySessionAccount(null)).toBe("departing");
  await vi.waitFor(() => expect(reload).toHaveBeenCalled());
  expect(clear).not.toHaveBeenCalled();
});

it("a browser or an older app build signs out as before", async () => {
  for (const bridge of [undefined, { isNativeIOS: true }]) {
    window.jadasNative = bridge;
    bindAccount(A);
    expect(await signOutHere(offline, A)).toBe("leaving");
    __resetDeparture();
    __setDepartureDeps({ reload, quietMs: 0, settleMs: 50 });
  }
  expect(reload).toHaveBeenCalledTimes(2);
});
