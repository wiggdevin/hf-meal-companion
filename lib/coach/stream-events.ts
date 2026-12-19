// Pure NDJSON wire codec for streamed coach turns (draft*, then final turn or error).
export const COACH_STREAM_TYPE = "application/x-ndjson";
export type CoachErrorBody = { error?: string; message?: string; retryAfterSeconds?: number };
export type CoachStreamEvent =
  | { t: "draft"; text: string } | { t: "turn"; body: unknown } | { t: "error"; status: number; body: CoachErrorBody };

export const encodeStreamEvent = (event: CoachStreamEvent): string => `${JSON.stringify(event)}\n`;

export function parseStreamEvent(line: string): CoachStreamEvent | null {
  if (!line.trim()) return null;
  let value: unknown;
  try { value = JSON.parse(line); } catch { return null; }
  if (!value || typeof value !== "object") return null;
  const event = value as Record<string, unknown>;
  if (event.t === "draft" && typeof event.text === "string") return { t: "draft", text: event.text };
  if (event.t === "turn" && event.body && typeof event.body === "object") return { t: "turn", body: event.body };
  if (event.t === "error" && typeof event.status === "number") {
    return { t: "error", status: event.status, body: event.body && typeof event.body === "object" ? event.body as CoachErrorBody : {} };
  }
  return null;
}

export const acceptsCoachStream = (accept: string | null): boolean =>
  (accept ?? "").split(",").some((part) => part.trim().split(";")[0] === COACH_STREAM_TYPE);
