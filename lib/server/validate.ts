// Pure route input parsers (no server-only so lib/health can import them).
import { HttpError } from "@/lib/server/auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export const isUuid = (value: string): boolean => UUID.test(value);

export function parseUuid(value: string, what = "id"): string {
  if (!isUuid(value)) throw new HttpError(400, "bad_request", `Invalid ${what}.`);
  return value;
}

export function parseLimit(raw: string | null, opts: { min?: number; max: number; fallback: number }): number {
  if (raw === null) return opts.fallback;
  const min = opts.min ?? 1;
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value < min || value > opts.max) {
    throw new HttpError(400, "bad_request", `limit must be a whole number ${min}..${opts.max}.`);
  }
  return value;
}
