/** "Download all my data": the whole account in one JSON file, a row to a line, read and sent a page at a time. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_NAME } from "@/lib/brand";
import { adminClient } from "@/lib/server/admin";
import { afterFilter, byteStream } from "@/lib/server/backup-dump";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import { loadRefMeta, streamFavorites, streamMeals, streamProgress, streamRecipes, streamWater, type ExportJson, type ExportOpts } from "@/lib/server/export";
import { streamBodyData, streamBodyProfile } from "@/lib/server/export-body";
import { EXPORT_TABLES, NOT_IN_THE_FILE, type ExportTable } from "@/lib/server/export-tables";

type Row = Record<string, unknown>;
type Stream = (client: SupabaseClient, userId: string, opts: ExportOpts) => Promise<ExportJson<object>>;
type Reader = { client: SupabaseClient; userId: string; profileId: () => Promise<string | null>; notices: Set<string> };
const PAGE = 1000, KIND_PAGE = 500;
/** After this no page starts, and one that is still read is given up. The end of the file has the rest of the route's 300 s. */
const BUDGET_MS = 240_000;
const CUT = "This part is missing or cut short. Download your data again.";

const signIn: Stream = async (client) => {
  const { data, error } = await client.auth.getClaims();
  if (error) throw error;
  const email = data?.claims.email;
  return { rows: email ? [{ email }] : [], notices: [], next_cursor: null };
};
const KINDS: readonly (readonly [name: string, stream: Stream])[] = [
  ["Sign-in", signIn], ["Body profile", streamBodyProfile], ["Logged meals", streamMeals], ["Daily totals", streamProgress],
  ["Water", streamWater], ["Recipes", streamRecipes], ["Favorites", streamFavorites],
];
async function* kindPages({ client, userId, notices }: Reader, stream: Stream): AsyncGenerator<Row[]> {
  let cursor: string | undefined;
  do {
    const page = await stream(client, userId, { limit: KIND_PAGE, cursor });
    for (const notice of page.notices) notices.add(notice);
    cursor = page.next_cursor ?? undefined;
    yield page.rows as Row[];
  } while (cursor);
}
/** A food is stored by its id and a favored one as `eats`. The file has the name and the word that the app shows. */
async function inWords(client: SupabaseClient, rows: Row[]): Promise<void> {
  const holders = rows.flatMap((r) => [r, ...((r.foods as Row[] | undefined) ?? [])]).filter((r) => r.food_ref_id);
  const avoided = rows.filter((r) => Array.isArray(r.avoid_food_ref_ids)) as (Row & { avoid_food_ref_ids?: string[] })[];
  const ids = [...holders.map((r) => String(r.food_ref_id)), ...avoided.flatMap((r) => r.avoid_food_ref_ids!)];
  const names = await loadRefMeta(client, [...new Set(ids)], false), nameOf = (id: string) => names.get(id)?.name ?? "(unknown food)";
  for (const r of holders) { r.food = nameOf(String(r.food_ref_id)); delete r.food_ref_id; }
  for (const r of avoided) { r.avoid_foods = r.avoid_food_ref_ids!.map(nameOf); delete r.avoid_food_ref_ids; }
  for (const r of rows) if (r.status === "eats") r.status = "favored";
}
async function* tablePages(reader: Reader, t: ExportTable): AsyncGenerator<Row[]> {
  const owner = t.member ? await reader.profileId() : reader.userId;
  if (!owner) return;
  const db = t.schema ? adminClient().schema(t.schema) as unknown as SupabaseClient : reader.client;
  const key = t.key.split(","), size = t.page ?? PAGE, listed = t.cols.replace(/\([^)]*\)/g, "").split(", ");
  const extra = key.filter((col) => !listed.includes(col));
  for (let after: string[] | null = null; ;) {
    let q = db.from(t.table).select([...extra, t.cols].join(", ")).eq(t.owner, owner);
    if (t.live) q = q.is(t.live, null);
    if (after) q = q.or(afterFilter(key, after));
    for (const col of key) q = q.order(col);
    const { data, error } = await q.limit(size);
    if (error) throw error;
    const read = (data ?? []) as unknown as Row[];
    after = read.length < size ? null : key.map((col) => String(read.at(-1)![col]));
    const rows = read.map((row) => Object.fromEntries(Object.entries(row).filter(([col]) => !extra.includes(col))));
    await inWords(reader.client, rows);
    yield rows;
    if (!after) return;
  }
}
async function readProfileId(userId: string): Promise<string | null> {
  const { data, error } = await adminClient().schema("social").from("profiles").select("public_profile_id").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return (data as { public_profile_id: string } | null)?.public_profile_id ?? null;
}
/** The last line alone says whether a part is missing: the phone reads that line, never the whole file. */
export async function* accountFile(
  client: SupabaseClient, userId: string, { now = Date.now, budgetMs = BUDGET_MS } = {},
): AsyncGenerator<string> {
  const end = now() + budgetMs, missing: string[] = [];
  let profile: Promise<string | null> | undefined;
  const reader: Reader = { client, userId, notices: new Set(), profileId: () => (profile ??= readProfileId(userId)) };
  // The daily body data come last: they are worked out from the health readings, month by month, also over years without any.
  const parts = [...KINDS.map(([name, stream]) => ({ name, pages: kindPages(reader, stream) })),
    ...EXPORT_TABLES.map((t) => ({ name: t.name, pages: tablePages(reader, t) })),
    { name: "Daily body data", pages: kindPages(reader, streamBodyData) }];
  yield `{"about":${JSON.stringify(`What ${APP_NAME} holds for your account, one list for each part.`)},\n"made_at":"${
    new Date(now()).toISOString()}",\n"not_in_this_file":${JSON.stringify(NOT_IN_THE_FILE)},\n"data":{`;
  for (const [i, { name, pages }] of parts.entries()) {
    const head = `${i ? "," : ""}\n${JSON.stringify(name)}:`;
    let open = false;
    try {
      for (;;) {
        const page = await beforeDeadline(() => pages.next(), Date.now() + end - now());
        if (page === LATE) throw new Error("out of time");
        if (page.done) break;
        if (!page.value.length) continue;
        yield `${open ? "," : `${head}[`}\n${page.value.map((row) => JSON.stringify(row)).join(",\n")}`;
        open = true;
      }
      yield open ? "\n]" : `${head}[]`;
    } catch (error) {
      missing.push(name);
      console.error("account download: a part could not be read", { name, code: (error as { code?: unknown } | null)?.code });
      yield open ? `,\n"${CUT}"\n]` : `${head}"${CUT}"`;
    }
  }
  yield `\n},\n"notices":${JSON.stringify([...reader.notices])},\n"complete":${missing.length === 0},"missing":${JSON.stringify(missing)}}`;
}
export const accountFileResponse = (client: SupabaseClient, userId: string): Response =>
  new Response(byteStream(accountFile(client, userId), { bytes: 0 }, { stopped: false }), { headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store",
    "content-disposition": `attachment; filename="${APP_NAME.toLowerCase()}-my-data.json"`,
  } });
