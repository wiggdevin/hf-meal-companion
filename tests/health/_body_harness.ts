import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { expect, vi } from "vitest";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { ACCOUNT_A, type FetchCall, type HoldOpts } from "./_body_fixtures";

export function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}

export const settled = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
export async function flushMicrotasks(turns = 2) {
  for (let i = 0; i < turns; i += 1) await act(async () => { await Promise.resolve(); });
}

export const clickBtn = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
export const clickIn = (root: HTMLElement, name: string | RegExp) =>
  fireEvent.click(within(root).getByRole("button", { name }));
export const changeLabel = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
export const changeFiles = (label: string | RegExp, files: File[]) =>
  fireEvent.change(screen.getByLabelText(label), { target: { files } });

export const seesAll = (items: (string | RegExp)[], root?: HTMLElement) => {
  const q = root ? within(root) : screen;
  for (const item of items) expect(q.getByText(item)).toBeTruthy();
};
export const goneText = (items: (string | RegExp)[], root?: HTMLElement) => {
  const q = root ? within(root) : screen;
  for (const item of items) expect(q.queryByText(item)).toBeNull();
};
export const goneRole = (role: string, name?: string | RegExp, root?: HTMLElement) =>
  expect((root ? within(root) : screen).queryByRole(role, name ? { name } : undefined)).toBeNull();
export const btnDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled;

export async function withSyncedEvent<T>(run: () => Promise<T>) {
  const synced = vi.fn();
  window.addEventListener(SYNCED_EVENT, synced);
  try {
    const out = await run();
    return { out, synced };
  } finally {
    window.removeEventListener(SYNCED_EVENT, synced);
  }
}

export async function switchAccountTo(userId: string): Promise<AccountHandle> {
  let next!: AccountHandle;
  await act(async () => { unbindAccount(); next = bindAccount(userId); });
  return next;
}

export function holdSettled<TBody>(
  stub: { hold: (match: (call: FetchCall<TBody>) => boolean, opts?: HoldOpts) => () => Promise<void> },
  match: (call: FetchCall<TBody>) => boolean,
  opts: Omit<HoldOpts, "afterRelease"> = {},
) {
  return stub.hold(match, { ...opts, afterRelease: settled });
}

export function setupDomTest(accountId = ACCOUNT_A): AccountHandle {
  window.localStorage.clear();
  setOnline(true);
  unbindAccount();
  return bindAccount(accountId);
}

export function teardownDomTest() {
  cleanup();
  unbindAccount();
  window.localStorage.clear();
  setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
}
