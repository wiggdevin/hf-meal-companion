/**
 * Online-only client for linking or unlinking a watch-imported workout on a finished training session
 * (/api/training/sessions/[id]/import-link). Never queues offline and imports no session state-machine
 * values, keeping the on-demand chunk split intact (tests/training/one-copy.test.ts).
 */
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";

export type WatchImportItem = {
  id: string;
  modality: string;
  title: string | null;
  start: string;
  end: string;
  tz: string;
  minutes: number;
  activeKcal: number | null;
  source: string;
};

export type SessionImportLinkState = {
  linked: WatchImportItem | null;
  candidates: WatchImportItem[];
};

export type ImportLinkMutationResult = SessionImportLinkState & {
  status: "applied" | "replayed";
};

export const MODALITY_NAMES: Record<string, string> = {
  strength: "Strength",
  endurance: "Cardio",
  hiit: "Intervals",
  recovery: "Mobility",
  other: "Other",
};

export function importModalityLabel(modality: string): string {
  return MODALITY_NAMES[modality] ?? "Workout";
}

export class ImportLinkError extends Error {
  constructor(readonly status: number, readonly code: string | null, message: string) {
    super(message);
    this.name = "ImportLinkError";
  }
}

type Opts = { fetchImpl?: typeof fetch };

async function call<T>(h: AccountHandle, url: string, init: RequestInit, opts: Opts): Promise<T> {
  const res = await accountFetch(h, url, init, { budget: "commit", fetchImpl: opts.fetchImpl });
  if (res.ok) return accountJson<T>(h, res);
  const body = await accountJson<{ error?: unknown; message?: unknown } | null>(h, res).catch((e) => {
    rethrowAccountChanged(e);
    return null;
  });
  const code = typeof body?.error === "string" ? body.error : null;
  const message = typeof body?.message === "string" ? body.message : `request failed with ${res.status}`;
  throw new ImportLinkError(res.status, code, message);
}

export function readSessionImportLink(h: AccountHandle, sessionId: string, opts: Opts = {}):
    Promise<SessionImportLinkState> {
  return call<SessionImportLinkState>(h, `/api/training/sessions/${sessionId}/import-link`, { cache: "no-store" }, opts);
}

export function linkWatchImport(h: AccountHandle, sessionId: string, workoutId: string, requestId: string,
  opts: Opts = {}): Promise<ImportLinkMutationResult> {
  return call<ImportLinkMutationResult>(h, `/api/training/sessions/${sessionId}/import-link`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workoutId, requestId }),
  }, opts);
}

export function unlinkWatchImport(h: AccountHandle, sessionId: string, workoutId: string, requestId: string,
  opts: Opts = {}): Promise<ImportLinkMutationResult> {
  return call<ImportLinkMutationResult>(h, `/api/training/sessions/${sessionId}/import-link`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workoutId, requestId }),
  }, opts);
}
