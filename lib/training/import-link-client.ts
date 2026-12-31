// Online-only client for linking/unlinking watch-imported workouts (no session state-machine imports).
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";

export type WatchImportItem = {
  id: string; modality: string; title: string | null; start: string; end: string;
  tz: string; minutes: number; activeKcal: number | null; avgHrBpm: number | null; source: string;
};
export type SessionImportLinkState = { linked: WatchImportItem | null; candidates: WatchImportItem[] };
export type ImportLinkMutationResult = SessionImportLinkState & { status: "applied" | "replayed" };

const MODALITY_NAMES: Record<string, string> = { strength: "Strength", endurance: "Cardio", hiit: "Intervals", recovery: "Mobility", other: "Other" };
export const importModalityLabel = (modality: string): string => MODALITY_NAMES[modality] ?? "Workout";

export class ImportLinkError extends Error {
  constructor(readonly status: number, readonly code: string | null, message: string) {
    super(message);
    this.name = "ImportLinkError";
  }
}

type Opts = { fetchImpl?: typeof fetch };
async function call<T>(h: AccountHandle, sessionId: string, init: RequestInit, opts: Opts): Promise<T> {
  const res = await accountFetch(h, `/api/training/sessions/${sessionId}/import-link`, init, { budget: "commit", fetchImpl: opts.fetchImpl });
  if (res.ok) return accountJson<T>(h, res);
  const body = await accountJson<{ error?: unknown; message?: unknown } | null>(h, res).catch((e) => { rethrowAccountChanged(e); return null; });
  throw new ImportLinkError(res.status, typeof body?.error === "string" ? body.error : null, typeof body?.message === "string" ? body.message : `request failed with ${res.status}`);
}
const mutate = (method: "POST" | "DELETE", h: AccountHandle, sessionId: string, workoutId: string, requestId: string, opts: Opts) =>
  call<ImportLinkMutationResult>(h, sessionId, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ workoutId, requestId }) }, opts);

export const readSessionImportLink = (h: AccountHandle, sessionId: string, opts: Opts = {}) =>
  call<SessionImportLinkState>(h, sessionId, { cache: "no-store" }, opts);
export const linkWatchImport = (h: AccountHandle, sessionId: string, workoutId: string, requestId: string, opts: Opts = {}) =>
  mutate("POST", h, sessionId, workoutId, requestId, opts);
export const unlinkWatchImport = (h: AccountHandle, sessionId: string, workoutId: string, requestId: string, opts: Opts = {}) =>
  mutate("DELETE", h, sessionId, workoutId, requestId, opts);
