// @vitest-environment jsdom
/**
 * JA-009: When Dash refuses a turn on purpose BEFORE storing or applying anything, the chat must
 * say plainly that nothing was saved and what the person can do — never "This reply may
 * have saved" or "Could not confirm this message was sent". Genuine uncertainty (network lost,
 * timeout, untyped 5xx, a 5xx that can follow a write, or any unknown code) keeps the careful
 * wording. Decisions are keyed by typed code, never guessed from HTTP status.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CoachShell from "@/components/coach/CoachShell";
import { TURN_ERROR_WORDING } from "@/lib/coach/turn-error";
import { CoachError } from "@/lib/coach-client";

const mocks = vi.hoisted(() => ({ postTurn: vi.fn() }));
vi.mock("@/lib/coach-client", async (original) => ({
  ...await original<typeof import("@/lib/coach-client")>(),
  postTurn: mocks.postTurn,
}));

afterEach(() => {
  cleanup();
  mocks.postTurn.mockReset();
});

type WordingClass = "nothing_saved" | "uncertain";

type CodeCase = {
  code: string;
  status: number;
  message: string;
  wording: WordingClass;
  retryAfterSeconds?: number | null;
};

/**
 * Exhaustive decision table for every typed error code POST /api/coach (and its client transport)
 * can produce. A new typed code added to the route or lib/server/coach-turn/** without an explicit
 * decision here and in production TURN_ERROR_WORDING fails the static coverage test below.
 */
const ROUTE_CODE_TABLE: readonly CodeCase[] = [
  // ---- Refused before storing or applying anything -> nothing_saved ----
  { code: "not_found", status: 404, message: "No such thread.", wording: "nothing_saved" },
  { code: "rate_limited", status: 429, message: "Too many coach turns. Try again in 60 s.", wording: "nothing_saved", retryAfterSeconds: 60 },
  { code: "rate_limit_unavailable", status: 503, message: "Busy right now. Try again in 5 s.", wording: "nothing_saved" },
  { code: "unauthorized", status: 401, message: "Sign in to continue.", wording: "nothing_saved" },
  { code: "account_header_required", status: 401, message: "This app was updated. Reload to continue.", wording: "nothing_saved" },
  { code: "account_mismatch", status: 409, message: "This request belongs to another account on this device.", wording: "nothing_saved" },
  { code: "too_large", status: 413, message: "Body over 16384 bytes.", wording: "nothing_saved" },
  { code: "bad_request", status: 400, message: "Body does not match the expected shape.", wording: "nothing_saved" },
  { code: "chat_limit", status: 409, message: "You have eight chats. Continue an existing chat.", wording: "nothing_saved" },
  { code: "nous_unconfirmed", status: 503, message: "Your conditions and notes cannot reach JADOS until the provider's retention terms are recorded.", wording: "nothing_saved" },
  { code: "spend_cap", status: 429, message: "daily AI spend cap reached for today. Try again tomorrow.", wording: "nothing_saved" },
  { code: "spend_unavailable", status: 503, message: "The spend check is unavailable. Try again.", wording: "nothing_saved" },
  { code: "coach_unavailable", status: 503, message: "JADOS is unavailable right now. Try again in a minute.", wording: "nothing_saved" },
  { code: "attachment_mismatch", status: 400, message: "That scan no longer matches this food. Scan it again.", wording: "nothing_saved" },
  { code: "catalog_failed", status: 500, message: "That product could not be checked right now.", wording: "nothing_saved" },
  { code: "policy_failed", status: 500, message: "Your food rules could not be read.", wording: "nothing_saved" },
  { code: "catalog_unavailable", status: 503, message: "The food catalog is not available right now.", wording: "nothing_saved" },
  { code: "method_disabled", status: 404, message: "That way of logging is not switched on.", wording: "nothing_saved" },
  { code: "media_not_owned", status: 403, message: "That file is not yours.", wording: "nothing_saved" },
  { code: "unsupported_media", status: 415, message: "The photo could not be read.", wording: "nothing_saved" },
  { code: "duplicate_request", status: 409, message: "That capture is already open. Check the draft you have.", wording: "nothing_saved" },

  // ---- Uncertain (network lost, timeout, untyped 5xx, or error that can follow a write) ----
  { code: "network", status: 0, message: "No connection to JADOS.", wording: "uncertain" },
  { code: "timeout", status: 503, message: "JADOS did not answer in time. Try again.", wording: "uncertain" },
  { code: "in_progress", status: 503, message: "Still working on that one. Try again in a moment.", wording: "uncertain" },
  { code: "history_unavailable", status: 503, message: "Could not read the saved turn.", wording: "uncertain" },
  { code: "internal", status: 500, message: "Could not save the turn.", wording: "uncertain" },
  { code: "http_error", status: 502, message: "Request failed (502).", wording: "uncertain" },
];

const SERVER_ROUTE_FILES = [
  "app/api/coach/route.ts",
  "lib/server/coach-turn.ts",
  ...readdirSync(join(process.cwd(), "lib/server/coach-turn"))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => `lib/server/coach-turn/${file}`),
  "lib/server/coach-threads.ts",
  "lib/server/coach-attachments.ts",
  "lib/server/coach-history-recall.ts",
  "lib/server/coach.ts",
  "lib/server/auth.ts",
  "lib/server/http.ts",
  "lib/server/ratelimit.ts",
  "lib/ai/attestation.ts",
  "lib/ai/spend.ts",
];

function extractTypedCodes(source: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /(?:new\s+(?:Retryable)?HttpError|super)\(\s*\d+\s*,\s*["']([a-z0-9_]+)["']/g,
    /ATTESTATION_REFUSED_CODE\s*=\s*["']([a-z0-9_]+)["']/g,
    /error:\s*["']([a-z0-9_]+)["']\s*,\s*message:/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      found.add(match[1]);
    }
  }
  return [...found];
}

function sendViaDock(text: string): void {
  act(() => window.dispatchEvent(new CustomEvent("coach:dock-submit", { detail: { text } })));
}

describe("JA-009: honest Dash turn refusal wording", () => {
  it("classifies every typed code reachable from POST /api/coach so a new code without a decision fails", () => {
    const prodTable = TURN_ERROR_WORDING;
    expect(prodTable).toBeDefined();

    const expectedByCode = new Map(ROUTE_CODE_TABLE.map((entry) => [entry.code, entry.wording]));
    const discovered = new Set<string>();
    for (const relPath of SERVER_ROUTE_FILES) {
      const content = readFileSync(join(process.cwd(), relPath), "utf8");
      for (const code of extractTypedCodes(content)) discovered.add(code);
    }

    expect(discovered.size).toBeGreaterThan(0);
    for (const code of discovered) {
      expect(expectedByCode.has(code), `missing test table decision for server code "${code}"`).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(prodTable, code), `missing production decision for server code "${code}"`).toBe(true);
    }
    for (const { code, wording } of ROUTE_CODE_TABLE) {
      expect(prodTable?.[code], `production wording mismatch for "${code}"`).toBe(wording);
    }
  });

  it.each(ROUTE_CODE_TABLE)(
    "renders $wording wording for code=$code (HTTP $status) in CoachShell",
    async ({ code, status, message, wording, retryAfterSeconds }) => {
      if (code === "network") {
        mocks.postTurn.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      } else {
        mocks.postTurn.mockRejectedValueOnce(new CoachError(status, code, message, retryAfterSeconds ?? null));
      }
      mocks.postTurn.mockReturnValue(new Promise(() => {}));

      render(<CoachShell userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} />);
      sendViaDock("Plan my lunch");

      const alert = await screen.findByRole("alert");
      const toastText = alert.textContent ?? "";

      if (wording === "nothing_saved") {
        expect(toastText).toMatch(/Nothing was saved/i);
        expect(toastText).not.toMatch(/may have saved/i);
        expect(toastText).not.toMatch(/Could not confirm this message was sent/i);

        // Dismissing the toast keeps plain "Nothing was saved" wording in the inline notice.
        fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
        const inlineAlert = await screen.findByRole("alert");
        expect(inlineAlert.textContent ?? "").toMatch(/Nothing was saved/i);
        expect(inlineAlert.textContent ?? "").not.toMatch(/may have saved/i);

        // A pre-write refusal never locks the first turn's composer.
        sendViaDock("Try a different question");
        await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
      } else {
        expect(toastText).toMatch(/Could not confirm this message was sent|may have saved/i);
        expect(toastText).not.toMatch(/Nothing was saved/i);

        // Dismissing the toast keeps careful uncertainty wording on the inline notice too.
        fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
        const inlineAlert = await screen.findByRole("alert");
        expect(inlineAlert.textContent ?? "").toMatch(/may have saved/i);
        expect(inlineAlert.textContent ?? "").not.toMatch(/Nothing was saved/i);
      }
    },
  );

  it.each([
    { status: 503, code: "brand_new_unclassified_code" },
    { status: 400, code: "brand_new_unclassified_code" },
  ])(
    "keeps an unknown typed code uncertain even on HTTP $status (typed code overrides status)",
    async ({ status, code }) => {
      mocks.postTurn.mockRejectedValueOnce(new CoachError(status, code, "Unexpected error."));
      render(<CoachShell userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} />);
      sendViaDock("Plan my dinner");

      const alert = await screen.findByRole("alert");
      const text = alert.textContent ?? "";
      expect(text).toMatch(/Could not confirm this message was sent/i);
      expect(text).not.toMatch(/Nothing was saved/i);
    },
  );

  it("stays uncertain when the retry of a turn that may have saved is itself refused", async () => {
    mocks.postTurn
      .mockRejectedValueOnce(new CoachError(503, "timeout", "JADOS did not answer in time. Try again."))
      .mockRejectedValueOnce(new CoachError(429, "rate_limited", "Too many coach turns.", 60))
      .mockRejectedValueOnce(new CoachError(429, "rate_limited", "Too many coach turns.", 60));
    render(<CoachShell userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} />);
    sendViaDock("Plan my lunch");
    expect((await screen.findByRole("alert")).textContent).toMatch(/may have saved/i);
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
    expect(mocks.postTurn.mock.calls[1][0].messageId).toBe(mocks.postTurn.mock.calls[0][0].messageId);
    const toast = await screen.findByRole("alert");
    expect(toast.textContent).toMatch(/Could not confirm this message was sent/i);
    expect(toast.textContent).not.toMatch(/Nothing was saved/i);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/may have saved/i);

    // A different message is a new turn: its refusal is certain again.
    sendViaDock("Something else");
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Nothing was saved/i));
  });
});
