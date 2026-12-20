import "server-only";
/** Pure helpers shared across Plan, Shopping, and photo-intake server modules (no admin client, no AI imports). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { stripImageMetadata, UnparseableImage } from "@/lib/media/strip-metadata";
import { sniffBytes } from "@/lib/plan/document-files";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { HttpError } from "@/lib/server/auth";
import { fetchOwnedObject as defaultFetchOwnedObject } from "@/lib/server/media";
import { fetchAllChunked, fetchAllRows } from "@/lib/server/paged-read";
import { LINE_BOX_EXTRA_DAYS, PANTRY_BOX_DAYS } from "@/lib/shopping/focus";

/** Ceiling matching client `resizeImage` output (1600 px, JPEG q 0.8). */
export const MAX_PHOTO_BYTES = 2.5 * 1024 * 1024;
export const errMsg = (error: unknown, fallback = "unknown"): string => (error instanceof Error ? error.message : fallback);
export function unavailable(code: string, message: string, cause: unknown): never {
  throw new HttpError(503, code, message, { cause });
}
export async function dbResult<T>(
  p: PromiseLike<{ data: T; error: { message?: string; code?: string } | null }>,
  fail: (error: unknown) => never,
): Promise<T> {
  const { data, error } = await p;
  if (error) fail(error);
  return data;
}
/** Runs `primary`, invoking `fallback` only when `worthTrying` passes and budget remains. */
export async function withFallback<T>(
  budgetMs: number, primary: () => Promise<T>, fallback: (leftMs: number) => Promise<T>,
  worthTrying: (error: unknown) => boolean,
): Promise<T> {
  const started = Date.now();
  try { return await primary(); }
  catch (e) {
    const left = budgetMs - (Date.now() - started);
    if (!worthTrying(e) || left <= 0) throw e;
    return fallback(left);
  }
}
export function throwModelError(
  error: unknown, isAttestation: boolean, isSchema: boolean,
  copy: { unavailable: string; schema: string; fallback: string; log: string },
): never {
  if (isAttestation) throw new HttpError(503, "provider_unavailable", copy.unavailable);
  if (error instanceof HttpError) throw error;
  if (isSchema) throw new HttpError(422, "schema_invalid", copy.schema);
  console.error(copy.log, {
    error: error instanceof Error ? { name: error.name, message: error.message.slice(0, 300) } : "non-Error",
  });
  throw new HttpError(503, "provider_unavailable", copy.fallback);
}
/** Fetches an owned JPEG/PNG, checks magic bytes and size, and strips metadata before any provider call. */
export async function readStrippedPhoto(
  client: SupabaseClient, userId: string, mediaPath: string, tooLargeMsg: string,
  fetchObject: typeof defaultFetchOwnedObject = defaultFetchOwnedObject,
): Promise<{ bytes: Uint8Array; mimeType: "image/jpeg" | "image/png" }> {
  const media = await fetchObject(client, userId, mediaPath);
  const kind = sniffBytes(media.bytes);
  if (!/^image\/(jpeg|png)$/.test(media.mimeType) || (kind !== "image/jpeg" && kind !== "image/png")) {
    throw new HttpError(415, "unsupported_media", "Use a JPEG or PNG photo.");
  }
  if (media.bytes.byteLength > MAX_PHOTO_BYTES) throw new HttpError(413, "too_large", tooLargeMsg);
  try { return { bytes: stripImageMetadata(media.bytes, kind), mimeType: kind }; }
  catch (e) {
    if (!(e instanceof UnparseableImage)) throw e;
    throw new HttpError(422, "unreadable_photo", "That photo couldn’t be read. Try another one.");
  }
}
export type PeriodRow = { id: string; start_date: string; end_date: string };
export type LineRow = { id: string; period_id: string; name: string; checked: boolean; origin: "plan" | "manual" };
export type WindowRow = { line_id: string };
export type PantryRow = { name: string; confirmed_at: string; confirmed_grams: number | string | null; source?: string | null };
export async function readActivePeriodLines(
  client: SupabaseClient, userId: string, date: string, maxStart: string,
): Promise<{ periods: PeriodRow[]; lines: LineRow[]; windows: WindowRow[] }> {
  const periods = await fetchAllRows<PeriodRow>((from, to) => client.from("shopping_periods")
    .select("id,start_date,end_date").eq("user_id", userId).is("deleted_at", null)
    .lte("start_date", maxStart).gte("end_date", addDays(date, -LINE_BOX_EXTRA_DAYS)).order("id").range(from, to));
  if (periods.length === 0) return { periods, lines: [], windows: [] };
  const ids = periods.map((row) => row.id);
  const [lines, windows] = await Promise.all([
    fetchAllChunked<string, LineRow>(ids, (batch, from, to) => client.from("shopping_lines")
      .select("id,period_id,name,checked,origin").eq("user_id", userId).is("deleted_at", null)
      .in("period_id", batch).order("id").range(from, to)),
    fetchAllChunked<string, WindowRow>(ids, (batch, from, to) => client.from("shopping_purchase_windows")
      .select("line_id").eq("user_id", userId).is("deleted_at", null).eq("checked", true)
      .in("period_id", batch).order("id").range(from, to)),
  ]);
  return { periods, lines, windows };
}
export async function readRecentPantry<T extends PantryRow>(
  client: SupabaseClient, userId: string, date: string, columns: string,
): Promise<T[]> {
  const since = `${addDays(date, -PANTRY_BOX_DAYS - 1)}T00:00:00Z`;
  return fetchAllRows<T>((from, to) => client.from("shopping_pantry").select(columns)
    .eq("user_id", userId).is("deleted_at", null).gte("confirmed_at", since).order("id").range(from, to) as PromiseLike<{ data: T[] | null; error: { message: string } | null }>);
}
