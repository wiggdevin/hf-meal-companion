/**
 * GET|POST /api/jobs/media-sweep — Vercel cron, daily on Vercel Hobby (hourly needs Pro), the 24 h
 * cutoff is unchanged, so an abandoned upload lives at most about 48 h; commit-delete is the
 * primary path (spec §5, AC8).
 *
 * The backstop for the delete-on-commit path: an abandoned capture leaves an object nobody will
 * ever ask for, and it is gone within 24 hours. Vercel's scheduler issues GET, so both verbs are
 * exported and share one handler.
 *
 * It also scrubs coach Undo records a day past their expiry (`scrubExpiredUndos`).
 *
 * Scale (S3): expired objects are paged by path and deleted `CONCURRENCY` at a time until the
 * listing runs out or `TIME_BUDGET_MS` passes. No cursor is kept: a swept object leaves the
 * listing (its `deleted_at` is set), so the next run starts on exactly what is left. A failed
 * Storage removal leaves the row live (`deleteMedia` throws before the tombstone), so it is
 * retried next run; the in-run paging moves past it. A row linked to a log entry (`entry_id`) is a
 * plate photo's kept thumbnail (W125, `linkThumbnail` in lib/server/log.ts): it stays while its
 * entry is live and goes in the second pass once that entry has been deleted for 24 hours (the
 * same cutoff, so an Undo of the delete keeps it). An entry removed outright sets `entry_id` null
 * (the foreign key), which hands its thumbnail to the first pass.
 *
 * Owner binding (audit 2026-10-10 P08): the sweep deletes with the service role, so it deletes
 * only a path inside the row owner's own folder (`ownedObjectKey(path, user_id)`). Any other row
 * is skipped and logged, never touched; the media_objects CHECK (migration 20261230091900) keeps
 * new rows to that shape too.
 *
 * The timing-safe bearer check runs before the rate limit (scale S2): the limit is a shared counter,
 * so an unauthenticated caller must not be able to spend the cron's quota.
 */

import { timingSafeEqual } from "node:crypto";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { deleteMedia, ownedObjectKey } from "@/lib/server/media";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { keysetRows, runWithinBudget } from "@/lib/server/job-sweep";
import { BUDGET_MS, HARD_STOP_MS } from "@/lib/server/job-cursor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CONCURRENCY = 8;
const SOCIAL_MEDIA_BUCKET = "social-media";
const SOCIAL_LIST_PAGE = 1000;
const SOCIAL_FOLDER = /^[0-9A-Za-z-]+$/;
const SOCIAL_OBJECT = /^[0-9A-Za-z._-]+$/;

type StorageListEntry = {
  id?: string | null;
  name?: string;
  created_at?: string | null;
  updated_at?: string | null;
};

function isMissingSocialResource(error: { code?: string; statusCode?: string | number; message?: string } | null): boolean {
  const code = error?.code;
  if (code === "42P01" || code === "3F000" || code === "PGRST205" || code === "PGRST106") return true;
  if (error?.statusCode === 404 || error?.statusCode === "404") return true;
  return typeof error?.message === "string" && /bucket not found/i.test(error.message);
}

async function listSocialStoragePage(
  admin: ReturnType<typeof adminClient>,
  prefix: string,
  offset: number,
): Promise<{ data: StorageListEntry[] | null; error: { code?: string; statusCode?: string | number; message?: string } | null }> {
  const res = await admin.storage
    .from(SOCIAL_MEDIA_BUCKET)
    .list(prefix, { limit: SOCIAL_LIST_PAGE, offset });
  return {
    data: (res.data ?? null) as StorageListEntry[] | null,
    error: (res.error ?? null) as { code?: string; statusCode?: string | number; message?: string } | null,
  };
}

async function readReferencedSocialPaths(
  admin: ReturnType<typeof adminClient>,
  profileId: string,
): Promise<{ ok: true; hasProfile: boolean; referenced: Set<string> } | { ok: false; missingSchema?: boolean }> {
  const { data: profileData, error: profileErr } = await admin
    .schema("social")
    .from("profiles")
    .select("public_profile_id, avatar_path")
    .eq("public_profile_id", profileId)
    .maybeSingle();
  if (profileErr) {
    if (isMissingSocialResource(profileErr)) return { ok: false, missingSchema: true };
    console.error("media sweep social profile lookup failed", { profileId, error: profileErr });
    return { ok: false };
  }

  const profile = (profileData ?? null) as { public_profile_id: string; avatar_path: string | null } | null;
  const referenced = new Set<string>();
  if (typeof profile?.avatar_path === "string" && profile.avatar_path.length > 0) {
    referenced.add(profile.avatar_path);
  }

  if (profile) {
    for (let offset = 0; ; offset += SOCIAL_LIST_PAGE) {
      const { data: postRows, error: postErr } = await admin
        .schema("social")
        .from("posts")
        .select("media_path, poster_path")
        .eq("author_profile_id", profileId)
        .in("status", ["published", "pending_review"])
        .range(offset, offset + SOCIAL_LIST_PAGE - 1);
      if (postErr) {
        if (isMissingSocialResource(postErr)) return { ok: false, missingSchema: true };
        console.error("media sweep social post lookup failed", { profileId, error: postErr });
        return { ok: false };
      }
      const rows = (postRows ?? []) as { media_path: string | null; poster_path: string | null }[];
      for (const row of rows) {
        if (typeof row.media_path === "string" && row.media_path.length > 0) referenced.add(row.media_path);
        if (typeof row.poster_path === "string" && row.poster_path.length > 0) referenced.add(row.poster_path);
      }
      if (rows.length < SOCIAL_LIST_PAGE) break;
    }
  }

  return { ok: true, hasProfile: profile !== null, referenced };
}

async function sweepSocialMedia(
  admin: ReturnType<typeof adminClient>,
  cutoffMs: number,
  startedAt: number,
  counters: { swept: number; failed: number; skipped: number },
): Promise<{ complete: boolean }> {
  const client = admin as Partial<Pick<ReturnType<typeof adminClient>, "schema" | "storage">>;
  if (typeof client.schema !== "function" || typeof client.storage?.from !== "function") {
    return { complete: true };
  }

  const deadline = startedAt + BUDGET_MS;
  const hardStop = startedAt + HARD_STOP_MS;
  let complete = true;
  const candidates: string[] = [];

  for (let rootOffset = 0; ; rootOffset += SOCIAL_LIST_PAGE) {
    if (Date.now() >= deadline) {
      complete = false;
      break;
    }
    const { data: rootEntries, error: rootErr } = await listSocialStoragePage(admin, "", rootOffset);
    if (rootErr) {
      if (isMissingSocialResource(rootErr)) return { complete: true };
      console.error("media sweep social listing stopped", { error: rootErr });
      return { complete: false };
    }
    const entries = rootEntries ?? [];
    for (const entry of entries) {
      if (Date.now() >= deadline) {
        complete = false;
        break;
      }
      const folder = entry.name ?? "";
      if (entry.id !== null && entry.id !== undefined) continue;
      if (!SOCIAL_FOLDER.test(folder)) {
        counters.skipped += 1;
        console.error("media sweep skipped an invalid social folder", { folder });
        continue;
      }
      const refs = await readReferencedSocialPaths(admin, folder);
      if (!refs.ok) {
        if (refs.missingSchema) return { complete: true };
        complete = false;
        continue;
      }

      for (let fileOffset = 0; ; fileOffset += SOCIAL_LIST_PAGE) {
        if (Date.now() >= deadline) {
          complete = false;
          break;
        }
        const { data: files, error: fileErr } = await listSocialStoragePage(admin, folder, fileOffset);
        if (fileErr) {
          if (isMissingSocialResource(fileErr)) return { complete: true };
          console.error("media sweep social folder listing stopped", { folder, error: fileErr });
          complete = false;
          break;
        }
        const page = files ?? [];
        for (const file of page) {
          if (file.id === null || file.id === undefined) continue;
          const name = file.name ?? "";
          if (!SOCIAL_OBJECT.test(name) || name === "." || name === ".." || name.includes("..")) {
            counters.skipped += 1;
            console.error("media sweep skipped an invalid social object name", { folder, name });
            continue;
          }
          const objectPath = `${folder}/${name}`;
          if (refs.referenced.has(objectPath)) continue;
          if (refs.hasProfile) {
            const rawTs = file.created_at ?? file.updated_at ?? null;
            const ts = typeof rawTs === "string" ? Date.parse(rawTs) : NaN;
            if (!Number.isFinite(ts) || ts >= cutoffMs) continue;
          }
          candidates.push(objectPath);
        }
        if (page.length < SOCIAL_LIST_PAGE) break;
      }
    }
    if (!complete || entries.length < SOCIAL_LIST_PAGE) break;
  }

  if (candidates.length > 0) {
    async function* yieldCandidates(): AsyncGenerator<{ path: string }> {
      for (const path of candidates) yield { path };
    }
    const socialPass = await runWithinBudget({
      items: yieldCandidates(),
      keyOf: (row) => row.path,
      concurrency: CONCURRENCY,
      deadline,
      hardStop,
      work: async ({ path }) => {
        const { error } = await admin.storage.from(SOCIAL_MEDIA_BUCKET).remove([path]);
        if (error) {
          console.error("social media object delete failed; stays for next sweep", { path, error });
          throw new Error(`social media object delete failed: ${path}`);
        }
        counters.swept += 1;
      },
      onError: ({ path }, e) => {
        counters.failed += 1;
        console.error("sweep delete failed", { path, error: e });
      },
    });
    complete = complete && socialPass.complete;
  }

  return { complete };
}

function bearerOk(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

/**
 * The same daily backstop for coach Undo records (migration 20261210090300): a day past its
 * seven-day expiry a record's inverse is scrubbed (`scrub_coach_action_undos`), so old meal, water and profile tokens
 * are not kept. The row stays as a tombstone, never deleted: a phone still holding its token must
 * be able to see that the action was undone elsewhere or expired (review t4r4 #1).
 * Best effort; a failure never fails the media sweep.
 */
async function scrubExpiredUndos(admin: ReturnType<typeof adminClient>): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - MAX_AGE_MS).toISOString();
    const { error } = await admin.rpc("scrub_coach_action_undos", { p_cutoff: cutoff });
    if (error) console.error("coach undo scrub failed", { code: error.code });
  } catch (e) {
    console.error("coach undo scrub failed", { error: e instanceof Error ? e.message : "unknown" });
  }
}

async function sweep(req: Request): Promise<Response> {
  const startedAt = Date.now();
  try {
    if (!bearerOk(req)) throw new HttpError(401, "unauthorized", "bad cron secret");
    await enforceRateLimit("jobs:media-sweep", 30, 3600);
    const admin = adminClient();
    const cutoffMs = Date.now() - MAX_AGE_MS;
    const cutoff = new Date(cutoffMs).toISOString();
    const counters = { swept: 0, failed: 0, skipped: 0 };
    const work = async (row: { path: string; user_id: string }) => {
      if (ownedObjectKey(row.path, row.user_id) === null) {
        counters.skipped += 1;
        console.error("media sweep skipped a path outside its owner's folder",
          { path: row.path, userId: row.user_id });
        return;
      }
      await deleteMedia(admin, row.path);
      counters.swept += 1;
    };
    const onError = (row: { path: string }, e: unknown) => {
      counters.failed += 1;
      console.error("sweep delete failed", { path: row.path, error: e });
    };
    const budget = { keyOf: (row: { path: string }) => row.path, concurrency: CONCURRENCY,
      deadline: startedAt + BUDGET_MS, hardStop: startedAt + HARD_STOP_MS, work, onError };
    const pass = await runWithinBudget({
      ...budget,
      items: keysetRows<{ path: string; user_id: string }>((last, size) => {
        let query = admin.from("media_objects").select("path, user_id")
          .is("deleted_at", null).is("entry_id", null).lt("created_at", cutoff);
        if (last !== null) query = query.gt("path", last);
        return query.order("path", { ascending: true }).range(0, size - 1);
      }, (row) => row.path),
    });
    // Kept thumbnails whose entry was deleted at least 24 hours ago (W125).
    const kept = pass.complete ? await runWithinBudget({
      ...budget,
      items: keysetRows<{ path: string; user_id: string }>((last, size) => {
        let query = admin.from("media_objects").select("path, user_id, log_entries!inner(deleted_at)")
          .is("deleted_at", null).not("entry_id", "is", null).lt("log_entries.deleted_at", cutoff);
        if (last !== null) query = query.gt("path", last);
        return query.order("path", { ascending: true }).range(0, size - 1);
      }, (row) => row.path),
    }) : null;
    if (kept?.listError !== undefined) {
      console.error("media sweep thumbnail listing stopped", { error: kept.listError });
    }
    if (pass.listError !== undefined && pass.started === 0) {
      throw new HttpError(500, "internal", "could not list media objects");
    }
    if (pass.listError !== undefined) {
      console.error("media sweep listing stopped", { error: pass.listError });
    }
    const social = pass.complete && kept !== null && kept.complete
      ? await sweepSocialMedia(admin, cutoffMs, startedAt, counters)
      : null;
    const complete = pass.complete && kept !== null && kept.complete && social !== null && social.complete;
    if (!complete) {
      console.warn("media sweep stopped at its budget; the next run continues", counters);
    }
    await scrubExpiredUndos(admin);
    return Response.json({ swept: counters.swept, failed: counters.failed,
      ...(counters.skipped > 0 ? { skipped: counters.skipped } : {}),
      ...(complete ? {} : { incomplete: true }) });
  } catch (e) {
    return jsonError(e);
  }
}

export const GET = sweep;
export const POST = sweep;
