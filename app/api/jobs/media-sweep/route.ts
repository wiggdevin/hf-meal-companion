/** GET|POST /api/jobs/media-sweep — daily cron sweeping uncommitted media, old thumbnails, expired undos, and orphan social media. */
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { sweepCoachNotes } from "@/lib/server/coach-notes-store";
import { BUDGET_MS, HARD_STOP_MS } from "@/lib/server/job-cursor";
import { keysetRows, runWithinBudget } from "@/lib/server/job-sweep";
import { cronSecretOk } from "@/lib/server/jobs";
import { deleteMedia, ownedObjectKey } from "@/lib/server/media";
import { chunk, fetchAllRows } from "@/lib/server/paged-read";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CONCURRENCY = 8;
const SOCIAL_BUCKET = "social-media";
const SOCIAL_PAGE = 1000;
const SOCIAL_FOLDER = /^[0-9A-Za-z-]+$/;
const SOCIAL_OBJECT = /^[0-9A-Za-z._-]+$/;

type StorageError = { code?: string; statusCode?: string | number; message?: string } | null;
type StorageEntry = { id?: string | null; name?: string; created_at?: string | null; updated_at?: string | null };
type Admin = ReturnType<typeof adminClient>;
type Counters = { swept: number; failed: number; skipped: number };
type MediaRow = { path: string; user_id: string };

const isMissingSocial = (e: StorageError): boolean =>
  e?.code === "42P01" || e?.code === "3F000" || e?.code === "PGRST205" || e?.code === "PGRST106"
  || e?.statusCode === 404 || e?.statusCode === "404"
  || (typeof e?.message === "string" && /bucket not found/i.test(e.message));

async function listSocialStorage(admin: Admin, prefix: string, deadline: number): Promise<StorageEntry[] | null> {
  const entries: StorageEntry[] = [];
  for (let offset = 0; ; offset += SOCIAL_PAGE) {
    if (Date.now() >= deadline) return null;
    const res = await admin.storage.from(SOCIAL_BUCKET).list(prefix, { limit: SOCIAL_PAGE, offset });
    const error = (res.error ?? null) as StorageError;
    if (error) {
      if (isMissingSocial(error)) return entries;
      throw new Error(error.message ?? "social media listing failed");
    }
    const page = (res.data ?? []) as StorageEntry[];
    entries.push(...page);
    if (page.length < SOCIAL_PAGE) return entries;
  }
}

async function readReferencedSocialPaths(admin: Admin, profileId: string): Promise<Set<string>> {
  const social = admin.schema("social");
  const { data, error } = await social.from("profiles").select("avatar_path").eq("public_profile_id", profileId).maybeSingle();
  if (error) throw new Error(`social profile read failed: ${error.message}`);
  const posts = await fetchAllRows<{ media_path: string | null; poster_path: string | null }>((from, to) =>
    social.from("posts").select("media_path, poster_path")
      .eq("author_profile_id", profileId).order("id", { ascending: true }).range(from, to));
  const avatar = (data as { avatar_path: string | null } | null)?.avatar_path;
  return new Set([avatar, ...posts.flatMap((p) => [p.media_path, p.poster_path])]
    .filter((p): p is string => typeof p === "string" && p.length > 0));
}

function expiredSocialPaths(folder: string, files: readonly StorageEntry[], cutoffMs: number, counters: Counters): string[] {
  return files.flatMap((file) => {
    if (file.id === null || file.id === undefined) return [];
    const name = file.name ?? "";
    if (!SOCIAL_OBJECT.test(name) || name === "." || name.includes("..")) {
      counters.skipped += 1;
      console.error("media sweep skipped an invalid social object name", { folder, name });
      return [];
    }
    const ts = Date.parse(file.created_at ?? file.updated_at ?? "");
    return Number.isFinite(ts) && ts < cutoffMs ? [`${folder}/${name}`] : [];
  });
}

async function sweepSocialMedia(admin: Admin, cutoffMs: number, startedAt: number, counters: Counters): Promise<boolean> {
  const client = admin as Partial<Pick<Admin, "schema" | "storage">>;
  if (typeof client.schema !== "function" || typeof client.storage?.from !== "function") return true;
  const deadline = startedAt + BUDGET_MS;
  const root = await listSocialStorage(admin, "", deadline).catch((error) => {
    console.error("media sweep social listing stopped", { error });
    return undefined;
  });
  if (!root) return false;
  const folders = root.flatMap((entry) => {
    if (entry.id !== null && entry.id !== undefined) return [];
    const folder = entry.name ?? "";
    if (SOCIAL_FOLDER.test(folder)) return [folder];
    counters.skipped += 1;
    console.error("media sweep skipped an invalid social folder", { folder });
    return [];
  });
  if (folders.length === 0) return true;
  // Abort if folders exist while profiles reads empty (likely a bad read or partial restore).
  const anyProfile = await admin.schema("social").from("profiles").select("public_profile_id").limit(1);
  if (anyProfile.error) {
    if (isMissingSocial(anyProfile.error)) return true;
    console.error("media sweep social profile lookup failed", { error: anyProfile.error });
    return false;
  }
  if ((anyProfile.data ?? []).length === 0) {
    console.error("media sweep found social folders but no social profile; nothing deleted", { folders: folders.length });
    return false;
  }
  const pass = await runWithinBudget<string>({
    items: (async function* () { yield* folders; })(), keyOf: (f) => f,
    concurrency: CONCURRENCY, deadline, hardStop: startedAt + HARD_STOP_MS,
    work: async (folder) => {
      const files = await listSocialStorage(admin, folder, deadline);
      if (files === null) return "retry";
      const expired = expiredSocialPaths(folder, files, cutoffMs, counters);
      if (expired.length === 0) return;
      const referenced = await readReferencedSocialPaths(admin, folder);
      for (const batch of chunk(expired.filter((p) => !referenced.has(p)), 100)) {
        if (Date.now() >= deadline) return "retry";
        const { error } = await admin.storage.from(SOCIAL_BUCKET).remove(batch);
        if (error) {
          counters.failed += batch.length;
          console.error("social media delete failed; stays for next sweep", { folder, files: batch.length, error });
          return "retry";
        }
        counters.swept += batch.length;
      }
    },
    onError: (folder, error) => console.error("media sweep social folder failed", { folder, error }),
  });
  return pass.complete && pass.retry.length === 0;
}

async function sweepVoiceNotes(admin: Admin, startedAt: number, counters: Counters): Promise<boolean> {
  const client = admin as Partial<Pick<Admin, "schema" | "storage">>;
  if (typeof client.schema !== "function" || typeof client.storage?.from !== "function") return true;
  try {
    const { swept, complete } = await sweepCoachNotes(admin, startedAt + BUDGET_MS);
    counters.swept += swept; return complete;
  } catch (error) { console.error("media sweep coach notes stopped", { error }); return false; }
}

async function scrubExpiredUndos(admin: Admin): Promise<void> {
  try {
    const { error } = await admin.rpc("scrub_coach_action_undos", { p_cutoff: new Date(Date.now() - MAX_AGE_MS).toISOString() });
    if (error) console.error("coach undo scrub failed", { code: error.code });
  } catch (e) {
    console.error("coach undo scrub failed", { error: e instanceof Error ? e.message : "unknown" });
  }
}

async function sweep(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:media-sweep", 30, 3600);
    const admin = adminClient();
    const cutoffMs = Date.now() - MAX_AGE_MS;
    const cutoff = new Date(cutoffMs).toISOString();
    const counters: Counters = { swept: 0, failed: 0, skipped: 0 };
    const runPass = (keptOnly: boolean) => runWithinBudget({
      keyOf: (row: MediaRow) => row.path,
      concurrency: CONCURRENCY, deadline: startedAt + BUDGET_MS, hardStop: startedAt + HARD_STOP_MS,
      work: async (row: MediaRow) => {
        if (ownedObjectKey(row.path, row.user_id) === null) {
          counters.skipped += 1;
          console.error("media sweep skipped a path outside its owner's folder", { path: row.path, userId: row.user_id });
          return;
        }
        await deleteMedia(admin, row.path);
        counters.swept += 1;
      },
      onError: (row: MediaRow, error: unknown) => {
        counters.failed += 1;
        console.error("sweep delete failed", { path: row.path, error });
      },
      items: keysetRows<MediaRow>((last, size) => {
        let q = keptOnly
          ? admin.from("media_objects").select("path, user_id, log_entries!inner(deleted_at)")
            .is("deleted_at", null).not("entry_id", "is", null).lt("log_entries.deleted_at", cutoff)
          : admin.from("media_objects").select("path, user_id")
            .is("deleted_at", null).is("entry_id", null).lt("created_at", cutoff);
        if (last !== null) q = q.gt("path", last);
        return q.order("path", { ascending: true }).range(0, size - 1);
      }, (row) => row.path),
    });
    const pass = await runPass(false);
    const kept = pass.complete ? await runPass(true) : null;
    if (kept?.listError !== undefined) console.error("media sweep thumbnail listing stopped", { error: kept.listError });
    if (pass.listError !== undefined && pass.started === 0) throw new HttpError(500, "internal", "could not list media objects");
    if (pass.listError !== undefined) console.error("media sweep listing stopped", { error: pass.listError });
    await scrubExpiredUndos(admin);
    const socialOk = pass.complete && kept?.complete ? await sweepSocialMedia(admin, cutoffMs, startedAt, counters) : false;
    const notesOk = await sweepVoiceNotes(admin, startedAt, counters);
    const complete = Boolean(pass.complete && kept?.complete && socialOk && notesOk);
    if (!complete) console.warn("media sweep stopped at its budget; the next run continues", counters);
    return Response.json({
      swept: counters.swept, failed: counters.failed,
      ...(counters.skipped > 0 ? { skipped: counters.skipped } : {}),
      ...(complete ? {} : { incomplete: true }),
    });
  });
}

export const GET = sweep;
export const POST = sweep;
