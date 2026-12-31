/** GET /api/export?kind=…&format=… — buffered Phase 0 export for weight, one JSON file for `all`, streamed paging for the other kinds. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { csvDocument, toCsv } from "@/lib/export/csv";
import { HttpError, requireUser } from "@/lib/server/auth";
import { FAVORITE_COLUMNS, favoriteRowValues, MEAL_COLUMNS, mealRowValues, PROGRESS_COLUMNS, progressRowValues, RECIPE_COLUMNS,
  recipeRowValues, streamFavorites, streamMeals, streamProgress, streamRecipes, streamWater, WATER_COLUMNS, waterRowValues,
  type ExportOpts } from "@/lib/server/export";
import { accountFileResponse } from "@/lib/server/export-all";
import { BODY_DATA_COLUMNS, BODY_PROFILE_COLUMNS, bodyDataRowValues, bodyProfileRowValues, streamBodyData,
  streamBodyProfile } from "@/lib/server/export-body";
import { flattenMeals, type MealRow } from "@/lib/server/export-meals";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { isCalendarDate } from "@/lib/server/validate";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PAGE_SIZE = 1000;
const MAX_LIMIT = 5000;
const CONTINUATIONS_PER_HOUR = 70;
const NEXT_CURSOR_HEADER = "x-export-next-cursor";
const NOTICE_LINES_HEADER = "x-export-notice-lines";

type StreamPage<R> = { rows: R[]; notices: string[]; next_cursor: string | null };
type Streamer<R = never> = {
  columns: string[];
  run: (client: SupabaseClient, userId: string, opts: ExportOpts) => Promise<StreamPage<R>>;
  values: (row: R) => (string | number | null)[];
};

const makeStreamer = <R,>(columns: string[], run: Streamer<R>["run"], values: Streamer<R>["values"]): Streamer<unknown> =>
  ({ columns, run, values } as unknown as Streamer<unknown>);

const STREAMERS = {
  meals: makeStreamer(MEAL_COLUMNS, streamMeals, mealRowValues),
  progress: makeStreamer(PROGRESS_COLUMNS, streamProgress, progressRowValues),
  recipes: makeStreamer(RECIPE_COLUMNS, streamRecipes, recipeRowValues),
  favorites: makeStreamer(FAVORITE_COLUMNS, streamFavorites, favoriteRowValues),
  water: makeStreamer(WATER_COLUMNS, streamWater, waterRowValues),
  "body-profile": makeStreamer(BODY_PROFILE_COLUMNS, streamBodyProfile, bodyProfileRowValues),
  "body-data": makeStreamer(BODY_DATA_COLUMNS, streamBodyData, bodyDataRowValues),
} satisfies Record<string, Streamer<unknown>>;
type StreamKind = keyof typeof STREAMERS;

type Kind = "meals" | "weight";
const SOURCES: Record<Kind, { from: string; select: string; order: string; columns: string[]; tombstoned?: boolean }> = {
  meals: {
    from: "log_entries", order: "eaten_at", tombstoned: true,
    select: "id, local_date, tz, eaten_at, slot, method, note, deleted_at, log_items(seq, qty, unit, grams, food_ref_id, snapshot)",
    columns: ["id", "local_date", "tz", "eaten_at", "slot", "method", "note", "seq", "qty",
      "unit", "grams", "food_ref_id", "energy_kcal", "protein_g", "carbohydrate_g", "fat_g"],
  },
  weight: {
    from: "weigh_ins", order: "start_time",
    select: "id, local_date, start_time, value, unit",
    columns: ["id", "local_date", "start_time", "value", "unit"],
  },
};

function dateParam(url: URL, name: string): string | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null) return undefined;
  if (!isCalendarDate(raw)) throw new HttpError(422, "bad_request", `malformed ${name}`);
  return raw;
}
function limitParam(url: URL): number {
  const raw = url.searchParams.get("limit");
  if (raw === null) return MAX_LIMIT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
    throw new HttpError(422, "bad_request", `limit must be an integer 1..${MAX_LIMIT}`);
  }
  return value;
}
function csvResponse(
  kind: string, opts: ExportOpts, header: string[], rows: readonly (string | number | null)[][],
  notices: string[], nextCursor: string | null,
): Response {
  const allNotices = nextCursor
    ? [...notices, `Export truncated: more rows exist. Re-request with cursor=${nextCursor} to get the rest.`] : notices;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode(csvDocument(header, rows, allNotices))); controller.close(); },
  });
  const headers = new Headers({
    "content-type": "text/csv; charset=utf-8", [NOTICE_LINES_HEADER]: String(allNotices.length),
    "content-disposition": `attachment; filename="meal-companion-${kind}-${opts.from ?? "all"}-${opts.to ?? "all"}.csv"`,
  });
  if (nextCursor) headers.set(NEXT_CURSOR_HEADER, nextCursor);
  return new Response(body, { headers });
}
function checkFormat(url: URL): "csv" | "json" {
  const format = url.searchParams.get("format") ?? "json";
  if (format !== "csv" && format !== "json") throw new HttpError(400, "bad_request", "unknown format");
  return format;
}
async function streamed(kind: StreamKind, client: SupabaseClient, userId: string, url: URL): Promise<Response> {
  const format = checkFormat(url), streamer = STREAMERS[kind];
  const opts: ExportOpts = {
    from: dateParam(url, "from"), to: dateParam(url, "to"),
    limit: limitParam(url), cursor: url.searchParams.get("cursor") ?? undefined,
  };
  const page = await streamer.run(client, userId, opts);
  return format === "json" ? Response.json(page)
    : csvResponse(kind, opts, streamer.columns, page.rows.map(streamer.values), page.notices, page.next_cursor);
}

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind") ?? "";
    const continued = kind in STREAMERS && Boolean(url.searchParams.get("cursor"));
    const ip = requestIp(req);
    await enforceRateLimit(continued ? `export:ip:cursor:${ip}` : `export:ip:${ip}`,
      continued ? CONTINUATIONS_PER_HOUR : 60, 3600);
    const { userId, client } = await requireUser(req);
    if (continued) {
      await enforceRateLimit(`export:user:cursor:${userId}`, CONTINUATIONS_PER_HOUR, 3600);
    } else {
      await enforceRateLimit(`export:user:day:${userId}`, 60, 86400);
      await enforceRateLimit(`export:user:hour:${userId}`, 10, 3600);
    }
    if (kind === "all") return accountFileResponse(client, userId);
    if (kind in STREAMERS) return await streamed(kind as StreamKind, client, userId, url);

    if (!(kind in SOURCES)) throw new HttpError(400, "bad_request", "unknown kind");
    const format = checkFormat(url);
    const page = Number(url.searchParams.get("page") ?? "0");
    if (!Number.isInteger(page) || page < 0) {
      throw new HttpError(400, "bad_request", "page must be a non-negative integer");
    }
    const source = SOURCES[kind as Kind];
    const from = page * PAGE_SIZE;
    // `id` breaks timestamp ties so range pages stay stable.
    let query = client.from(source.from).select(source.select)
      .order(source.order, { ascending: true }).order("id", { ascending: true })
      .range(from, from + PAGE_SIZE);
    if (source.tombstoned) query = query.is("deleted_at", null);
    const { data, error } = await query;
    if (error) throw new HttpError(500, "internal", error.message);

    const raw = (data ?? []) as unknown as MealRow[];
    const hasMore = raw.length > PAGE_SIZE;
    const pageRows = hasMore ? raw.slice(0, PAGE_SIZE) : raw;
    const rows = kind === "meals" ? flattenMeals(pageRows) : (pageRows as Record<string, unknown>[]);
    if (format === "json") return Response.json({ rows, next_page: hasMore ? page + 1 : null });
    return new Response(toCsv(rows, source.columns), { headers: {
      "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${kind}-page-${page}.csv"`,
    } });
  });
}
