// @vitest-environment jsdom
// JA-009: pre-write Coach turn refusals say "Nothing was saved"; uncertain errors keep careful wording.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CoachShell from "@/components/coach/CoachShell";
import { TURN_ERROR_WORDING } from "@/lib/coach/turn-error";
import { CoachError } from "@/lib/coach-client";

const mocks = vi.hoisted(() => ({ postTurn: vi.fn() }));
vi.mock("@/lib/coach-client", async (o) => ({ ...(await o<typeof import("@/lib/coach-client")>()), postTurn: mocks.postTurn }));
afterEach(() => { cleanup(); mocks.postTurn.mockReset(); });

type Row = [code: string, status: number, message: string, wording: "nothing_saved" | "uncertain", retryAfter?: number];
const TABLE: readonly Row[] = [
  ["not_found", 404, "No such thread.", "nothing_saved"],
  ["rate_limited", 429, "Too many coach turns. Try again in 60 s.", "nothing_saved", 60],
  ["rate_limit_unavailable", 503, "Busy right now. Try again in 5 s.", "nothing_saved"],
  ["unauthorized", 401, "Sign in to continue.", "nothing_saved"],
  ["account_header_required", 401, "This app was updated. Reload to continue.", "nothing_saved"],
  ["account_mismatch", 409, "This request belongs to another account on this device.", "nothing_saved"],
  ["too_large", 413, "Body over 16384 bytes.", "nothing_saved"],
  ["bad_request", 400, "Body does not match the expected shape.", "nothing_saved"],
  ["chat_limit", 409, "You have eight chats. Continue an existing chat.", "nothing_saved"],
  ["nous_unconfirmed", 503, "Your conditions and notes cannot reach JADOS until retention terms are recorded.", "nothing_saved"],
  ["spend_cap", 429, "daily AI spend cap reached for today. Try again tomorrow.", "nothing_saved"],
  ["spend_unavailable", 503, "The spend check is unavailable. Try again.", "nothing_saved"],
  ["coach_unavailable", 503, "JADOS is unavailable right now. Try again in a minute.", "nothing_saved"],
  ["attachment_mismatch", 400, "That scan no longer matches this food. Scan it again.", "nothing_saved"],
  ["catalog_failed", 500, "That product could not be checked right now.", "nothing_saved"],
  ["policy_failed", 500, "Your food rules could not be read.", "nothing_saved"],
  ["catalog_unavailable", 503, "The food catalog is not available right now.", "nothing_saved"],
  ["method_disabled", 404, "That way of logging is not switched on.", "nothing_saved"],
  ["media_not_owned", 403, "That file is not yours.", "nothing_saved"],
  ["unsupported_media", 415, "The photo could not be read.", "nothing_saved"],
  ["duplicate_request", 409, "That capture is already open. Check the draft you have.", "nothing_saved"],
  ["network", 0, "No connection to JADOS.", "uncertain"],
  ["timeout", 503, "JADOS did not answer in time. Try again.", "uncertain"],
  ["in_progress", 503, "Still working on that one. Try again in a moment.", "uncertain"],
  ["history_unavailable", 503, "Could not read the saved turn.", "uncertain"],
  ["internal", 500, "Could not save the turn.", "uncertain"],
  ["http_error", 502, "Request failed (502).", "uncertain"],
];
const SERVER_FILES = [
  "app/api/coach/route.ts", "lib/server/coach-turn.ts",
  ...readdirSync(join(process.cwd(), "lib/server/coach-turn")).filter((f) => f.endsWith(".ts")).map((f) => `lib/server/coach-turn/${f}`),
  "lib/server/coach-threads.ts", "lib/server/coach-attachments.ts", "lib/server/coach-history-recall.ts",
  "lib/server/coach.ts", "lib/server/auth.ts", "lib/server/http.ts", "lib/server/ratelimit.ts",
  "lib/ai/attestation.ts", "lib/ai/spend.ts",
];
const send = (text: string) => act(() => window.dispatchEvent(new CustomEvent("coach:dock-submit", { detail: { text } })));
const mount = () => render(<CoachShell userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} />);

describe("JA-009: honest Dash turn refusal wording", () => {
  it("classifies every typed code reachable from POST /api/coach", () => {
    const expected = new Map(TABLE.map(([code, , , wording]) => [code, wording]));
    const patterns = [/(?:new\s+(?:Retryable)?HttpError|super)\(\s*\d+\s*,\s*["']([a-z0-9_]+)["']/g,
      /ATTESTATION_REFUSED_CODE\s*=\s*["']([a-z0-9_]+)["']/g, /error:\s*["']([a-z0-9_]+)["']\s*,\s*message:/g];
    const discovered = new Set<string>();
    for (const rel of SERVER_FILES) {
      const src = readFileSync(join(process.cwd(), rel), "utf8");
      for (const re of patterns) for (const m of src.matchAll(re)) discovered.add(m[1]);
    }
    expect(discovered.size).toBeGreaterThan(0);
    for (const code of discovered) {
      expect(expected.has(code), `missing test decision for "${code}"`).toBe(true);
      expect(Object.hasOwn(TURN_ERROR_WORDING, code), `missing prod decision for "${code}"`).toBe(true);
    }
    for (const [code, , , wording] of TABLE) expect(TURN_ERROR_WORDING[code], code).toBe(wording);
  });

  it.each(TABLE)("renders %s (%i) with %s wording", async (code, status, message, wording, retryAfter) => {
    mocks.postTurn.mockRejectedValueOnce(code === "network"
      ? new TypeError("Failed to fetch") : new CoachError(status, code, message, retryAfter ?? null))
      .mockReturnValue(new Promise(() => {}));
    mount(); send("Plan my lunch");
    const toast = (await screen.findByRole("alert")).textContent ?? "";
    if (wording === "nothing_saved") {
      expect(toast).toMatch(/Nothing was saved/i);
      expect(toast).not.toMatch(/may have saved|Could not confirm this message was sent/i);
      fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
      const inline = (await screen.findByRole("alert")).textContent ?? "";
      expect(inline).toMatch(/Nothing was saved/i); expect(inline).not.toMatch(/may have saved/i);
      send("Try a different question");
      await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
    } else {
      expect(toast).toMatch(/Could not confirm this message was sent|may have saved/i);
      expect(toast).not.toMatch(/Nothing was saved/i);
      fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
      const inline = (await screen.findByRole("alert")).textContent ?? "";
      expect(inline).toMatch(/may have saved/i); expect(inline).not.toMatch(/Nothing was saved/i);
    }
  });

  it.each([503, 400])("keeps an unknown typed code uncertain on HTTP %i", async (status) => {
    mocks.postTurn.mockRejectedValueOnce(new CoachError(status, "brand_new_unclassified_code", "Unexpected error."));
    mount(); send("Plan my dinner");
    const text = (await screen.findByRole("alert")).textContent ?? "";
    expect(text).toMatch(/Could not confirm this message was sent/i);
    expect(text).not.toMatch(/Nothing was saved/i);
  });

  it("stays uncertain when retrying a turn that may have saved is refused", async () => {
    mocks.postTurn.mockRejectedValueOnce(new CoachError(503, "timeout", "JADOS did not answer in time. Try again."))
      .mockRejectedValueOnce(new CoachError(429, "rate_limited", "Too many coach turns.", 60))
      .mockRejectedValueOnce(new CoachError(429, "rate_limited", "Too many coach turns.", 60));
    mount(); send("Plan my lunch");
    expect((await screen.findByRole("alert")).textContent).toMatch(/may have saved/i);
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
    expect(mocks.postTurn.mock.calls[1][0].messageId).toBe(mocks.postTurn.mock.calls[0][0].messageId);
    const toast = (await screen.findByRole("alert")).textContent ?? "";
    expect(toast).toMatch(/Could not confirm this message was sent/i);
    expect(toast).not.toMatch(/Nothing was saved/i);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/may have saved/i);
    send("Something else");
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Nothing was saved/i));
  });
});
