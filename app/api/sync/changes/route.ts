import type { ChangeRow, ChangesResponse } from "@/lib/sync/types";
import { HttpError, requireUser, enforceRateLimit, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_LIMIT = 500;
const PAGE_BYTE_CAP = 2_000_000;
function parseCount(raw: string | null, fallback: number, max: number, field: string): number {
  if (raw === null || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) throw new HttpError(400, "bad_request", `${field} must be a non-negative integer`);
  return Math.min(Number(raw), max);
}
/** Leading rows fitting PAGE_BYTE_CAP; always keeps at least one so the cursor advances. */
function withinByteCap(rows: ChangeRow[]): ChangeRow[] {
  let bytes = 0;
  for (let i = 0; i < rows.length; i += 1) {
    bytes += Buffer.byteLength(JSON.stringify(rows[i]), "utf8") + 1;
    if (bytes > PAGE_BYTE_CAP && i > 0) return rows.slice(0, i);
  }
  return rows;
}
export async function GET(req: Request): Promise<Response> {
  return route(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`sync:changes:${userId}`, 60, 60, "fail_open");
    const params = new URL(req.url).searchParams;
    const since = parseCount(params.get("since"), 0, Number.MAX_SAFE_INTEGER, "since");
    const limit = Math.max(1, parseCount(params.get("limit"), MAX_LIMIT, MAX_LIMIT, "limit"));
    const { data, error } = await client.rpc("sync_changes", { p_user_id: userId, p_since: since, p_limit: limit });
    if (error) throw new HttpError(500, "internal", error.message);
    const rows = (data ?? []) as ChangeRow[];
    const changes = withinByteCap(rows);
    const payload: ChangesResponse = {
      changes,
      next_cursor: changes.length > 0 ? changes[changes.length - 1].seq : since,
      has_more: changes.length < rows.length || rows.length === limit,
    };
    return payload;
  });
}
