/** Made-up chefs and a made-up server for the chef pages. */
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { MyChef, ReviewChef, ShownChef } from "@/lib/chefs/types";

const ME = "11111111-1111-4111-8111-111111111111";
export const CHEF_ID = "22222222-2222-4222-8222-222222222222";
const listing = {
  name: "Test Kitchen", service: "home" as const, city: "Austin", state: "TX", weekFrom: 300, weekTo: 450,
  about: "Slow stews and rice bowls, cooked in your kitchen.", styles: ["batch" as const, "family" as const],
};
export const shown = (more: Partial<ShownChef> = {}): ShownChef => ({
  ...listing, id: CHEF_ID, mine: false, featured: null, checks: [{ kind: "identity", checkedOn: "2026-12-01", expiresOn: null }], ...more,
});
export const mine = (more: Partial<MyChef> = {}): MyChef => ({
  listing: { ...listing, contact: { kind: "email", value: "kitchen@example.test" } }, details: { legalName: "Test Person", phone: "512 555 0100" },
  papers: [{ kind: "food_safety", issuer: "Test certifier", reference: "FS-1", expiresOn: "2027-11-30" },
    { kind: "insurance", issuer: "Test insurer", reference: "INS-7", expiresOn: "2027-06-30" }],
  rev: 4, status: "submitted", missing: ["identity", "food_safety", "insurance", "background", "tasting"],
  checks: [{ kind: "food_safety", state: "given", issuer: "Test certifier", reference: "FS-1", expiresOn: "2027-11-30", person: null, fits: true }],
  live: false, listed: false, away: false, held: false, heldWhy: "", note: "", ...more,
});
export const review = (more: Partial<ReviewChef> = {}): ReviewChef => ({
  ...mine(), id: CHEF_ID, mine: false, submittedAt: "2026-12-20T10:00:00Z", heldBy: null, liveName: null, featured: null, reports: [], ...more,
});

export type Sent = { path: string; body: Record<string, unknown> };
type Reply = { status?: number; body: object };
/** Answers each request in turn with `replies`, the last one again and again, and keeps what was posted. */
export function server(...replies: Reply[]): Sent[] {
  const sent: Sent[] = []; let at = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") sent.push({ path: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> });
    const reply = replies[Math.min(at, replies.length - 1)]; at += 1;
    return Response.json(reply.body, { status: reply.status ?? 200 });
  }));
  return sent;
}
export const tap = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };
export const write = (label: string, value: string) => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };

export function chefPages() {
  beforeEach(() => { markAccountReady(bindAccount(ME)); });
  afterEach(() => { cleanup(); unbindAccount(); vi.unstubAllGlobals(); });
}
