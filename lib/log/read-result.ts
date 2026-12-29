/** Parse a commit HTTP response into one verdict shared by settlement and UI copy. */
import type { LogCommitFailure, LogCommitResponse } from "@/lib/log/contract";
import type { CommitAccepted, CommitRefused } from "@/lib/log-commit-settle";

export type CommitUnread = { status: "unread"; http: number };
const REFUSAL_STATUSES = new Set(["invalid", "conflict", "gone", "deleted", "stale_revision"]);

export async function readResult(
  res: Response,
): Promise<LogCommitResponse | LogCommitFailure | CommitAccepted | CommitRefused | CommitUnread> {
  let body: unknown = null;
  let read = true;
  try { body = await res.json(); } catch {
    read = false;
    console.warn(`The commit answer could not be read (${res.status}).`);
  }
  const named = (body as { status?: unknown } | null)?.status;
  const status = typeof named === "string" ? named : null;
  if (res.ok) {
    // A sign-in page in front of the server answers 200 too: it says nothing about the entry.
    if (!read) return { status: "unread", http: res.status };
    if (status === "ok") return body as LogCommitResponse;
    console.warn(`The commit was accepted (${res.status}) but its answer was not usable.`);
    return { status: "accepted" };
  }
  if (status !== null && REFUSAL_STATUSES.has(status)) return body as LogCommitFailure;
  // Unreadable 4xx body never rolls back local state (only a named refusal does).
  if (!read) return { status: "unread", http: res.status };
  console.warn(`The commit was refused (${res.status}) with no reason given.`);
  return { status: "refused" };
}

export const isAccepted = (result: { status: string }): boolean =>
  result.status === "ok" || result.status === "accepted";
