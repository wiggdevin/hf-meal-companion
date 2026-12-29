// @vitest-environment jsdom
// The Today set-up invite reads the account again when the set-up flow closes.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ServerOnboardingRow } from "@/lib/profile/onboarding-state";
import { resetTestAccount } from "@/tests/helpers/account";

const account = vi.hoisted(() => ({ row: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({}) }));
vi.mock("@/lib/profile/onboarding-state", async (orig) => ({
  ...(await orig<typeof import("@/lib/profile/onboarding-state")>()), readAccountOnboardingRow: account.row }));
vi.mock("next/dynamic", () => ({ default: () => ({ onFinished }: { onFinished: () => void }) =>
  <button type="button" onClick={onFinished}>Leave the flow</button> }));
const { default: OnboardingInvite } = await import("@/components/Onboarding/OnboardingInvite");

const NOW = new Date("2026-10-20T18:20:00.000Z");
const invited: ServerOnboardingRow = { first_opened_at: "2026-09-19T18:19:59.999Z", onboarded_at: null };
beforeEach(async () => { window.localStorage.clear(); await resetTestAccount(); account.row.mockReset(); });
afterEach(cleanup);

it.each([
  ["finished", { ...invited, onboarded_at: NOW.toISOString() }, false],
  ["cancelled", invited, true],
  ["closed while the account cannot be read", undefined, true],
  ["closed while the account row is not there to read", null, true],
] as const)("after set-up is %s", async (_, row, stays) => {
  account.row.mockResolvedValueOnce(invited).mockResolvedValueOnce(row);
  render(<OnboardingInvite now={NOW} />);
  fireEvent.click(await screen.findByRole("button", { name: "Set up" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Leave the flow" })); });
  expect([screen.queryByText(/Set up your profile/) !== null, screen.queryByText("Leave the flow")]).toEqual([stays, null]);
});
